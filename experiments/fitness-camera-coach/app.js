import {
  PoseLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/+esm";

const MP_VERSION = "0.10.18";
const WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const IDX = {
  lShoulder: 11,
  rShoulder: 12,
  lHip: 23,
  rHip: 24,
  lKnee: 25,
  rKnee: 26,
  lAnkle: 27,
  rAnkle: 28,
  lHeel: 29,
  rHeel: 30,
  lFoot: 31,
  rFoot: 32,
};

const BODY_EDGES = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [27, 29],
  [27, 31],
  [29, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [28, 32],
  [30, 32],
];

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const media = document.getElementById("media");
const stage = document.getElementById("stage");
const modelStatus = document.getElementById("modelStatus");
const livePill = document.getElementById("livePill");
const videoCue = document.getElementById("videoCue");
const loadTitle = document.getElementById("loadTitle");
const loadCopy = document.getElementById("loadCopy");
const errorTitle = document.getElementById("errorTitle");
const errorCopy = document.getElementById("errorCopy");
const cueText = document.getElementById("cueText");
const phaseEl = document.getElementById("phase");
const repsEl = document.getElementById("reps");
const kneeLEl = document.getElementById("kneeL");
const kneeREl = document.getElementById("kneeR");
const hipLEl = document.getElementById("hipL");
const hipREl = document.getElementById("hipR");
const btnStart = document.getElementById("btnStart");
const btnStop = document.getElementById("btnStop");
const btnAudio = document.getElementById("btnAudio");
const btnReset = document.getElementById("btnReset");

let poseLandmarker = null;
let stream = null;
let running = false;
let rafId = 0;
let lastStamp = -1;
let audioOn = false;
let mirror = true;
let reps = 0;
let squatPhase = "up";
let smoothed = { kneeL: null, kneeR: null, hipL: null, hipR: null };
let standKnee = 168;
let lastRepAt = 0;
let lastSpokenAt = 0;
let lastSpoken = "";
let speakCounts = new Map();
let lastCueKey = "";

function setModelStatus(text, kind) {
  modelStatus.textContent = text;
  if (kind) modelStatus.dataset.kind = kind;
  else delete modelStatus.dataset.kind;
}

function setStage(state) {
  stage.dataset.state = state;
  livePill.hidden = state !== "live";
}

function setPhase(text) {
  phaseEl.textContent = text;
}

function formatDeg(value) {
  return value == null || Number.isNaN(value) ? "—" : `${Math.round(value)}°`;
}

function score(point) {
  if (!point) return 0;
  if (typeof point.visibility === "number") return point.visibility;
  if (typeof point.presence === "number") return point.presence;
  return 1;
}

function angleAt(a, b, c) {
  if (!a || !b || !c) return null;
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const abz = (a.z || 0) - (b.z || 0);
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const cbz = (c.z || 0) - (b.z || 0);
  const mag1 = Math.hypot(abx, aby, abz);
  const mag2 = Math.hypot(cbx, cby, cbz);
  if (mag1 < 1e-6 || mag2 < 1e-6) return null;
  const cos = Math.min(1, Math.max(-1, (abx * cbx + aby * cby + abz * cbz) / (mag1 * mag2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

function leanFromVertical(hip, shoulder) {
  if (!hip || !shoulder) return null;
  const vx = shoulder.x - hip.x;
  const vy = shoulder.y - hip.y;
  const vz = (shoulder.z || 0) - (hip.z || 0);
  const mag = Math.hypot(vx, vy, vz);
  if (mag < 1e-6) return null;
  return (Math.acos(Math.min(1, Math.abs(vy) / mag)) * 180) / Math.PI;
}

function dist2(a, b) {
  if (!a || !b) return null;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function ema(prev, next, alpha = 0.38) {
  if (next == null) return prev;
  if (prev == null) return next;
  return prev * (1 - alpha) + next * alpha;
}

function mid(a, b) {
  if (!a || !b) return a || b || null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 };
}

function sideOk(lm, hip, knee, ankle) {
  return score(lm[hip]) > 0.45 && score(lm[knee]) > 0.5 && score(lm[ankle]) > 0.5;
}

async function createLandmarker(delegate) {
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
  return PoseLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: MODEL_URL,
      delegate,
    },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

async function loadModel() {
  setStage("loading");
  setModelStatus("Loading pose model…");
  cueText.textContent = "Waiting for the pose model to finish loading.";
  try {
    try {
      poseLandmarker = await createLandmarker("GPU");
    } catch {
      poseLandmarker = await createLandmarker("CPU");
    }
    setModelStatus("Pose model ready", "ready");
    setStage("idle");
    btnStart.disabled = false;
    cueText.textContent = "Start the camera, then stand so hips, knees, and ankles are in view.";
  } catch (err) {
    console.error(err);
    setModelStatus("Pose model failed to load", "error");
    setStage("error");
    errorTitle.textContent = "Pose model did not load";
    errorCopy.textContent =
      "Check your network connection and refresh. The on-device model is fetched from a public CDN.";
    cueText.textContent = "The pose model could not load. Refresh after you have a network connection.";
  }
}

function cameraErrorMessage(err) {
  const name = err && err.name;
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return {
      title: "Camera permission is blocked",
      copy: "Allow camera access for this site in your browser settings, then press Start camera again.",
    };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return {
      title: "No usable camera found",
      copy: "Connect a camera or close other apps using it, then press Start camera again.",
    };
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return {
      title: "Camera is busy",
      copy: "Another tab or app may be using the camera. Close it, then try Start camera again.",
    };
  }
  return {
    title: "Could not open the camera",
    copy: err && err.message ? err.message : "Press Start camera to try again.",
  };
}

async function requestCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error("This browser does not support camera access.");
    err.name = "NotSupportedError";
    throw err;
  }

  const tries = [
    {
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    {
      audio: false,
      video: {
        facingMode: { ideal: "user" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    { audio: false, video: true },
  ];

  let lastErr;
  for (const constraints of tries) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      lastErr = err;
      if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError" || err.name === "SecurityError")) {
        throw err;
      }
    }
  }
  throw lastErr || new Error("Could not open the camera.");
}

function detectMirror(mediaStream) {
  const track = mediaStream.getVideoTracks()[0];
  const facing = track && track.getSettings && track.getSettings().facingMode;
  return facing !== "environment";
}

function stopLoop() {
  running = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function stopCamera() {
  stopLoop();
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }
  video.srcObject = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  media.classList.remove("mirror");
  livePill.hidden = true;
  videoCue.hidden = true;
  btnStop.disabled = true;
  btnStart.disabled = !poseLandmarker;
  if (poseLandmarker) {
    setStage("idle");
    setPhase("Camera off");
    cueText.textContent = "Camera stopped. Press Start camera when you want to continue.";
  }
  if (window.speechSynthesis) window.speechSynthesis.cancel();
}

async function startCamera() {
  if (!poseLandmarker) return;
  btnStart.disabled = true;
  setStage("starting");
  loadTitle.textContent = "Starting camera…";
  loadCopy.textContent = "Your browser will ask for camera permission if it has not already.";
  cueText.textContent = "Starting camera…";
  try {
    if (stream) stopCamera();
    stream = await requestCamera();
    mirror = detectMirror(stream);
    media.classList.toggle("mirror", mirror);
    video.srcObject = stream;
    await video.play();
    running = true;
    lastStamp = -1;
    squatPhase = "up";
    smoothed = { kneeL: null, kneeR: null, hipL: null, hipR: null };
    setStage("live");
    setPhase("Watching");
    btnStop.disabled = false;
    btnStart.disabled = true;
    cueText.textContent = "Find a stance with hips, knees, and ankles in view.";
    loop();
  } catch (err) {
    console.error(err);
    const msg = cameraErrorMessage(err);
    setStage("error");
    errorTitle.textContent = msg.title;
    errorCopy.textContent = msg.copy;
    cueText.textContent = msg.copy;
    setPhase("Camera blocked");
    btnStart.disabled = false;
    btnStop.disabled = true;
  }
}

function resetReps() {
  reps = 0;
  squatPhase = "up";
  lastRepAt = 0;
  repsEl.textContent = "0";
  if (running) setPhase("Watching");
}

function speak(text, key) {
  if (!audioOn || !window.speechSynthesis || !text) return;
  const now = performance.now();
  if (now - lastSpokenAt < 3800) return;
  const count = speakCounts.get(key) || 0;
  if (count >= 3 && key !== "rep") return;
  if (text === lastSpoken && key !== "rep") return;
  speakCounts.set(key, count + 1);
  lastSpokenAt = now;
  lastSpoken = text;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.rate = 1.04;
  utter.pitch = 1;
  utter.volume = 1;
  window.speechSynthesis.speak(utter);
}

function setCue(key, text, talk) {
  cueText.textContent = text;
  videoCue.hidden = !running;
  videoCue.textContent = text;
  if (key !== lastCueKey) lastCueKey = key;
  if (talk) speak(talk, key);
}

function pickWorkingKnee(left, right) {
  if (left != null && right != null) return (left + right) / 2;
  return left != null ? left : right;
}

function updateReps(knee) {
  if (knee == null) return;
  if (knee > 148) standKnee = ema(standKnee, knee, 0.08);
  const downAt = Math.min(112, standKnee - 48);
  const upAt = Math.max(150, standKnee - 18);

  if (squatPhase === "up" && knee < downAt) {
    squatPhase = "down";
    setPhase("Bottom");
  } else if (squatPhase === "down" && knee > upAt && performance.now() - lastRepAt > 650) {
    squatPhase = "up";
    reps += 1;
    lastRepAt = performance.now();
    repsEl.textContent = String(reps);
    setPhase("Standing");
    setCue("rep", `Rep ${reps}. Stand tall, then go again when you are ready.`, `Rep ${reps}.`);
    return true;
  }
  return false;
}

function analyze(landmarks, world) {
  const leftLeg = sideOk(landmarks, IDX.lHip, IDX.lKnee, IDX.lAnkle);
  const rightLeg = sideOk(landmarks, IDX.rHip, IDX.rKnee, IDX.rAnkle);
  const src = world && world.length ? world : landmarks;

  const raw = {
    kneeL: leftLeg ? angleAt(src[IDX.lHip], src[IDX.lKnee], src[IDX.lAnkle]) : null,
    kneeR: rightLeg ? angleAt(src[IDX.rHip], src[IDX.rKnee], src[IDX.rAnkle]) : null,
    hipL: leftLeg && score(landmarks[IDX.lShoulder]) > 0.4
      ? angleAt(src[IDX.lShoulder], src[IDX.lHip], src[IDX.lKnee])
      : null,
    hipR: rightLeg && score(landmarks[IDX.rShoulder]) > 0.4
      ? angleAt(src[IDX.rShoulder], src[IDX.rHip], src[IDX.rKnee])
      : null,
  };

  smoothed.kneeL = raw.kneeL == null ? null : ema(smoothed.kneeL, raw.kneeL);
  smoothed.kneeR = raw.kneeR == null ? null : ema(smoothed.kneeR, raw.kneeR);
  smoothed.hipL = raw.hipL == null ? null : ema(smoothed.hipL, raw.hipL);
  smoothed.hipR = raw.hipR == null ? null : ema(smoothed.hipR, raw.hipR);

  kneeLEl.textContent = formatDeg(smoothed.kneeL);
  kneeREl.textContent = formatDeg(smoothed.kneeR);
  hipLEl.textContent = formatDeg(smoothed.hipL);
  hipREl.textContent = formatDeg(smoothed.hipR);

  if (!leftLeg && !rightLeg) {
    setPhase("Need a full stance");
    setCue(
      "frame",
      "Step back so hips, knees, and ankles stay in the frame.",
      "Step back so I can see your hips, knees, and ankles."
    );
    return;
  }

  const knee = pickWorkingKnee(smoothed.kneeL, smoothed.kneeR);
  const counted = updateReps(knee);
  if (counted) return;

  const midHip = mid(src[IDX.lHip], src[IDX.rHip]);
  const midShoulder = mid(src[IDX.lShoulder], src[IDX.rShoulder]);
  const lean = leanFromVertical(midHip, midShoulder);
  const bothFeet = leftLeg && rightLeg;
  const hipWidth = dist2(landmarks[IDX.lHip], landmarks[IDX.rHip]);
  const kneeWidth = dist2(landmarks[IDX.lKnee], landmarks[IDX.rKnee]);
  const ankleWidth = dist2(landmarks[IDX.lAnkle], landmarks[IDX.rAnkle]);
  const frontal =
    bothFeet && hipWidth != null && hipWidth >= 0.11;

  if (frontal && squatPhase === "up" && (knee == null || knee > 155)) {
    setCue(
      "view",
      "A side or three-quarter view makes squat depth easier to read.",
      "Try a side or three quarter view."
    );
    return;
  }

  if (knee != null && squatPhase === "down") {
    setPhase("Bottom");
    if (bothFeet && kneeWidth != null && ankleWidth != null && kneeWidth < ankleWidth * 0.72) {
      setCue(
        "knees",
        "Let your knees track over your feet as you sit.",
        "Let your knees track over your feet."
      );
      return;
    }
    if (lean != null && lean > 58) {
      setCue("chest", "Keep a prouder chest as you sit.", "Keep your chest a bit proud.");
      return;
    }
    if (knee > 118) {
      setCue(
        "depth",
        "You can sit a little deeper if that feels fine today.",
        "Sit a little deeper if that feels fine."
      );
      return;
    }
    setCue("good-depth", "Nice depth. Drive up with control.", "Nice depth. Stand up.");
    return;
  }

  if (knee != null && squatPhase === "up") {
    setPhase(knee < 150 ? "Moving" : "Standing");
    if (knee > 155) {
      setCue(
        "ready",
        "Ready when you are. Sit down and back, then stand.",
        "When you are ready, squat."
      );
    } else {
      setCue("moving", "Easy tempo. Sit, then stand all the way up.", "Easy tempo.");
    }
  }
}

function drawSkeleton(landmarks, width, height) {
  ctx.clearRect(0, 0, width, height);
  if (!landmarks || !landmarks.length) return;

  const pt = (i) => ({
    x: landmarks[i].x * width,
    y: landmarks[i].y * height,
    s: score(landmarks[i]),
  });

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [a, b] of BODY_EDGES) {
    const pa = pt(a);
    const pb = pt(b);
    if (pa.s < 0.35 || pb.s < 0.35) continue;
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.strokeStyle = "rgba(120, 224, 200, 0.9)";
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  const joints = [
    IDX.lShoulder, IDX.rShoulder,
    IDX.lHip, IDX.rHip,
    IDX.lKnee, IDX.rKnee,
    IDX.lAnkle, IDX.rAnkle,
  ];
  for (const i of joints) {
    const p = pt(i);
    if (p.s < 0.35) continue;
    const hipOrKnee = i === IDX.lHip || i === IDX.rHip || i === IDX.lKnee || i === IDX.rKnee;
    ctx.beginPath();
    ctx.arc(p.x, p.y, hipOrKnee ? 7 : 5, 0, Math.PI * 2);
    ctx.fillStyle = hipOrKnee ? "#f3b23a" : "#eef1f6";
    ctx.fill();
  }
}

function loop() {
  if (!running) return;
  rafId = requestAnimationFrame(loop);
  if (!poseLandmarker || video.readyState < 2) return;
  if (video.currentTime === lastStamp) return;
  lastStamp = video.currentTime;

  const width = video.videoWidth || 640;
  const height = video.videoHeight || 480;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const result = poseLandmarker.detectForVideo(video, performance.now());
  const landmarks = result.landmarks && result.landmarks[0];
  const world = result.worldLandmarks && result.worldLandmarks[0];
  if (!landmarks) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    smoothed = { kneeL: null, kneeR: null, hipL: null, hipR: null };
    setPhase("No pose yet");
    setCue(
      "nobody",
      "Point the camera at you so a full squat stance is visible.",
      "I cannot see a pose yet."
    );
    kneeLEl.textContent = "—";
    kneeREl.textContent = "—";
    hipLEl.textContent = "—";
    hipREl.textContent = "—";
    return;
  }
  drawSkeleton(landmarks, width, height);
  analyze(landmarks, world);
}

function toggleAudio() {
  audioOn = !audioOn;
  btnAudio.setAttribute("aria-pressed", audioOn ? "true" : "false");
  btnAudio.textContent = audioOn ? "Audio on" : "Audio off";
  if (!audioOn && window.speechSynthesis) window.speechSynthesis.cancel();
  else if (audioOn) speak("Audio on.", "audio");
}

btnStart.addEventListener("click", startCamera);
btnStop.addEventListener("click", stopCamera);
btnAudio.addEventListener("click", toggleAudio);
btnReset.addEventListener("click", resetReps);

document.addEventListener("visibilitychange", () => {
  if (document.hidden && window.speechSynthesis) window.speechSynthesis.cancel();
});

window.addEventListener("pagehide", stopCamera);

loadModel();
