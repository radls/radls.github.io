(() => {
  "use strict";

  const TRIALS = 8000;
  const BINS = 28;

  const el = {
    processTime: document.getElementById("processTime"),
    demand: document.getElementById("demand"),
    wip: document.getElementById("wip"),
    availability: document.getElementById("availability"),
    performance: document.getElementById("performance"),
    quality: document.getElementById("quality"),
    noise: document.getElementById("noise"),
    processTimeOut: document.getElementById("processTimeOut"),
    demandOut: document.getElementById("demandOut"),
    wipOut: document.getElementById("wipOut"),
    availabilityOut: document.getElementById("availabilityOut"),
    performanceOut: document.getElementById("performanceOut"),
    qualityOut: document.getElementById("qualityOut"),
    noiseOut: document.getElementById("noiseOut"),
    takt: document.getElementById("takt"),
    oee: document.getElementById("oee"),
    th: document.getElementById("th"),
    thNote: document.getElementById("thNote"),
    ct: document.getElementById("ct"),
    status: document.getElementById("status"),
    eqWip: document.getElementById("eqWip"),
    eqTh: document.getElementById("eqTh"),
    eqCt: document.getElementById("eqCt"),
    chart: document.getElementById("chart"),
    mcMean: document.getElementById("mcMean"),
    mcP10: document.getElementById("mcP10"),
    mcP50: document.getElementById("mcP50"),
    mcHit: document.getElementById("mcHit"),
  };

  function readInputs() {
    return {
      processTime: Number(el.processTime.value),
      demand: Number(el.demand.value),
      wip: Number(el.wip.value),
      A: Number(el.availability.value) / 100,
      P: Number(el.performance.value) / 100,
      Q: Number(el.quality.value) / 100,
      noise: Number(el.noise.value) / 100,
    };
  }

  function formatSeconds(s) {
    if (s >= 120) return (s / 60).toFixed(2) + " min";
    return s.toFixed(1) + " s";
  }

  function formatHours(h) {
    const minutes = h * 60;
    if (minutes < 1) return (minutes * 60).toFixed(1) + " s";
    if (minutes < 90) return minutes.toFixed(1) + " min";
    return h.toFixed(2) + " h";
  }

  function formatPct(x) {
    return (x * 100).toFixed(1) + "%";
  }

  function randn() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function sampleUnit(mean, sd) {
    const x = mean + sd * randn();
    return Math.min(1, Math.max(0.01, x));
  }

  function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const i = (sorted.length - 1) * p;
    const lo = Math.floor(i);
    const hi = Math.ceil(i);
    if (lo === hi) return sorted[lo];
    return sorted[lo] * (hi - i) + sorted[hi] * (i - lo);
  }

  function compute(p) {
    const takt = 3600 / p.demand;
    const oee = p.A * p.P * p.Q;
    const ideal = 3600 / p.processTime;
    const capacity = ideal * oee;
    const th = Math.min(p.demand, capacity);
    const ctHours = p.wip / th;
    return { takt, oee, ideal, capacity, th, ctHours };
  }

  function monteCarlo(p) {
    const oees = new Float64Array(TRIALS);
    let hits = 0;
    const ideal = 3600 / p.processTime;
    for (let i = 0; i < TRIALS; i++) {
      const oee = sampleUnit(p.A, p.noise) * sampleUnit(p.P, p.noise) * sampleUnit(p.Q, p.noise);
      oees[i] = oee;
      if (ideal * oee + 1e-12 >= p.demand) hits += 1;
    }
    const sorted = Array.from(oees).sort((a, b) => a - b);
    let sum = 0;
    for (let i = 0; i < TRIALS; i++) sum += oees[i];
    return {
      oees,
      mean: sum / TRIALS,
      p10: percentile(sorted, 0.1),
      p50: percentile(sorted, 0.5),
      p90: percentile(sorted, 0.9),
      pHit: hits / TRIALS,
    };
  }

  function drawHistogram(samples, stats, nominal) {
    const canvas = el.chart;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 720;
    const cssH = 320;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = cssW;
    const H = cssH;
    const pad = { l: 44, r: 16, t: 18, b: 36 };
    const innerW = W - pad.l - pad.r;
    const innerH = H - pad.t - pad.b;

    ctx.fillStyle = "#10131a";
    ctx.fillRect(0, 0, W, H);

    const minX = 0.4;
    const maxX = 1.0;
    const span = maxX - minX;
    const counts = new Array(BINS).fill(0);
    for (let i = 0; i < samples.length; i++) {
      let x = samples[i];
      if (x < minX) x = minX;
      if (x > maxX) x = maxX;
      let b = Math.floor(((x - minX) / span) * BINS);
      if (b >= BINS) b = BINS - 1;
      counts[b] += 1;
    }
    const maxCount = Math.max(1, ...counts);

    const xOf = (v) => pad.l + ((v - minX) / span) * innerW;
    const yOf = (c) => pad.t + innerH - (c / maxCount) * innerH;

    const bandL = xOf(stats.p10);
    const bandR = xOf(stats.p90);
    ctx.fillStyle = "rgba(126, 184, 201, 0.12)";
    ctx.fillRect(bandL, pad.t, Math.max(1, bandR - bandL), innerH);

    ctx.strokeStyle = "rgba(231, 228, 222, 0.06)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + (innerH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
    }

    const barW = innerW / BINS;
    for (let i = 0; i < BINS; i++) {
      const x = pad.l + i * barW;
      const h = (counts[i] / maxCount) * innerH;
      ctx.fillStyle = "rgba(196, 165, 116, 0.82)";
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

    vline(stats.mean, "#7eb8c9");
    vline(nominal, "rgba(231, 228, 222, 0.35)", [4, 4]);

    ctx.fillStyle = "#9a958b";
    ctx.font = "12px ui-monospace, Menlo, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let t = 40; t <= 100; t += 10) {
      const v = t / 100;
      if (v < minX) continue;
      ctx.fillText(t + "%", xOf(v), pad.t + innerH + 10);
    }

    ctx.textAlign = "left";
    ctx.fillStyle = "#6d6a64";
    ctx.fillText("OEE", pad.l, 4);
  }

  function paintLabels(p) {
    el.processTimeOut.textContent = Math.round(p.processTime) + " s";
    el.demandOut.textContent = Math.round(p.demand) + " /h";
    el.wipOut.textContent = Math.round(p.wip) + " u";
    el.availabilityOut.textContent = Math.round(p.A * 100) + "%";
    el.performanceOut.textContent = Math.round(p.P * 100) + "%";
    el.qualityOut.textContent = Math.round(p.Q * 100) + "%";
    el.noiseOut.textContent = (p.noise * 100).toFixed(1) + " pp";
  }

  function render() {
    const p = readInputs();
    paintLabels(p);
    const det = compute(p);
    const mc = monteCarlo(p);

    el.takt.textContent = formatSeconds(det.takt);
    el.oee.textContent = formatPct(det.oee);
    el.th.textContent = det.th.toFixed(1) + " /h";
    el.ct.textContent = formatHours(det.ctHours);
    el.eqWip.textContent = p.wip + " u";
    el.eqTh.textContent = det.th.toFixed(1) + " /h";
    el.eqCt.textContent = formatHours(det.ctHours);

    const slack = det.capacity - p.demand;
    const slackPct = (slack / p.demand) * 100;
    const vsTakt = p.processTime / det.takt;

    if (det.capacity + 1e-9 >= p.demand) {
      el.status.className = "status ok";
      el.status.textContent =
        "Effective capacity is " +
        det.capacity.toFixed(1) +
        " /h against demand of " +
        p.demand +
        " /h (" +
        slackPct.toFixed(0) +
        "% spare on the mean). Process time is " +
        vsTakt.toFixed(2) +
        " × takt before OEE.";
    } else {
      el.status.className = "status late";
      el.status.textContent =
        "Effective capacity is " +
        det.capacity.toFixed(1) +
        " /h, " +
        Math.abs(slackPct).toFixed(0) +
        "% below demand. Throughput is set by capacity, not takt, so flow time stretches with WIP.";
    }

    el.thNote.textContent =
      "capacity " + det.capacity.toFixed(1) + " /h · ideal " + det.ideal.toFixed(1) + " /h";

    el.mcMean.textContent = formatPct(mc.mean);
    el.mcP10.textContent = formatPct(mc.p10);
    el.mcP50.textContent = formatPct(mc.p50);
    el.mcHit.textContent = formatPct(mc.pHit);

    drawHistogram(mc.oees, mc, det.oee);
  }

  let timer = 0;
  function onInput() {
    paintLabels(readInputs());
    window.clearTimeout(timer);
    timer = window.setTimeout(render, 40);
  }

  ["processTime", "demand", "wip", "availability", "performance", "quality", "noise"].forEach((id) => {
    el[id].addEventListener("input", onInput);
  });

  window.addEventListener("resize", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(render, 80);
  });

  render();
})();
