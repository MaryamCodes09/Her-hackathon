// R-SAFE Phase 2 — Dashboard controller.
// Uses the Phase 1 engine unchanged (createDetectionEngine) and adds analysis + UI.

import { createDetectionEngine, CameraError, ModelError } from "./engine.js";
import { POSE_CONNECTIONS, getLandmark } from "./landmarks.js";
import { EXAMS, DEFAULT_EXAM, prettyName } from "./exams.js";
import { PostureAnalyzer, resolveHandSide } from "./analysis.js";
import { computeRisk, buildRecommendations } from "./risk.js";
// Phase 3 report modules (session.js, report.js) are loaded with dynamic import() further down.
// They used to be static imports here. A single missing or failing report file then stopped this whole
// module from running, which left every dashboard button dead with no visible error (Phase 3 bug).
// Now the Phase 2 dashboard always starts; only the report feature is disabled if its files fail.

const $ = (id) => document.getElementById(id);
const el = {
  video: $("video"), canvas: $("overlay"), stage: $("stage"),
  startBtn: $("startBtn"), stopBtn: $("stopBtn"), restartBtn: $("restartBtn"), engineStatus: $("engineStatus"),
  examTitle: $("examTitle"), examAssumption: $("examAssumption"),
  stageMessage: $("stageMessage"), stageMessageTitle: $("stageMessageTitle"), stageMessageText: $("stageMessageText"),
  stageBanner: $("stageBanner"),
  tPose: $("tPose"), tVisible: $("tVisible"), tFps: $("tFps"), tInfer: $("tInfer"), tDelegate: $("tDelegate"),
  landmarkList: $("landmarkList"), lmSide: $("lmSide"),
  riskScore: $("riskScore"), riskBand: $("riskBand"), riskMarker: $("riskMarker"), riskAdvice: $("riskAdvice"),
  riskBreakdown: $("riskBreakdown"), recs: $("recs"), metrics: $("metrics"),
  // Phase 3 report UI
  repPanel: document.querySelector(".report-panel"), repStatus: $("repStatus"), repProgress: $("repProgress"), repLive: $("repLive"),
  repGenerate: $("repGenerate"), repPreview: $("repPreview"), repPdf: $("repPdf"), repPrint: $("repPrint"),
  dialog: $("reportDialog"), rdPdf: $("rdPdf"), rdPrint: $("rdPrint"), rdClose: $("rdClose"),
  reportPreview: $("reportPreview"), reportPrint: $("reportPrint"),
};
const ctx = el.canvas.getContext("2d");

const COLORS = {
  ok: "#5cc8a8", warn: "#f0a04b", fail: "#e8604f", na: "#8aa0b0",
  field: "#f3b54a", bone: "rgba(221, 231, 237, 0.85)", dim: "rgba(138, 160, 176, 0.35)",
};
const STATUS_LABEL = { ok: "Within limit", warn: "Check", fail: "Out of limit", na: "Not measured" };

let exam = EXAMS[DEFAULT_EXAM];
const analyzer = new PostureAnalyzer();
const MIN_ASSESSED_SECONDS = 5;          // display value; the real gate lives in session.js
/** Stand-in used until (or unless) the report modules load. It records nothing and never reports "ready". */
class NullRecorder {
  constructor() { this.examId = null; }
  reset(examId) { this.examId = examId; }
  record() {}
  getData() { return null; }
  readiness() { return { ready: false, progress: 0, assessedFrames: 0, assessedSeconds: 0, reason: reportLoadMessage }; }
}
let reportLoadMessage = "Loading the report module…";
let reportFailed = false;                // true when session.js / report.js could not be loaded
let minAssessedSeconds = MIN_ASSESSED_SECONDS;
let reportApi = null;                    // { buildReport, renderReportHtml, reportFileName } once loaded
let recorder = new NullRecorder();       // Phase 3: replaced by a real SessionRecorder once session.js loads
let currentReport = null;                // last generated report (a snapshot)
let processor = null;                    // "GPU" or "CPU", from the engine
let wasReady = false;
let lastUiUpdate = 0;

// ---------------------------------------------------------------- helpers

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function setEngineStatus(text, state) {
  el.engineStatus.textContent = text;
  el.engineStatus.dataset.state = state;
}

function showStageMessage(title, text, kind = "info") {
  el.stageMessageTitle.textContent = title;
  el.stageMessageText.textContent = text;
  el.stageMessage.dataset.kind = kind;
  el.stageMessage.hidden = false;
}
const hideStageMessage = () => { el.stageMessage.hidden = true; };

function setBanner(text) {
  if (text) { el.stageBanner.textContent = text; el.stageBanner.hidden = false; }
  else el.stageBanner.hidden = true;
}

function resetReadout(message = "Start the camera to begin.") {
  el.riskScore.textContent = "—";
  el.riskBand.textContent = "Waiting for camera";
  el.riskBand.dataset.band = "none";
  el.riskMarker.hidden = true;
  el.riskAdvice.textContent = message;
  el.stage.dataset.band = "none";
  el.riskBreakdown.innerHTML = `<tr><td colspan="3">No data yet.</td></tr>`;
  el.metrics.innerHTML = `<li class="empty">Measurements appear once the patient is detected.</li>`;
  renderRecs(exam.tips.map((t) => ({ level: "info", text: t })));
  for (const k of ["tPose", "tVisible", "tFps", "tInfer"]) el[k].textContent = "—";
  setBanner(null);
  renderLandmarks(null);
}

// ---------------------------------------------------------------- exam selection

let examReady = false; // false until the first selectExam() call at the bottom of this file
function selectExam(id) {
  if (examReady && exam.id === id) return; // clicking the selected exam changes nothing
  examReady = true;
  exam = EXAMS[id];
  const head = document.querySelector(".viewer-head");
  if (head) { head.classList.remove("switching"); void head.offsetWidth; head.classList.add("switching"); } // Phase 4: soft fade
  document.querySelectorAll(".exam-switch button").forEach((b) => {
    b.setAttribute("aria-checked", String(b.dataset.exam === id));
    b.tabIndex = b.dataset.exam === id ? 0 : -1;
  });
  el.examTitle.textContent = exam.title;
  el.examAssumption.textContent = exam.assumption;
  analyzer.reset();
  if (recorder.examId !== id) { recorder.reset(id); clearReport(); }
  if (engine.isRunning) {
    const r = engine.lastResult;
    if (r) handleResult(r, true);
  } else {
    resetReadout();
  }
}

const examButtons = [...document.querySelectorAll(".exam-switch button")];
examButtons.forEach((b, i) => {
  b.addEventListener("click", () => selectExam(b.dataset.exam));
  b.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const next = examButtons[(i + (e.key === "ArrowRight" ? 1 : examButtons.length - 1)) % examButtons.length];
    next.focus();
    selectExam(next.dataset.exam);
  });
});

// ---------------------------------------------------------------- rendering

function renderLandmarks(result) {
  let side = null;
  let names = exam.tracked;
  if (exam.id === "hand") {
    side = result && result.poseDetected ? resolveHandSide(result.landmarks) : null;
    names = exam.tracked.map((n) => `${side || "left"}_${n}`);
    el.lmSide.textContent = side ? `Tracking patient's ${side} hand` : "Hand chosen automatically";
  } else {
    el.lmSide.textContent = "";
  }
  const required = new Set(analyzer.requiredNames(exam, result && result.poseDetected ? result.landmarks : null));

  el.landmarkList.innerHTML = names.map((n) => {
    const lm = result && result.poseDetected ? getLandmark(result.landmarks, n) : null;
    const pct = lm ? Math.round(lm.visibility * 100) : null;
    const vis = lm ? (lm.isVisible ? "yes" : "no") : "unknown";
    const label = exam.id === "hand" ? prettyName(n.replace(/^(left|right)_/, "")) : prettyName(n);
    return `<li data-vis="${vis}" data-required="${required.has(n) ? "yes" : "no"}">
      <span class="lm-name">${escapeHtml(label)}${required.has(n) ? "<em>required</em>" : ""}</span>
      <span class="lm-pct">${pct === null ? "—" : pct + "%"}${lm && !lm.inFrame ? " · out of frame" : ""}</span>
      <span class="lm-bar"><span style="width:${pct || 0}%"></span></span>
    </li>`;
  }).join("");
}

function renderRecs(recs) {
  el.recs.innerHTML = recs.map((r) => `<li data-level="${r.level}">${escapeHtml(r.text)}</li>`).join("");
}

function renderMetrics(analysis) {
  if (analysis.state !== "OK") {
    const msg = analysis.state === "NO_POSE" ? "No person detected." : `Waiting for: ${analysis.missingRequired.join(", ")}.`;
    el.metrics.innerHTML = `<li class="empty">${escapeHtml(msg)}</li>`;
    return;
  }
  el.metrics.innerHTML = analysis.metrics.map((m) => `
    <li data-status="${m.status}">
      <span class="m-label">${escapeHtml(m.label)}</span>
      <span class="m-value" title="${STATUS_LABEL[m.status]}">${escapeHtml(m.status === "na" ? "Not measured" : m.display)}</span>
      <span class="m-detail">${escapeHtml(m.detail)}</span>
    </li>`).join("");
}

function renderRisk(risk) {
  if (risk.score === null) {
    el.riskScore.textContent = "—";
    el.riskBand.textContent = "Cannot assess";
    el.riskBand.dataset.band = "none";
    el.riskMarker.hidden = true;
    el.riskAdvice.textContent = risk.reason;
    el.stage.dataset.band = "none";
    el.riskBreakdown.innerHTML = `<tr><td colspan="3">${escapeHtml(risk.reason)}</td></tr>`;
    return;
  }
  el.riskScore.textContent = risk.score;
  el.riskBand.textContent = risk.band.label;
  el.riskBand.dataset.band = risk.band.id;
  el.riskMarker.hidden = false;
  el.riskMarker.style.left = `${risk.score}%`;
  el.riskAdvice.textContent = risk.band.advice;
  el.stage.dataset.band = risk.band.id;
  el.riskBreakdown.innerHTML = risk.contributions.map((c) => `
    <tr><td>${escapeHtml(c.label)}</td><td>${STATUS_LABEL[c.status]}</td><td>${c.points.toFixed(1)} / ${c.weight}</td></tr>`).join("")
    + `<tr><td><b>Total</b></td><td></td><td><b>${risk.score}</b></td></tr>`;
}

function line(a, b, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(a.px, a.py);
  ctx.lineTo(b.px, b.py);
  ctx.stroke();
}

function drawOverlay(result, analysis) {
  if (el.canvas.width !== result.frameWidth || el.canvas.height !== result.frameHeight) {
    el.canvas.width = result.frameWidth;
    el.canvas.height = result.frameHeight;
  }
  ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
  if (!result.poseDetected) return;

  const lms = result.landmarks;
  const w = Math.max(2, el.canvas.width / 360);
  ctx.lineCap = "round";

  // Base skeleton (dim)
  for (const [a, b] of POSE_CONNECTIONS) {
    if (lms[a].isVisible && lms[b].isVisible) line(lms[a], lms[b], COLORS.dim, w);
  }

  // Exam landmarks highlighted
  const side = exam.id === "hand" ? analysis.side || resolveHandSide(lms) : null;
  const tracked = new Set(exam.tracked.map((n) => (side ? `${side}_${n}` : n)));
  const r = Math.max(3, el.canvas.width / 240);
  for (const lm of lms) {
    if (!lm.inFrame) continue;
    const isTracked = tracked.has(lm.name);
    ctx.fillStyle = !lm.isVisible ? "rgba(232, 96, 79, 0.75)" : isTracked ? COLORS.bone : COLORS.dim;
    ctx.beginPath();
    ctx.arc(lm.px, lm.py, isTracked ? r * 1.25 : r * 0.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Measurement guides
  const g = analysis.guides || {};
  const gw = w * 1.8;
  if (g.shoulderLine) line(g.shoulderLine.a, g.shoulderLine.b, COLORS[g.shoulderLine.status], gw);
  if (g.trunkLine) {
    // vertical reference through the hip midpoint, then the actual trunk line
    const top = { px: g.trunkLine.a.px, py: g.trunkLine.b.py };
    ctx.setLineDash([gw * 3, gw * 3]);
    line(g.trunkLine.a, top, COLORS.field, w);
    ctx.setLineDash([]);
    line(g.trunkLine.a, g.trunkLine.b, COLORS[g.trunkLine.status], gw);
  }
  if (g.eyeLine) line(g.eyeLine.a, g.eyeLine.b, COLORS[g.eyeLine.status], gw);
  if (g.midline) line(g.midline.top, g.midline.nose, COLORS[g.midline.status], gw);
  if (g.forearm) line(g.forearm.a, g.forearm.b, COLORS[g.forearm.status], gw);
  if (g.hand) {
    line(g.hand.W, g.hand.knuckles, COLORS[g.hand.status], gw);
    line(g.hand.I, g.hand.P, COLORS[g.hand.status], gw);
  }
  if (g.reference) {
    ctx.strokeStyle = COLORS.field;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(g.reference.px, g.reference.py, r * 2.4, 0, Math.PI * 2);
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- per-frame

function handleResult(result, forceUi = false) {
  const analysis = analyzer.analyse(result, exam);
  if (!forceUi) recorder.record(result, analysis, exam); // every frame, before UI throttling
  drawOverlay(result, analysis);

  const now = performance.now();
  if (!forceUi && now - lastUiUpdate < 160) return; // ~6 UI updates per second
  lastUiUpdate = now;

  el.tPose.textContent = result.poseDetected ? "Detected" : "None";
  el.tVisible.textContent = result.poseDetected ? `${result.visibleCount} / 33` : "0 / 33";
  el.tFps.textContent = `${result.fps.toFixed(0)} fps`;
  el.tInfer.textContent = `${result.inferenceMs.toFixed(0)} ms`;

  if (analysis.state === "NO_POSE") setBanner("No person detected. Ask the patient to step into view.");
  else if (analysis.state === "MISSING") setBanner(`Not visible: ${analysis.missingRequired.join(", ")}`);
  else setBanner(null);

  renderLandmarks(result);
  renderMetrics(analysis);
  renderRisk(computeRisk(analysis, exam));
  renderRecs(buildRecommendations(analysis, exam));
  updateReportPanel();
}

// ---------------------------------------------------------------- report (Phase 3)

function updateReportPanel() {
  const rd = recorder.readiness();
  el.repGenerate.disabled = !rd.ready;
  el.repProgress.style.width = `${Math.round(rd.progress * 100)}%`;
  el.repPanel.dataset.ready = rd.ready ? "yes" : "no";
  const has = !!currentReport;
  for (const b of [el.repPreview, el.repPdf, el.repPrint]) b.disabled = !has;

  if (reportFailed) {
    el.repStatus.textContent = reportLoadMessage;
    el.repGenerate.disabled = true;
    for (const b of [el.repPreview, el.repPdf, el.repPrint]) b.disabled = true;
    return;
  }
  if (has) {
    el.repStatus.textContent = `Report generated ${currentReport.generatedAt.toLocaleTimeString("en-GB")} for ${currentReport.exam.title}. ` +
      (rd.ready ? "Generate again to include newer data." : "");
  } else if (rd.ready) {
    el.repStatus.textContent = `Ready: ${rd.assessedSeconds.toFixed(0)} s of assessed data from ${rd.assessedFrames} frames.`;
  } else if (rd.assessedFrames === 0 && !engine.isRunning) {
    el.repStatus.textContent = `Start the camera to collect at least ${minAssessedSeconds} s of examination data.`;
  } else {
    el.repStatus.textContent = rd.reason;
  }
  if (rd.ready !== wasReady) {
    wasReady = rd.ready;
    el.repLive.textContent = rd.ready ? "Report data is ready. You can generate the report." : "";
  }
}

function clearReport() {
  currentReport = null;
  el.reportPreview.innerHTML = "";
  el.reportPrint.innerHTML = "";
  if (el.dialog.open) el.dialog.close();
  updateReportPanel();
}

function generateReport() {
  if (!reportApi || !recorder.readiness().ready) return; // never build a report without enough real data
  try {
    currentReport = reportApi.buildReport(recorder.getData(), exam, { delegate: processor });
  } catch (err) {
    console.error("[R-SAFE] report", err);
    el.repStatus.textContent = "The report could not be built from the recorded data. Keep the patient in view and try again.";
    return;
  }
  const html = reportApi.renderReportHtml(currentReport);
  el.reportPreview.innerHTML = html;
  el.reportPrint.innerHTML = html;
  updateReportPanel();
  openPreview();
}

function openPreview() {
  if (!currentReport) return;
  if (!el.dialog.open) el.dialog.showModal();
  el.dialog.querySelector(".rd-scroll").scrollTop = 0;
}

/** Print the report. The browser's print dialog can also save it as a PDF. */
function printReport() {
  if (!currentReport) return;
  const previousTitle = document.title;
  // Browsers use the page title as the suggested file name.
  document.title = reportApi.reportFileName(currentReport);
  const restore = () => { document.title = previousTitle; window.removeEventListener("afterprint", restore); };
  window.addEventListener("afterprint", restore);
  window.print();
}

el.repGenerate.addEventListener("click", generateReport);
el.repPreview.addEventListener("click", openPreview);
el.repPdf.addEventListener("click", printReport); // "Download PDF" = print dialog, destination Save as PDF
el.repPrint.addEventListener("click", printReport);
el.rdPdf.addEventListener("click", printReport);
el.rdPrint.addEventListener("click", printReport);
el.rdClose.addEventListener("click", () => el.dialog.close());
el.dialog.addEventListener("click", (e) => { if (e.target === el.dialog) el.dialog.close(); }); // click on the backdrop

// ---------------------------------------------------------------- errors

function explainError(err) {
  if (err instanceof CameraError) {
    const fixes = {
      PERMISSION_DENIED: "Click the camera icon or padlock in the address bar, allow the camera, then press Start camera again.",
      NO_CAMERA: "Connect a webcam, or use a device with a camera, then try again.",
      CAMERA_IN_USE: "Close other apps or tabs using the camera (video calls, other camera pages), then try again.",
      INSECURE_CONTEXT: "Open the dashboard from http://localhost or an https:// address. Opening the file directly does not allow the camera.",
      UNSUPPORTED: "Use a current version of Chrome, Edge, Firefox or Safari.",
      TIMEOUT: "The camera opened but sent no video. Reconnect it or restart the browser.",
    };
    return { title: "Camera could not start", text: `${err.message} ${fixes[err.code] || ""}`.trim() };
  }
  if (err instanceof ModelError) {
    return { title: "Pose model could not load", text: `${err.message} The first load downloads the model from the internet.` };
  }
  return { title: "Detection stopped", text: `${err && err.message ? err.message : err}. Press Start camera to try again.` };
}

function onError(err) {
  console.error("[R-SAFE]", err, err && err.cause);
  const { title, text } = explainError(err);
  showStageMessage(title, text, "error");
  setEngineStatus("Error", "error");
  el.startBtn.disabled = false;
  el.startBtn.hidden = false;
  el.startBtn.textContent = "Try again";
  el.stopBtn.hidden = true;
  el.restartBtn.hidden = true;
  ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
  resetReadout("Fix the problem shown in the camera view, then try again.");
}

// ---------------------------------------------------------------- engine

const STATUS = {
  MODEL_LOADING: ["Loading pose model", "busy"],
  MODEL_READY: ["Model ready", "busy"],
  CAMERA_STARTING: ["Starting camera", "busy"],
  CAMERA_READY: ["Camera ready", "busy"],
  RUNNING: ["Live", "running"],
  STOPPED: ["Camera off", "idle"],
};

const engine = createDetectionEngine({
  video: el.video,
  onResult: (r) => handleResult(r),
  onError,
  onStatus: (s, detail) => {
    if (STATUS[s]) setEngineStatus(...STATUS[s]);
    if (detail && detail.delegate) { processor = detail.delegate === "GPU" ? "GPU" : "CPU"; el.tDelegate.textContent = processor; }
    if (s === "CAMERA_STARTING") showStageMessage("Starting camera and pose model", "Allow camera access if the browser asks. The pose model downloads on first use, which can take a few seconds.", "loading");
    if (s === "RUNNING") {
      hideStageMessage();
      el.startBtn.hidden = true;
      el.stopBtn.hidden = false;
      el.restartBtn.hidden = false;
      watchCameraTrack();
    }
  },
});

el.startBtn.addEventListener("click", () => {
  el.startBtn.disabled = true;
  analyzer.reset();
  recorder.reset(exam.id); // a new camera session starts a new examination record
  clearReport();
  engine.start();
});

el.stopBtn.addEventListener("click", () => {
  engine.stop();
  analyzer.reset();
  ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
  el.stopBtn.hidden = true;
  el.restartBtn.hidden = true;
  el.startBtn.hidden = false;
  el.startBtn.disabled = false;
  el.startBtn.textContent = "Start camera";
  showStageMessage("Camera is off", "Start the camera to resume.");
  resetReadout();
  updateReportPanel(); // recorded data is kept so the report can still be generated
});

// ---------------------------------------------------------------- Phase 4: camera recovery

/** If the camera is unplugged or taken by another app, say so and offer "Try again" instead of freezing. */
function watchCameraTrack() {
  const src = el.video.srcObject;
  const track = src && src.getVideoTracks ? src.getVideoTracks()[0] : null;
  if (!track) return;
  track.addEventListener("ended", () => {
    if (!engine.isRunning) return; // Stop camera does not fire "ended"; this is a genuine loss
    engine.stop();
    onError(new Error("The camera stopped sending video. It may have been unplugged or taken by another app."));
  }, { once: true });
}

/** Restart = stop the camera, then start it again. The recorded examination data is kept. */
async function restartCamera() {
  el.restartBtn.disabled = true;
  engine.stop();
  analyzer.reset();
  ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
  el.stopBtn.hidden = true;
  el.restartBtn.hidden = true;
  el.startBtn.hidden = false;
  el.startBtn.disabled = true;
  setEngineStatus("Restarting camera", "busy");
  showStageMessage("Restarting camera", "Releasing the camera, then starting it again.", "loading");
  await new Promise((r) => setTimeout(r, 400)); // give the OS a moment to free the device
  el.restartBtn.disabled = false;
  engine.start();
}
el.restartBtn.addEventListener("click", restartCamera);

window.addEventListener("pagehide", () => engine.dispose());
window.rsafe = { engine, analyzer, get recorder() { return recorder; }, get reportReady() { return !!reportApi; }, refreshReportPanel: updateReportPanel, get exam() { return exam; }, get report() { return currentReport; } }; // console debugging

selectExam(DEFAULT_EXAM);

// ---------------------------------------------------------------- Phase 3 modules, loaded last and optionally

async function loadReportModules() {
  try {
    const [sess, rep] = await Promise.all([import("./session.js"), import("./report.js")]);
    minAssessedSeconds = sess.MIN_ASSESSED_SECONDS;
    recorder = new sess.SessionRecorder();
    recorder.reset(exam.id);
    reportApi = { buildReport: rep.buildReport, renderReportHtml: rep.renderReportHtml, reportFileName: rep.reportFileName };
    reportFailed = false;
  } catch (err) {
    console.error("[R-SAFE] The report modules could not be loaded. The dashboard and camera still work.", err);
    reportFailed = true;
    reportLoadMessage = "Report feature unavailable: js/session.js or js/report.js could not be loaded. The rest of the dashboard works. Re-copy those files from the project and reload.";
  }
  updateReportPanel();
}
loadReportModules();

window.__rsafeBoot = true; // read by the boot self-check in dashboard.html
{ const b = document.getElementById("bootError"); if (b) b.hidden = true; } // clear a late false alarm
