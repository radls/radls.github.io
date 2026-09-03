(() => {
  "use strict";

  const STORAGE_KEY = "radls.cycles.v1";
  const HIST_BINS = 16;
  const SPARK_MAX = 48;
  const DEFAULT_TAKT = 60;
  const CHART_FONT = "ui-monospace, Menlo, Consolas, monospace";

  const el = {
    form: document.getElementById("controls"),
    station: document.getElementById("station"),
    takt: document.getElementById("takt"),
    taktOut: document.getElementById("taktOut"),
    markBtn: document.getElementById("markBtn"),
    markSub: document.getElementById("markSub"),
    zeroBtn: document.getElementById("zeroBtn"),
    exportBtn: document.getElementById("exportBtn"),
    pauseBtn: document.getElementById("pauseBtn"),
    undoBtn: document.getElementById("undoBtn"),
    resetBtn: document.getElementById("resetBtn"),
    lastCycle: document.getElementById("lastCycle"),
    lastNote: document.getElementById("lastNote"),
    meanCycle: document.getElementById("meanCycle"),
    p50Cycle: document.getElementById("p50Cycle"),
    p90Cycle: document.getElementById("p90Cycle"),
    countCycle: document.getElementById("countCycle"),
    status: document.getElementById("status"),
    spark: document.getElementById("spark"),
    hist: document.getElementById("hist"),
    sparkPanel: document.getElementById("sparkPanel"),
    histPanel: document.getElementById("histPanel"),
  };

  const state = {
    station: "",
    takt: DEFAULT_TAKT,
    lastMark: null,
    cycles: [],
    paused: false,
    pausedAt: null,
    pauseFlag: false,
    hiddenAt: null,
  };

  let wakeLock = null;
  let wakeLockRequest = null;

  function sessionRunning() {
    return state.lastMark != null && !state.paused;
  }

  function releaseWakeLock() {
    const lock = wakeLock;
    wakeLock = null;
    wakeLockRequest = null;
    if (!lock) return;
    try {
      const done = lock.release();
      if (done && typeof done.catch === "function") done.catch(() => {});
    } catch (err) {
      /* API missing or already released */
    }
  }

  function acquireWakeLock() {
    if (!sessionRunning() || document.hidden) {
      releaseWakeLock();
      return;
    }
    if (wakeLock && wakeLock.released !== true) return;
    if (wakeLockRequest) return;
    const api = navigator.wakeLock;
    if (!api || typeof api.request !== "function") return;
    let request;
    try {
      request = api.request("screen");
    } catch (err) {
      return;
    }
    wakeLockRequest = request;
    Promise.resolve(request)
      .then((lock) => {
        if (wakeLockRequest !== request) {
          try {
            const done = lock.release();
            if (done && typeof done.catch === "function") done.catch(() => {});
          } catch (err) {
            /* ignore */
          }
          return;
        }
        wakeLockRequest = null;
        if (!sessionRunning() || document.hidden) {
          try {
            const done = lock.release();
            if (done && typeof done.catch === "function") done.catch(() => {});
          } catch (err) {
            /* ignore */
          }
          return;
        }
        wakeLock = lock;
        lock.addEventListener("release", () => {
          if (wakeLock === lock) wakeLock = null;
        });
      })
      .catch(() => {
        if (wakeLockRequest === request) wakeLockRequest = null;
      });
  }

  function syncWakeLock() {
    if (sessionRunning() && !document.hidden) acquireWakeLock();
    else releaseWakeLock();
  }

  function sanitizeStation(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  function loadState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (typeof data.station === "string") state.station = sanitizeStation(data.station);
      const takt = Number(data.takt);
      if (Number.isFinite(takt) && takt > 0) state.takt = takt;
      const last = Number(data.lastMark);
      if (data.lastMark != null && data.lastMark !== "" && Number.isFinite(last) && last > 0) {
        state.lastMark = last;
      }
      if (Array.isArray(data.cycles)) {
        state.cycles = data.cycles
          .map((row) => {
            const taktAtMark = Number(row.k);
            return {
              t: Number(row.t),
              s: Number(row.s),
              p: row.p === true || row.p === 1,
              k: Number.isFinite(taktAtMark) && taktAtMark > 0 ? taktAtMark : null,
            };
          })
          .filter((row) => Number.isFinite(row.t) && Number.isFinite(row.s) && row.s >= 0);
      }
      const pausedAt = Number(data.pausedAt);
      if (data.paused === true && Number.isFinite(pausedAt) && pausedAt > 0) {
        state.paused = true;
        state.pausedAt = pausedAt;
        state.pauseFlag = true;
      }
      if (data.pauseFlag === true) state.pauseFlag = true;
      const hiddenAt = Number(data.hiddenAt);
      if (data.hiddenAt != null && Number.isFinite(hiddenAt) && hiddenAt > 0) {
        state.hiddenAt = hiddenAt;
      }
    } catch (err) {
      /* private mode, quota, or a bad payload — start a clean session */
    }
  }

  function saveState() {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          station: state.station,
          takt: state.takt,
          lastMark: state.lastMark,
          cycles: state.cycles,
          paused: state.paused,
          pausedAt: state.pausedAt,
          pauseFlag: state.pauseFlag,
          hiddenAt: state.hiddenAt,
        })
      );
    } catch (err) {
      /* ignore quota / private mode */
    }
  }

  function clampTakt(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return state.takt || DEFAULT_TAKT;
    return Math.min(86400, Math.max(0.1, n));
  }

  function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const i = (sorted.length - 1) * p;
    const lo = Math.floor(i);
    const hi = Math.ceil(i);
    if (lo === hi) return sorted[lo];
    return sorted[lo] * (hi - i) + sorted[hi] * (i - lo);
  }

  function meanOf(values) {
    if (values.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < values.length; i++) sum += values[i];
    return sum / values.length;
  }

  function formatSeconds(s) {
    if (!Number.isFinite(s)) return "—";
    if (s >= 3600) {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const rem = s % 60;
      return h + " h " + String(m).padStart(2, "0") + " m " + rem.toFixed(0) + " s";
    }
    if (s >= 120) {
      const m = Math.floor(s / 60);
      const rem = s % 60;
      return m + " m " + rem.toFixed(1) + " s";
    }
    if (s >= 10) return s.toFixed(1) + " s";
    return s.toFixed(2) + " s";
  }

  function formatRatio(x) {
    if (!Number.isFinite(x)) return "—";
    return x.toFixed(2) + " × takt";
  }

  function formatElapsed(s) {
    if (!Number.isFinite(s)) return "—";
    if (s >= 3600) {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const rem = Math.floor(s % 60);
      return h + " h " + String(m).padStart(2, "0") + " m " + String(rem).padStart(2, "0") + " s";
    }
    if (s >= 60) {
      const m = Math.floor(s / 60);
      const rem = s % 60;
      return m + " m " + rem.toFixed(1) + " s";
    }
    return s.toFixed(1) + " s";
  }

  function sizeCanvas(canvas, cssH) {
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.max(1, canvas.clientWidth || 360);
    canvas.style.height = cssH + "px";
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, W: cssW, H: cssH };
  }

  function chartHeight(canvas, ratio, minH, maxH) {
    const w = Math.max(1, canvas.clientWidth || 360);
    return Math.round(Math.min(maxH, Math.max(minH, w * ratio)));
  }

  function drawSparkline(times, takt) {
    const { ctx, W, H } = sizeCanvas(el.spark, chartHeight(el.spark, 0.28, 88, 110));
    const pad = { l: W < 360 ? 32 : 40, r: 10, t: 12, b: 18 };
    const innerW = W - pad.l - pad.r;
    const innerH = H - pad.t - pad.b;
    const shown = times.slice(-SPARK_MAX);

    ctx.fillStyle = "#10131a";
    ctx.fillRect(0, 0, W, H);

    const maxY = Math.max(takt * 1.2, ...shown, 1);
    const xOf = (i, n) => {
      if (n <= 1) return pad.l + innerW / 2;
      return pad.l + (i / (n - 1)) * innerW;
    };
    const yOf = (v) => pad.t + innerH - (v / maxY) * innerH;

    ctx.strokeStyle = "rgba(231, 228, 222, 0.06)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 2; i++) {
      const y = pad.t + (innerH * i) / 2;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
    }

    const taktY = yOf(takt);
    ctx.save();
    ctx.strokeStyle = "rgba(212, 160, 84, 0.85)";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(pad.l, taktY);
    ctx.lineTo(W - pad.r, taktY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#6d6a64";
    ctx.font = "11px " + CHART_FONT;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("takt", pad.l + 6, Math.min(Math.max(taktY, pad.t + 8), pad.t + innerH - 8));

    if (shown.length === 0) {
      ctx.fillStyle = "#6d6a64";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No cycles yet", pad.l + innerW / 2, pad.t + innerH / 2);
    } else {
      ctx.beginPath();
      for (let i = 0; i < shown.length; i++) {
        const x = xOf(i, shown.length);
        const y = yOf(shown[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "#7eb8c9";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      for (let i = 0; i < shown.length; i++) {
        const x = xOf(i, shown.length);
        const y = yOf(shown[i]);
        ctx.fillStyle = shown[i] > takt + 1e-9 ? "#d4a054" : "#7eb8c9";
        ctx.beginPath();
        ctx.arc(x, y, shown.length === 1 ? 4 : 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = "#6d6a64";
    ctx.font = "11px " + CHART_FONT;
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText(formatSeconds(maxY), pad.l - 6, pad.t);
    ctx.textBaseline = "bottom";
    ctx.fillText("0", pad.l - 6, pad.t + innerH);
  }

  function drawHistogram(times, takt, mean) {
    const { ctx, W, H } = sizeCanvas(el.hist, chartHeight(el.hist, 0.55, 160, 220));
    const pad = { l: W < 360 ? 32 : 40, r: 10, t: 16, b: 28 };
    const innerW = W - pad.l - pad.r;
    const innerH = H - pad.t - pad.b;

    ctx.fillStyle = "#10131a";
    ctx.fillRect(0, 0, W, H);

    const maxX = Math.max(takt * 1.25, ...times, 1);
    const minX = 0;
    const span = maxX - minX;
    const counts = new Array(HIST_BINS).fill(0);
    for (let i = 0; i < times.length; i++) {
      let x = times[i];
      if (x < minX) x = minX;
      if (x > maxX) x = maxX;
      let b = Math.floor(((x - minX) / span) * HIST_BINS);
      if (b >= HIST_BINS) b = HIST_BINS - 1;
      counts[b] += 1;
    }
    const maxCount = Math.max(1, ...counts);
    const xOf = (v) => pad.l + ((v - minX) / span) * innerW;
    const yOf = (c) => pad.t + innerH - (c / maxCount) * innerH;

    ctx.strokeStyle = "rgba(231, 228, 222, 0.06)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = pad.t + (innerH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
    }

    const barW = innerW / HIST_BINS;
    for (let i = 0; i < HIST_BINS; i++) {
      const x = pad.l + i * barW;
      const h = (counts[i] / maxCount) * innerH;
      const binStart = minX + (i / HIST_BINS) * span;
      const over = binStart >= takt;
      ctx.fillStyle = over ? "rgba(212, 160, 84, 0.78)" : "rgba(196, 165, 116, 0.82)";
      ctx.fillRect(x + 1, pad.t + innerH - h, barW - 2, h);
    }

    function vline(value, color, dash) {
      const x = xOf(value);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, pad.t + innerH);
      ctx.stroke();
      ctx.restore();
    }

    vline(takt, "rgba(212, 160, 84, 0.95)", [4, 4]);
    if (times.length) vline(mean, "#7eb8c9");

    if (times.length === 0) {
      ctx.fillStyle = "#6d6a64";
      ctx.font = "12px " + CHART_FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No cycles yet", pad.l + innerW / 2, pad.t + innerH / 2);
    }

    ctx.fillStyle = "#9a958b";
    ctx.font = "12px " + CHART_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const ticks = W < 400 ? 2 : 4;
    for (let i = 0; i <= ticks; i++) {
      const v = minX + (span * i) / ticks;
      ctx.fillText(formatSeconds(v), xOf(v), pad.t + innerH + 8);
    }

    ctx.textAlign = "left";
    ctx.fillStyle = "#6d6a64";
    ctx.fillText("s", pad.l, 4);
  }

  function stats() {
    const times = state.cycles.map((row) => row.s);
    const sorted = times.slice().sort((a, b) => a - b);
    const mean = meanOf(times);
    return {
      times,
      last: times.length ? times[times.length - 1] : null,
      mean,
      p50: times.length ? percentile(sorted, 0.5) : null,
      p90: times.length ? percentile(sorted, 0.9) : null,
      n: times.length,
    };
  }

  function paintTakt() {
    el.taktOut.textContent = formatSeconds(state.takt);
    if (document.activeElement !== el.takt) {
      el.takt.value = String(state.takt);
    }
  }

  function clockEnd(now) {
    if (state.paused && state.pausedAt != null) return state.pausedAt;
    return now;
  }

  function elapsedSinceMark() {
    if (state.lastMark == null) return null;
    return Math.max(0, (clockEnd(Date.now()) - state.lastMark) / 1000);
  }

  /* Shift lastMark forward over hidden time so background idle is not a cycle. */
  function shiftLastMarkForHidden(now) {
    if (state.hiddenAt == null) return;
    if (state.lastMark != null && !state.paused) {
      const delta = now - state.hiddenAt;
      if (delta > 0) state.lastMark += delta;
    }
    state.hiddenAt = null;
  }

  function noteHidden(now) {
    if (state.hiddenAt == null) state.hiddenAt = now;
  }

  function clearPause() {
    state.paused = false;
    state.pausedAt = null;
  }

  function csvEscape(value) {
    const s = String(value);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function paintClock() {
    if (document.hidden) return;
    const elapsed = elapsedSinceMark();
    if (elapsed == null) {
      el.markSub.textContent = "First tap starts the clock";
      return;
    }
    const label = formatElapsed(elapsed) + " since last mark";
    el.markSub.textContent = state.paused ? "Paused · " + label : label;
  }

  function syncCharts(s) {
    const show = s.n > 0;
    const wasHidden = el.sparkPanel.hidden;
    el.sparkPanel.hidden = !show;
    el.histPanel.hidden = !show;
    if (!show) return;
    const draw = () => {
      drawSparkline(s.times, state.takt);
      drawHistogram(s.times, state.takt, s.mean);
    };
    if (wasHidden) {
      window.requestAnimationFrame(draw);
    } else {
      draw();
    }
  }

  function render() {
    paintTakt();
    paintClock();
    const s = stats();

    el.lastCycle.textContent = s.last == null ? "—" : formatSeconds(s.last);
    el.meanCycle.textContent = s.n === 0 ? "—" : formatSeconds(s.mean);
    el.p50Cycle.textContent = s.p50 == null ? "—" : formatSeconds(s.p50);
    el.p90Cycle.textContent = s.p90 == null ? "—" : formatSeconds(s.p90);
    el.countCycle.textContent = String(s.n);
    el.exportBtn.disabled = s.n === 0;
    el.undoBtn.disabled = state.lastMark == null && s.n === 0;
    el.pauseBtn.disabled = state.lastMark == null;
    el.zeroBtn.disabled = state.lastMark == null;
    el.pauseBtn.textContent = state.paused ? "Resume" : "Pause";
    el.pauseBtn.setAttribute("aria-pressed", state.paused ? "true" : "false");

    el.lastNote.textContent = s.last == null ? "" : formatRatio(s.last / state.takt);

    if (s.n === 0) {
      el.status.className = "status";
      if (state.lastMark == null) {
        el.status.textContent = "First mark starts the clock.";
      } else if (state.paused) {
        el.status.textContent = "Paused. Hidden and paused time are not a cycle.";
      } else {
        el.status.textContent = "Clock running. Next tap is the first cycle.";
      }
    } else {
      const ratio = s.mean / state.takt;
      const over = s.times.filter((t) => t > state.takt + 1e-9).length;
      const overNote = over + " of " + s.n + " above takt.";
      if (state.paused) {
        el.status.className = "status";
        el.status.textContent =
          "Paused. " + s.n + (s.n === 1 ? " cycle. " : " cycles. ") + overNote;
      } else if (ratio > 1) {
        el.status.className = "status late";
        el.status.textContent = "Late. Mean " + formatRatio(ratio) + ". " + overNote;
      } else {
        el.status.className = "status ok";
        el.status.textContent = "On takt. Mean " + formatRatio(ratio) + ". " + overNote;
      }
    }

    syncCharts(s);
  }

  function markCycle() {
    const now = Date.now();
    shiftLastMarkForHidden(now);
    const end = clockEnd(now);
    const paused = state.paused || state.pauseFlag;
    if (state.lastMark != null) {
      const dt = (end - state.lastMark) / 1000;
      if (dt >= 0) {
        state.cycles.push({ t: now, s: dt, p: paused, k: state.takt });
      }
    }
    state.lastMark = now;
    state.pauseFlag = false;
    clearPause();
    if (document.hidden) noteHidden(now);
    saveState();
    syncWakeLock();
    el.markBtn.classList.add("is-fired");
    window.setTimeout(() => el.markBtn.classList.remove("is-fired"), 140);
    render();
  }

  function togglePause() {
    if (state.lastMark == null) return;
    const now = Date.now();
    shiftLastMarkForHidden(now);
    if (state.paused) {
      if (state.pausedAt != null) {
        state.lastMark += now - state.pausedAt;
      }
      clearPause();
    } else {
      state.paused = true;
      state.pausedAt = now;
      state.pauseFlag = true;
    }
    if (document.hidden) noteHidden(now);
    saveState();
    syncWakeLock();
    render();
  }

  function zeroRunningTimer() {
    if (state.lastMark == null) return;
    state.lastMark = null;
    state.pauseFlag = false;
    clearPause();
    state.hiddenAt = null;
    saveState();
    syncWakeLock();
    render();
  }

  function undoLastMark() {
    if (state.cycles.length > 0) {
      const last = state.cycles.pop();
      const back = last.s * 1000;
      if (state.lastMark != null) {
        state.lastMark -= back;
      } else {
        state.lastMark = last.t - back;
      }
    } else if (state.lastMark != null) {
      state.lastMark = null;
      state.pauseFlag = false;
      clearPause();
      state.hiddenAt = null;
    } else {
      return;
    }
    saveState();
    syncWakeLock();
    render();
  }

  function resetSession() {
    const n = state.cycles.length;
    const running = state.lastMark != null;
    if (n === 0 && !running) return;
    const ok = window.confirm(
      "Clear the recorded cycles in this browser? Takt and station name stay. This cannot be undone."
    );
    if (!ok) return;
    state.cycles = [];
    state.lastMark = null;
    state.pauseFlag = false;
    clearPause();
    state.hiddenAt = null;
    saveState();
    syncWakeLock();
    render();
  }

  function exportCsv() {
    if (state.cycles.length === 0) return;
    const station = sanitizeStation(state.station);
    const lines = ["station,takt_s,timestamp,cycle_time_s,paused"];
    for (let i = 0; i < state.cycles.length; i++) {
      const row = state.cycles[i];
      const takt = Number.isFinite(row.k) && row.k > 0 ? row.k : state.takt;
      lines.push(
        [
          csvEscape(station),
          takt.toFixed(3),
          new Date(row.t).toISOString(),
          row.s.toFixed(3),
          row.p ? "1" : "0",
        ].join(",")
      );
    }
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const day = new Date().toISOString().slice(0, 10);
    const slug = station.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    a.href = url;
    a.download = (slug ? "cycles-" + slug + "-" : "cycles-") + day + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function readStationFromInput() {
    state.station = sanitizeStation(el.station.value);
    if (document.activeElement !== el.station) {
      el.station.value = state.station;
    }
    saveState();
  }

  function readTaktFromInput() {
    state.takt = clampTakt(el.takt.value);
    saveState();
    render();
  }

  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    readStationFromInput();
    readTaktFromInput();
  });

  el.takt.addEventListener("input", () => {
    const n = Number(el.takt.value);
    if (!Number.isFinite(n) || n <= 0) return;
    state.takt = clampTakt(n);
    el.taktOut.textContent = formatSeconds(state.takt);
    saveState();
    const s = stats();
    if (s.n > 0) {
      drawSparkline(s.times, state.takt);
      drawHistogram(s.times, state.takt, s.mean);
    }
  });

  el.takt.addEventListener("change", readTaktFromInput);

  el.station.addEventListener("input", () => {
    state.station = String(el.station.value || "").slice(0, 80);
    saveState();
  });
  el.station.addEventListener("change", readStationFromInput);

  el.markBtn.addEventListener("click", markCycle);
  el.zeroBtn.addEventListener("click", zeroRunningTimer);
  el.pauseBtn.addEventListener("click", togglePause);
  el.undoBtn.addEventListener("click", undoLastMark);
  el.exportBtn.addEventListener("click", exportCsv);
  el.resetBtn.addEventListener("click", resetSession);

  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" && e.key !== " ") return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
    e.preventDefault();
    markCycle();
  });

  document.addEventListener("visibilitychange", () => {
    const now = Date.now();
    if (document.hidden) {
      noteHidden(now);
      releaseWakeLock();
      saveState();
      return;
    }
    shiftLastMarkForHidden(now);
    saveState();
    syncWakeLock();
    render();
  });

  window.addEventListener("pagehide", () => {
    releaseWakeLock();
  });

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(render, 80);
  });

  window.setInterval(() => {
    if (document.hidden) return;
    paintClock();
  }, 1000);

  loadState();
  if (document.hidden) {
    noteHidden(Date.now());
  } else {
    shiftLastMarkForHidden(Date.now());
  }
  saveState();
  el.station.value = state.station;
  el.takt.value = String(state.takt);
  render();
  syncWakeLock();
})();
