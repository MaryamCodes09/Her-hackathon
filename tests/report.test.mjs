// R-SAFE Phase 3 logic tests: session recorder, readiness gate and report builder.
// Feeds HAND-MADE landmark data through the real analysis code. This is NOT detection and NOT a webcam test.
// Run: node tests/report.test.mjs
import { normalizePose, LANDMARK } from "../js/landmarks.js";
import { EXAMS } from "../js/exams.js";
import { PostureAnalyzer } from "../js/analysis.js";
import { computeRisk } from "../js/risk.js";
import { SessionRecorder, MIN_ASSESSED_SECONDS, MIN_ASSESSED_FRAMES } from "../js/session.js";
import { buildReport, renderReportHtml, formatLike, reportFileName, DISCLAIMER, NOT_MEASURED } from "../js/report.js";

const W = 1280, H = 720;
let fails = 0;
const check = (name, cond, info = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info ? "  (" + info + ")" : ""}`); if (!cond) fails++; };

function pose(points) {
  const raw = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
  for (const [n, [x, y]] of Object.entries(points)) raw[LANDMARK[n]] = { x, y, z: 0, visibility: 0.95 };
  return normalizePose(raw, null, W, H);
}
const result = (lms, ts) => ({ timestamp: ts, poseDetected: !!lms, landmarks: lms, frameWidth: W, frameHeight: H });

/** Run `frames` frames at ~30 fps through the analyser and recorder. `make(i)` returns the points for frame i (or null = no person). */
function session(examId, make, frames = 200, rec = new SessionRecorder(), a = new PostureAnalyzer(), t0 = 0) {
  const exam = EXAMS[examId];
  for (let i = 0; i < frames; i++) {
    const pts = make(i);
    const r = result(pts ? pose(pts) : null, t0 + i * 33);
    rec.record(r, a.analyse(r, exam), exam);
  }
  return rec;
}
const goodChest = { nose: [0.5, 0.2], left_shoulder: [0.6, 0.4], right_shoulder: [0.4, 0.4], left_hip: [0.57, 0.8], right_hip: [0.43, 0.8] };
const row = (rep, id) => rep.posture.find((p) => p.id === id);

// ---- readiness gate
let rec = new SessionRecorder();
check("empty session: not ready", rec.readiness().ready === false && rec.readiness().assessedFrames === 0);
let threw = false; try { buildReport(rec.getData(), EXAMS.chest); } catch { threw = true; }
check("empty session: report is refused", threw);

rec = session("chest", () => goodChest, 20);
check("20 frames (0.7 s): still not ready", !rec.readiness().ready, rec.readiness().reason);
rec = session("chest", () => goodChest, MIN_ASSESSED_FRAMES + 20); // ~2.6 s
check("enough frames but under the time minimum: not ready", !rec.readiness().ready, `${rec.readiness().assessedSeconds.toFixed(1)} s`);
rec = session("chest", () => goodChest, 200); // ~6.6 s
check("200 frames (6.6 s): ready", rec.readiness().ready, `${rec.readiness().assessedSeconds.toFixed(1)} s, min ${MIN_ASSESSED_SECONDS} s / ${MIN_ASSESSED_FRAMES} frames`);

rec = session("chest", () => null, 200);
check("no person for the whole session: not ready", !rec.readiness().ready && rec.getData().noPoseFrames === 200);
rec = session("chest", () => ({ nose: [0.5, 0.2], left_shoulder: [0.6, 0.4] }), 200);
check("required landmark missing throughout: not ready", !rec.readiness().ready && rec.getData().missingFrames === 200);

// a gap longer than 500 ms must not count as examination time
rec = new SessionRecorder();
let a = new PostureAnalyzer();
session("chest", () => goodChest, 3, rec, a, 0);
session("chest", () => goodChest, 3, rec, a, 60000);
check("long gap between frames is not counted", rec.getData().assessedSeconds < 1, `${rec.getData().assessedSeconds.toFixed(2)} s`);

// ---- ideal chest session -> report matches the live analysis
rec = session("chest", () => goodChest, 200);
let rep = buildReport(rec.getData(), EXAMS.chest, { generatedAt: new Date(2026, 10, 26, 14, 32), delegate: "CPU" });
check("ideal chest: score 0 low, same as computeRisk", rep.summary.score === 0 && rep.summary.band.id === "low" && rep.summary.status === "ok");
check("ideal chest: exam is Chest PA", rep.exam.id === "chest" && rep.exam.title === "Chest PA");
check("ideal chest: posture has 4 checks (movement separate)", rep.posture.length === 4 && !rep.posture.some((p) => p.id === "movement"), rep.posture.map((p) => p.id).join(","));
check("ideal chest: all posture checks within limit 100% of time", rep.posture.every((p) => p.status === "ok" && p.withinLimitPct === 100));
check("ideal chest: no issues -> single 'clear' entry", rep.issues.length === 1 && rep.issues[0].severity === "ok");
check("ideal chest: movement measured", rep.movement.measured && rep.movement.status === "ok", rep.movement.statement);
check("ideal chest: risk rows sum to total", Math.abs(rep.risk.sum - rep.summary.score) < 0.5 && rep.risk.rows.length === 5);
check("file name", reportFileName(rep) === "R-SAFE_Chest_2026-11-26_1432", reportFileName(rep));

// landmarks: chest tracks 7; elbows were never visible (hidden) -> low visibility, not invented
const elbow = rep.landmarks.find((l) => l.name === "left_elbow");
check("landmarks: 7 listed for chest", rep.landmarks.length === 7);
check("landmarks: hidden elbow reported as fail with low share", elbow.status === "fail" && elbow.visibleShare === 0, `${elbow.visibleShare}%`);
const shoulder = rep.landmarks.find((l) => l.name === "left_shoulder");
check("landmarks: shoulder required + 100% visible", shoulder.required && shoulder.visibleShare === 100 && shoulder.status === "ok");
check("landmarks: non-required low visibility is not raised as an issue", !rep.issues.some((i) => /elbow/i.test(i.title)));

// ---- raised left shoulder, hips hidden -> issues, Not Measured, uncertainty points
const noHips = { nose: [0.5, 0.2], left_shoulder: [0.6, 0.36], right_shoulder: [0.4, 0.4] };
rec = session("chest", () => noHips, 200);
rep = buildReport(rec.getData(), EXAMS.chest);
check("raised shoulder: flagged out of limit", row(rep, "shoulderLevel").status === "fail", row(rep, "shoulderLevel").latest);
check("raised shoulder: issue names the patient's left", rep.issues.some((i) => i.severity === "fail" && /left shoulder/.test(i.text)), rep.issues[0].text);
check("raised shoulder: recommendation names the patient's left", rep.recommendations[0].level === "fail" && /left shoulder/.test(rep.recommendations[0].text), rep.recommendations[0].text);
check("no hips: tilt and symmetry are Not Measured everywhere", ["trunkTilt", "symmetry"].every((id) => {
  const p = row(rep, id); return p.latest === NOT_MEASURED && p.average === NOT_MEASURED && p.worst === NOT_MEASURED && p.withinLimitPct === null && p.status === "na";
}));
check("no hips: Not Measured checks listed as notes with the reason", rep.issues.filter((i) => i.severity === "info" && /Not Measured/.test(i.title)).length === 2 && rep.issues.some((i) => /Hips not visible/.test(i.text)));
const live = computeRisk({ state: "OK", metrics: rec.getData().snapshot.metrics }, EXAMS.chest);
check("risk score in the report equals computeRisk on the same frame", rep.summary.score === live.score, `${rep.summary.score} vs ${live.score}`);
check("risk table lists uncertainty factor 0.25 for unmeasured checks", rep.risk.rows.filter((r) => r.status === "na" && r.factor === 0.25).length >= 2);

// ---- recurring problem: leaning for the first 60% of the session, upright afterwards
const lean = { ...goodChest, left_shoulder: [0.66, 0.4], right_shoulder: [0.46, 0.4], nose: [0.56, 0.2] };
rec = session("chest", (i) => (i < 120 ? lean : goodChest), 200);
rep = buildReport(rec.getData(), EXAMS.chest);
check("recurring: latest frame is within limit", row(rep, "trunkTilt").status === "ok");
check("recurring: earlier problem still reported", rep.issues.some((i) => /recurring/.test(i.title) && /Flagged in \d+%/.test(i.text)), rep.issues.map((i) => i.title).join(" | "));
check("recurring: earlier advice is kept in recommendations", rep.recommendations.some((r) => /^Earlier in this session/.test(r.text)));
check("recurring: time within limit is below 100%", row(rep, "trunkTilt").withinLimitPct < 100, `${row(rep, "trunkTilt").withinLimitPct}%`);

// ---- no person for 30% of the session -> data-quality note
rec = session("chest", (i) => (i % 10 < 3 ? null : goodChest), 300);
rep = buildReport(rec.getData(), EXAMS.chest);
check("data quality: missing-person share reported", rep.issues.some((i) => i.title === "Data quality" && /No person was detected in \d+%/.test(i.text)));

// ---- movement
rec = session("chest", (i) => ({ ...goodChest, left_shoulder: [0.6 + 0.03 * Math.sin((2 * Math.PI * i) / 30), 0.4], right_shoulder: [0.4 + 0.03 * Math.sin((2 * Math.PI * i) / 30), 0.4] }), 200);
rep = buildReport(rec.getData(), EXAMS.chest);
check("swaying patient: movement flagged, peak and within-limit reported", rep.movement.status === "fail" && /peak/.test(rep.movement.statement), rep.movement.statement);

// ---- skull + hand
const goodSkull = { nose: [0.5, 0.45], left_eye: [0.53, 0.4], right_eye: [0.47, 0.4], left_ear: [0.58, 0.42], right_ear: [0.42, 0.42] };
rec = session("skull", () => goodSkull, 200);
rep = buildReport(rec.getData(), EXAMS.skull);
check("skull: report built, 4 posture-or-movement checks, score 0", rep.exam.id === "skull" && rep.summary.score === 0 && rep.posture.length === 3);
rec = session("skull", () => ({ ...goodSkull, left_ear: undefined, right_ear: undefined }) && { nose: [0.5, 0.45], left_eye: [0.53, 0.4], right_eye: [0.47, 0.4] }, 200);
rep = buildReport(rec.getData(), EXAMS.skull);
check("skull, no ears: head rotation Not Measured", row(rep, "headYaw").latest === NOT_MEASURED && row(rep, "headYaw").reason.length > 0);

const goodHand = { right_elbow: [0.5, 0.85], right_wrist: [0.5, 0.6], right_index: [0.47, 0.4], right_pinky: [0.55, 0.42] };
rec = session("hand", () => goodHand, 200);
rep = buildReport(rec.getData(), EXAMS.hand);
check("hand: right side reported", rep.side === "right" && rep.landmarks.every((l) => l.name.startsWith("right_")), rep.landmarks.map((l) => l.name).join(","));
check("hand: required wrist/index/pinky are marked", rep.landmarks.filter((l) => l.required).map((l) => l.label).sort().join(",") === "index,pinky,wrist");
const rotRow = row(rep, "handRotation");
check("hand rotation: worst value is the LOWEST ratio", Number(rotRow.worst.replace(/[^\d.]/g, "")) <= Number(rotRow.average.replace(/[^\d.]/g, "")), `avg ${rotRow.average}, worst ${rotRow.worst}`);

// ---- exam change resets the record (a report never mixes exams)
rec = session("chest", () => goodChest, 200);
const hexam = EXAMS.hand; const a2 = new PostureAnalyzer();
const r1 = result(pose(goodHand), 99999);
rec.record(r1, a2.analyse(r1, hexam), hexam);
check("exam change starts a new record", rec.getData().examId === "hand" && rec.getData().frames === 1 && !rec.readiness().ready);
threw = false; try { buildReport(rec.getData(), EXAMS.chest); } catch { threw = true; }
check("report for the wrong exam is refused", threw);

// ---- formatLike keeps units/precision, never invents
check("formatLike: degrees", formatLike("3.2°", 4.567) === "4.6°");
check("formatLike: percent text", formatLike("12% offset", 7.4) === "7% offset");
check("formatLike: ratio", formatLike("span ratio 0.52", 0.4) === "span ratio 0.40");
check("formatLike: missing template", formatLike(null, 1) === NOT_MEASURED);

// ---- HTML
rec = session("chest", () => noHips, 200);
rep = buildReport(rec.getData(), EXAMS.chest, { delegate: "GPU" });
const html = renderReportHtml(rep);
check("html: brand, tagline, disclaimer", html.includes("R-SAFE") && html.includes("Prevent Before Exposure") && html.includes(DISCLAIMER));
check("html: all sections present", ["Posture analysis", "Landmark visibility", "Movement assessment", "Detected issues", "Demonstration risk score calculation", "Corrective recommendations"].every((h) => html.includes(h)));
check("html: says demonstration score is not a clinical prediction", /not a clinical risk prediction/.test(html));
check("html: Not Measured shown", html.includes("Not Measured"));
check("html: status labels are text, not colour only", ["Out of limit", "Not Measured"].every((t) => html.includes(t)));
const evil = { ...rep, exam: { ...rep.exam, title: '<img src=x onerror=alert(1)>' } };
check("html: escapes markup", !renderReportHtml(evil).includes("<img src=x"));
check("html: no video/image elements", !/<(video|canvas|img)\b/.test(html));

console.log(fails ? `\n${fails} FAILED` : "\nAll report tests passed.");
process.exit(fails ? 1 : 0);
