// R-SAFE — Phase 1 test harness.
// Only for verifying the detection engine. Phase 2 replaces this page with the real dashboard.

import { createDetectionEngine, CameraError, ModelError } from "./engine.js";
import { KEY_LANDMARKS, POSE_CONNECTIONS, getLandmark } from "./landmarks.js";

const $ = (id) => document.getElementById(id);
const video = $("video");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");

const STATUS_TEXT = {
  MODEL_LOADING: "Loading pose model…",
  MODEL_READY: "Model ready",
  CAMERA_STARTING: "Starting camera and model…",
  CAMERA_READY: "Camera ready",
  RUNNING: "Detecting",
  STOPPED: "Stopped",
  ERROR: "Error",
};

function showError(err) {
  const box = $("error");
  let prefix = "Error";
  if (err instanceof CameraError) prefix = `Camera error (${err.code})`;
  else if (err instanceof ModelError) prefix = `Model error (${err.code})`;
  box.textContent = `${prefix}: ${err && err.message ? err.message : err}`;
  box.hidden = false;
  console.error("[R-SAFE]", err, err && err.cause);
  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
}

function draw(result) {
  if (canvas.width !== result.frameWidth || canvas.height !== result.frameHeight) {
    canvas.width = result.frameWidth;
    canvas.height = result.frameHeight;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!result.poseDetected) return;
  const lms = result.landmarks;

  ctx.lineWidth = Math.max(2, canvas.width / 400);
  ctx.strokeStyle = "rgba(47, 158, 143, 0.9)";
  for (const [a, b] of POSE_CONNECTIONS) {
    if (!lms[a].isVisible || !lms[b].isVisible) continue;
    ctx.beginPath();
    ctx.moveTo(lms[a].px, lms[a].py);
    ctx.lineTo(lms[b].px, lms[b].py);
    ctx.stroke();
  }
  const r = Math.max(3, canvas.width / 250);
  for (const lm of lms) {
    if (!lm.inFrame) continue;
    ctx.fillStyle = lm.isVisible ? "#ffffff" : "rgba(229, 83, 75, 0.8)";
    ctx.beginPath();
    ctx.arc(lm.px, lm.py, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

const fmt = (lm) =>
  `${lm.name.padEnd(17)} x=${lm.x.toFixed(3)} y=${lm.y.toFixed(3)} z=${lm.z.toFixed(3)} ` +
  `vis=${lm.visibility.toFixed(2)} pres=${lm.presence.toFixed(2)} ${lm.isVisible ? "✓" : "✗"}`;

let lastTextUpdate = 0;
function updateText(result) {
  const now = performance.now();
  if (now - lastTextUpdate < 200) return; // throttle DOM updates to 5/s
  lastTextUpdate = now;

  $("poseState").textContent = result.poseDetected
    ? (result.status === "OK" ? "Detected" : "Detected (some key landmarks missing)")
    : "No person detected — step into the camera view";
  $("visibleCount").textContent = result.visibleCount;
  $("missing").textContent = result.missingKeyLandmarks.length ? result.missingKeyLandmarks.join(", ") : "none";
  $("fps").textContent = result.fps.toFixed(1);
  $("infer").textContent = result.inferenceMs.toFixed(1);

  if (result.poseDetected) {
    $("keyData").textContent = KEY_LANDMARKS.map((n) => fmt(getLandmark(result.landmarks, n))).join("\n");
    $("allData").textContent = result.landmarks.map(fmt).join("\n");
  } else {
    $("keyData").textContent = "No pose in frame.";
    $("allData").textContent = "No pose in frame.";
  }
}

const engine = createDetectionEngine({
  video,
  onResult: (r) => { draw(r); updateText(r); },
  onError: showError,
  onStatus: (s, detail) => {
    $("status").textContent = STATUS_TEXT[s] || s;
    if (detail && detail.delegate) $("delegate").textContent = detail.delegate;
    if (s === "RUNNING") { $("stopBtn").disabled = false; $("startBtn").disabled = true; }
  },
});

$("startBtn").addEventListener("click", () => {
  $("error").hidden = true;
  $("startBtn").disabled = true;
  engine.start();
});

$("stopBtn").addEventListener("click", () => {
  engine.stop();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
});

// Release the camera when the tab closes.
window.addEventListener("pagehide", () => engine.dispose());

// Expose for console debugging: window.rsafe.lastResult
window.rsafe = engine;
