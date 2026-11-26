// R-SAFE logic tests. Feeds HAND-MADE landmark data into the analysis and risk modules
// to check the geometry and scoring rules. This is NOT detection and NOT a webcam test.
// Run: node tests/logic.test.mjs
import { normalizePose, LANDMARK } from "../js/landmarks.js";
import { EXAMS } from "../js/exams.js";
import { PostureAnalyzer } from "../js/analysis.js";
import { computeRisk, buildRecommendations } from "../js/risk.js";

const W = 1280, H = 720;
let fails = 0;
const check = (name, cond, info = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info ? "  (" + info + ")" : ""}`); if (!cond) fails++; };

// Build a pose: all landmarks hidden except those given ({name: [x, y]} in 0..1, unmirrored image).
function pose(points) {
  const raw = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
  for (const [n, [x, y]] of Object.entries(points)) raw[LANDMARK[n]] = { x, y, z: 0, visibility: 0.95 };
  return normalizePose(raw, null, W, H);
}
const result = (lms, ts) => ({ timestamp: ts, poseDetected: !!lms, landmarks: lms, frameWidth: W, frameHeight: H });

// Patient facing camera: patient's LEFT is image RIGHT (larger x).
const goodChest = { nose: [0.5, 0.2], left_shoulder: [0.6, 0.4], right_shoulder: [0.4, 0.4], left_hip: [0.57, 0.8], right_hip: [0.43, 0.8] };

function run(examId, pts, frames = 40, sway = 0) {
  const a = new PostureAnalyzer(); let out;
  for (let i = 0; i < frames; i++) {
    const p = {}; for (const [k, [x, y]] of Object.entries(pts)) p[k] = [x + sway * Math.sin((2 * Math.PI * i) / 30), y]; // slow ~1 s sway
    out = a.analyse(result(pose(p), i * 33), EXAMS[examId]);
  }
  return out;
}
const m = (out, id) => out.metrics.find((x) => x.id === id);

// Chest — ideal
let o = run("chest", goodChest);
let r = computeRisk(o, EXAMS.chest);
check("chest ideal: state OK", o.state === "OK");
check("chest ideal: shoulder ~0°", m(o, "shoulderLevel").value < 0.5, m(o, "shoulderLevel").display);
check("chest ideal: all ok", o.metrics.every((x) => x.status === "ok"), o.metrics.map((x) => x.id + ":" + x.status).join(" "));
check("chest ideal: score 0, band low", r.score === 0 && r.band.id === "low", `score ${r.score}`);

// Chest — patient's left shoulder raised (smaller y)
o = run("chest", { ...goodChest, left_shoulder: [0.6, 0.36] });
const sl = m(o, "shoulderLevel");
check("left shoulder raised: fail", sl.status === "fail", sl.display);
check("left shoulder raised: names LEFT", /left shoulder/.test(sl.rec), sl.rec);

// Chest — shoulders shifted toward image right = lean toward patient's LEFT
o = run("chest", { ...goodChest, left_shoulder: [0.66, 0.4], right_shoulder: [0.46, 0.4], nose: [0.56, 0.2] });
const tt = m(o, "trunkTilt");
check("lean: detected", tt.status !== "ok", tt.display);
check("lean: toward patient's left", /patient's left/.test(tt.rec || ""), tt.rec);

// Chest — patient off to image right -> should be asked to move to THEIR right
o = run("chest", { nose: [0.75, 0.2], left_shoulder: [0.85, 0.4], right_shoulder: [0.65, 0.4], left_hip: [0.82, 0.8], right_hip: [0.68, 0.8] });
const ce = m(o, "centering");
check("off centre: fail + move to their right", ce.status === "fail" && /their right/.test(ce.rec), ce.rec);

// Chest — hips missing -> tilt/symmetry not measured, adds uncertainty only
o = run("chest", { nose: [0.5, 0.2], left_shoulder: [0.6, 0.4], right_shoulder: [0.4, 0.4] });
r = computeRisk(o, EXAMS.chest);
check("no hips: tilt & symmetry na", m(o, "trunkTilt").status === "na" && m(o, "symmetry").status === "na");
check("no hips: score = 0.25*(20+15) ≈ 9", r.score === 9, `score ${r.score}`);

// Chest — shoulder missing -> cannot assess, no score
o = run("chest", { nose: [0.5, 0.2], left_shoulder: [0.6, 0.4] });
r = computeRisk(o, EXAMS.chest);
check("missing shoulder: state MISSING, score null", o.state === "MISSING" && r.score === null, r.reason);

// No pose
const a = new PostureAnalyzer();
o = a.analyse(result(null, 0), EXAMS.chest);
check("no pose: state NO_POSE, score null", o.state === "NO_POSE" && computeRisk(o, EXAMS.chest).score === null);
check("no pose: recommendation asks to step in", /step into/.test(buildRecommendations(o, EXAMS.chest)[0].text));

// Movement: before 1 s -> na; jitter -> flagged
o = run("chest", goodChest, 3);
check("movement: needs data first", m(o, "movement").status === "na");
o = run("chest", goodChest, 40, 0.03);
check("movement: swaying patient flagged", m(o, "movement").status === "fail", m(o, "movement").display);

o = run("chest", goodChest, 40, 0.001);
check("movement: tiny jitter stays ok", m(o, "movement").status === "ok", m(o, "movement").display);

// Skull
const goodSkull = { nose: [0.5, 0.45], left_eye: [0.53, 0.4], right_eye: [0.47, 0.4], left_ear: [0.58, 0.42], right_ear: [0.42, 0.42] };
o = run("skull", goodSkull);
check("skull ideal: all ok, score 0", o.metrics.every((x) => x.status === "ok") && computeRisk(o, EXAMS.skull).score === 0,
  o.metrics.map((x) => x.id + ":" + x.status).join(" "));
o = run("skull", { ...goodSkull, nose: [0.54, 0.45] });
check("skull: nose toward image right = turned to patient's left", /patient's left/.test(m(o, "headYaw").rec || ""), m(o, "headYaw").display);
o = run("skull", { ...goodSkull, left_eye: [0.53, 0.43] });
check("skull: left eye lower = tilt toward left shoulder", /left shoulder/.test(m(o, "headRoll").rec || ""), m(o, "headRoll").display);

// Hand (patient's right hand raised, palm to camera)
const goodHand = { right_elbow: [0.5, 0.85], right_wrist: [0.5, 0.6], right_index: [0.47, 0.4], right_pinky: [0.55, 0.42] };
o = run("hand", goodHand);
check("hand: right side chosen", o.side === "right");
check("hand ideal: wrist & rotation ok", m(o, "wristDeviation").status === "ok" && m(o, "handRotation").status === "ok",
  `${m(o, "wristDeviation").display}, ${m(o, "handRotation").display}`);
o = run("hand", { ...goodHand, right_index: [0.64, 0.5], right_pinky: [0.66, 0.53] });
check("hand bent: wrist deviation flagged", m(o, "wristDeviation").status !== "ok", m(o, "wristDeviation").display);
o = run("hand", { ...goodHand, right_index: [0.505, 0.4], right_pinky: [0.515, 0.41] });
check("hand edge-on: rotation flagged", m(o, "handRotation").status === "fail", m(o, "handRotation").display);

// Score cap and band
const fake = { state: "OK", metrics: Object.keys(EXAMS.chest.weights).map((id) => ({ id, label: id, status: "fail" })) };
r = computeRisk(fake, EXAMS.chest);
check("all fail: score 100, band high", r.score === 100 && r.band.id === "high");

console.log(fails ? `\n${fails} FAILED` : "\nAll logic tests passed.");
process.exit(fails ? 1 : 0);
