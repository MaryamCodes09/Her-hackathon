// R-SAFE Phase 2 — Posture analysis (demonstration level).
// Every number here is simple 2D geometry on MediaPipe landmarks from ONE webcam.
// It ignores camera angle, lens distortion and depth, so results are approximate and
// must not be treated as clinical measurements.
//
// Left/right always means the PATIENT'S left/right (MediaPipe convention), assuming
// the patient faces the camera.

import { getLandmark } from "./landmarks.js";
import { prettyName } from "./exams.js";

const DEG = 180 / Math.PI;
const mid = (a, b) => ({ px: (a.px + b.px) / 2, py: (a.py + b.py) / 2, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.px - b.px, a.py - b.py);
const visible = (pose, name) => {
  const l = getLandmark(pose, name);
  return l && l.isVisible ? l : null;
};
/** Grade where a higher value is worse. */
const gradeHigh = (v, [warn, fail]) => (v >= fail ? "fail" : v >= warn ? "warn" : "ok");
/** Grade where a lower value is worse. */
const gradeLow = (v, [warn, fail]) => (v <= fail ? "fail" : v <= warn ? "warn" : "ok");

function metric(id, label, fields) {
  return { id, label, value: null, display: "—", status: "na", detail: "", rec: null, ...fields };
}
const unavailable = (id, label, why) => metric(id, label, { status: "na", detail: why });

// ---------------------------------------------------------------- movement

/** Measures how much a fixed set of points moved during the last `windowMs`. */
export class MovementTracker {
  constructor(windowMs = 1000) {
    this.windowMs = windowMs;
    this.samples = [];
  }
  reset() { this.samples = []; }
  push(ts, points, scale) {
    this.samples.push({ ts, pts: points.map((p) => [p.px, p.py]), scale });
    while (this.samples.length && ts - this.samples[0].ts > this.windowMs) this.samples.shift();
  }
  /** RMS spread of the points around their mean position, as % of `scale`. Null until enough data. */
  measure() {
    const s = this.samples;
    if (s.length < 5) return null;
    if (s[s.length - 1].ts - s[0].ts < this.windowMs * 0.5) return null;
    const n = s[0].pts.length;
    let sum = 0, count = 0;
    for (let k = 0; k < n; k++) {
      let mx = 0, my = 0;
      for (const f of s) { mx += f.pts[k][0]; my += f.pts[k][1]; }
      mx /= s.length; my /= s.length;
      for (const f of s) {
        const dx = f.pts[k][0] - mx, dy = f.pts[k][1] - my;
        sum += dx * dx + dy * dy; count++;
      }
    }
    const scale = s.reduce((a, f) => a + f.scale, 0) / s.length;
    return scale > 0 ? (Math.sqrt(sum / count) / scale) * 100 : null;
  }
}

// ---------------------------------------------------------------- shared checks

function centeringMetric(ref, limits, { vertical }) {
  const dx = (ref.x - 0.5) * 100;
  const dy = (ref.y - 0.5) * 100;
  const off = vertical ? Math.max(Math.abs(dx), Math.abs(dy)) : Math.abs(dx);
  const status = gradeHigh(off, limits);
  let rec = null;
  if (status !== "ok") {
    // In the unmirrored camera image, image-right is the patient's LEFT side.
    if (!vertical || Math.abs(dx) >= Math.abs(dy)) {
      const toward = dx > 0 ? "right" : "left";
      rec = `Off centre. Ask the patient to move slightly to their ${toward}, or adjust the camera.`;
    } else {
      rec = dy > 0 ? "Too low in the view. Raise the patient's position or lower the camera."
                   : "Too high in the view. Lower the patient's position or raise the camera.";
    }
  }
  return metric("centering", "Centring", {
    value: off, display: `${off.toFixed(0)}% off centre`, status, rec,
    detail: vertical ? "Distance of the reference point from the frame centre." : "Horizontal distance of the shoulder midpoint from the frame centre.",
  });
}

function movementMetric(tracker, limits, scaleLabel, stillSeconds) {
  const v = tracker.measure();
  if (v === null) return unavailable("movement", "Movement", "Collecting about one second of frames…");
  const status = gradeHigh(v, limits);
  return metric("movement", "Movement", {
    value: v,
    display: `${v.toFixed(1)}%`,
    status,
    detail: `Spread of key points over the last second, as % of ${scaleLabel}.` +
      (status === "ok" && stillSeconds > 0 ? ` Still for ${stillSeconds.toFixed(1)} s.` : ""),
    rec: status === "ok" ? null : "Patient is moving. Ask them to hold still and breathe normally until the exposure.",
  });
}

// ---------------------------------------------------------------- exam analysers

function analyseChest(pose, exam) {
  const T = exam.thresholds;
  const LS = visible(pose, "left_shoulder"), RS = visible(pose, "right_shoulder");
  const LH = visible(pose, "left_hip"), RH = visible(pose, "right_hip");
  const metrics = [];
  const guides = {};

  // Shoulder level
  const sAngle = Math.atan2(Math.abs(LS.py - RS.py), Math.abs(LS.px - RS.px)) * DEG;
  const higher = LS.py < RS.py ? "left" : "right"; // smaller y = higher on screen
  const sStatus = gradeHigh(sAngle, T.shoulderLevel);
  metrics.push(metric("shoulderLevel", "Shoulder alignment", {
    value: sAngle, display: `${sAngle.toFixed(1)}°`, status: sStatus,
    detail: sAngle < 0.5 ? "Shoulders level." : `Patient's ${higher} shoulder is higher.`,
    rec: sStatus === "ok" ? null :
      `Patient's ${higher} shoulder is about ${sAngle.toFixed(0)}° higher. Ask them to relax and lower it, standing evenly on both feet.`,
  }));
  guides.shoulderLine = { a: LS, b: RS, status: sStatus };

  const sm = mid(LS, RS);
  if (LH && RH) {
    const hm = mid(LH, RH);
    // Trunk tilt: shoulder midpoint vs hip midpoint, measured from vertical.
    const signed = Math.atan2(sm.px - hm.px, hm.py - sm.py) * DEG;
    const tilt = Math.abs(signed);
    const toward = signed > 0 ? "left" : "right"; // image-right = patient's left
    const tStatus = gradeHigh(tilt, T.trunkTilt);
    metrics.push(metric("trunkTilt", "Body tilt", {
      value: tilt, display: `${tilt.toFixed(1)}°`, status: tStatus,
      detail: tilt < 0.5 ? "Trunk upright." : `Upper body leans toward the patient's ${toward}.`,
      rec: tStatus === "ok" ? null : `Upper body leans about ${tilt.toFixed(0)}° toward the patient's ${toward}. Ask them to stand straight with weight centred.`,
    }));
    guides.trunkLine = { a: hm, b: sm, status: tStatus };

    // Symmetry: compare left and right shoulder-to-hip lengths.
    const lenL = dist(LS, LH), lenR = dist(RS, RH);
    const diff = (Math.abs(lenL - lenR) / ((lenL + lenR) / 2)) * 100;
    const yStatus = gradeHigh(diff, T.symmetry);
    metrics.push(metric("symmetry", "Symmetry", {
      value: diff, display: `${diff.toFixed(1)}% difference`, status: yStatus,
      detail: "Left vs right shoulder-to-hip length.",
      rec: yStatus === "ok" ? null : "Left and right sides look uneven, which may mean trunk rotation or a side lean. Check both shoulders are rolled forward and the chest faces the detector squarely.",
    }));
    guides.torso = { LS, RS, LH, RH };
  } else {
    const why = "Hips not visible. Step back or lower the camera to include them.";
    metrics.push(unavailable("trunkTilt", "Body tilt", why));
    metrics.push(unavailable("symmetry", "Symmetry", why));
  }

  metrics.push(centeringMetric(sm, T.centering, { vertical: false }));
  guides.reference = sm;

  return {
    metrics, guides,
    movementPoints: [LS, RS],
    movementScale: dist(LS, RS),
    movementScaleLabel: "shoulder width",
  };
}

function analyseSkull(pose, exam) {
  const T = exam.thresholds;
  const N = visible(pose, "nose"), LE = visible(pose, "left_eye"), RE = visible(pose, "right_eye");
  const LEar = visible(pose, "left_ear"), REar = visible(pose, "right_ear");
  const metrics = [];
  const guides = {};

  // Head roll: angle of the eye line.
  const roll = Math.atan2(Math.abs(LE.py - RE.py), Math.abs(LE.px - RE.px)) * DEG;
  const lowerSide = LE.py > RE.py ? "left" : "right";
  const rStatus = gradeHigh(roll, T.headRoll);
  metrics.push(metric("headRoll", "Head tilt", {
    value: roll, display: `${roll.toFixed(1)}°`, status: rStatus,
    detail: roll < 0.5 ? "Eyes level." : `Head tilts toward the patient's ${lowerSide} shoulder.`,
    rec: rStatus === "ok" ? null : `Head tilts about ${roll.toFixed(0)}° toward the patient's ${lowerSide} shoulder. Level the head so both eyes are horizontal.`,
  }));
  guides.eyeLine = { a: LE, b: RE, status: rStatus };

  // Head rotation: nose offset from the ear midpoint.
  if (LEar && REar) {
    const em = mid(LEar, REar);
    const w = dist(LEar, REar);
    const signed = ((N.px - em.px) / w) * 100;
    const yaw = Math.abs(signed);
    const toward = signed > 0 ? "left" : "right";
    const yStatus = gradeHigh(yaw, T.headYaw);
    metrics.push(metric("headYaw", "Head rotation", {
      value: yaw, display: `${yaw.toFixed(0)}% offset`, status: yStatus,
      detail: "Nose position relative to the midpoint between the ears.",
      rec: yStatus === "ok" ? null : `Head appears turned toward the patient's ${toward}. Ask them to face straight ahead.`,
    }));
    guides.midline = { top: em, nose: N, status: yStatus };
  } else {
    metrics.push(unavailable("headYaw", "Head rotation", "Both ears must be visible to check rotation."));
  }

  const ref = mid(mid(LE, RE), N);
  metrics.push(centeringMetric(ref, T.centering, { vertical: true }));
  guides.reference = ref;

  return {
    metrics, guides,
    movementPoints: [N, LE, RE],
    movementScale: dist(LE, RE),
    movementScaleLabel: "eye-to-eye distance",
  };
}

/** Pick the hand whose wrist/index/pinky are most visible. */
export function resolveHandSide(pose) {
  const score = (side) => ["wrist", "index", "pinky"]
    .reduce((a, n) => a + (getLandmark(pose, `${side}_${n}`)?.visibility || 0), 0);
  return score("left") >= score("right") ? "left" : "right";
}

function analyseHand(pose, exam, side) {
  const T = exam.thresholds;
  const W = visible(pose, `${side}_wrist`), I = visible(pose, `${side}_index`), P = visible(pose, `${side}_pinky`);
  const E = visible(pose, `${side}_elbow`);
  const metrics = [];
  const guides = { side };
  const knuckles = mid(I, P);
  const handLen = dist(W, knuckles);

  if (E) {
    // Angle between forearm (elbow to wrist) and hand (wrist to knuckles).
    const fx = W.px - E.px, fy = W.py - E.py, hx = knuckles.px - W.px, hy = knuckles.py - W.py;
    const cos = (fx * hx + fy * hy) / (Math.hypot(fx, fy) * Math.hypot(hx, hy) || 1);
    const dev = Math.acos(Math.max(-1, Math.min(1, cos))) * DEG;
    const dStatus = gradeHigh(dev, T.wristDeviation);
    metrics.push(metric("wristDeviation", "Wrist alignment", {
      value: dev, display: `${dev.toFixed(0)}°`, status: dStatus,
      detail: "Angle between forearm and hand direction.",
      rec: dStatus === "ok" ? null : `Wrist is bent about ${dev.toFixed(0)}°. Keep the forearm and hand in a straight line.`,
    }));
    guides.forearm = { a: E, b: W, status: dStatus };
  } else {
    metrics.push(unavailable("wristDeviation", "Wrist alignment", "Elbow not visible. Include the forearm in the view."));
  }

  // Rotation indicator: narrow index–pinky span relative to hand length suggests a turned hand.
  const ratio = handLen > 0 ? dist(I, P) / handLen : 0;
  const rStatus = gradeLow(ratio, T.handRotation);
  metrics.push(metric("handRotation", "Hand rotation (approx.)", {
    value: ratio, display: `span ratio ${ratio.toFixed(2)}`, status: rStatus,
    detail: "Index–little finger span ÷ wrist–knuckle length. The pose model gives only 3 hand points, so this is rough.",
    rec: rStatus === "ok" ? null : "Hand may be rotated. Turn the palm to face the camera flat, fingers slightly apart.",
  }));
  guides.hand = { W, I, P, knuckles, status: rStatus };

  const ref = mid(W, knuckles);
  metrics.push(centeringMetric(ref, T.centering, { vertical: true }));
  guides.reference = ref;

  return {
    metrics, guides,
    movementPoints: [W, I, P],
    movementScale: handLen,
    movementScaleLabel: "wrist-to-knuckle length",
  };
}

// ---------------------------------------------------------------- analyser

/**
 * Stateful analyser. Call analyse() once per detection result.
 * Returns { state, missingRequired, metrics, guides, side? }
 *   state: "NO_POSE" | "MISSING" | "OK"
 */
export class PostureAnalyzer {
  constructor() {
    this.movement = new MovementTracker(1000);
    this.examId = null;
    this.side = null;
    this.stillSince = null;
    this.prevPose = null;
  }

  reset() {
    this.movement.reset();
    this.stillSince = null;
    this.side = null;
    this.prevPose = null;
  }

  /**
   * Light exponential smoothing of landmark positions (not of the computed numbers),
   * so every metric, its status and its advice come from the same smoothed geometry.
   * Visibility flags are kept from the current frame.
   */
  _smoothPose(pose) {
    const a = 0.5; // weight of the newest frame
    const prev = this.prevPose;
    const out = pose.map((l, i) => {
      const p = prev && prev[i];
      if (!p || !l.isVisible || !p.isVisible) return { ...l };
      return { ...l, x: p.x + (l.x - p.x) * a, y: p.y + (l.y - p.y) * a, px: p.px + (l.px - p.px) * a, py: p.py + (l.py - p.py) * a };
    });
    this.prevPose = out;
    return out;
  }

  requiredNames(exam, pose) {
    if (exam.id !== "hand") return exam.required;
    const side = pose ? resolveHandSide(pose) : "left";
    return exam.required.map((n) => `${side}_${n}`);
  }

  analyse(result, exam) {
    if (exam.id !== this.examId) { this.reset(); this.examId = exam.id; }

    if (!result.poseDetected) {
      this.reset();
      return { state: "NO_POSE", missingRequired: [], metrics: [], guides: {} };
    }
    const rawPose = result.landmarks;

    let side = null;
    if (exam.id === "hand") {
      side = resolveHandSide(rawPose);
      if (side !== this.side) { this.movement.reset(); this.prevPose = null; this.side = side; }
    }
    const pose = this._smoothPose(rawPose);

    const required = this.requiredNames(exam, pose);
    const missing = required.filter((n) => !visible(pose, n));
    if (missing.length) {
      this.movement.reset();
      this.stillSince = null;
      return { state: "MISSING", missingRequired: missing.map(prettyName), metrics: [], guides: {}, side };
    }

    const out = exam.id === "chest" ? analyseChest(pose, exam)
      : exam.id === "skull" ? analyseSkull(pose, exam)
      : analyseHand(pose, exam, side);

    // Movement uses the RAW (unsmoothed) positions so smoothing never hides real motion.
    this.movement.push(result.timestamp, out.movementPoints.map((p) => rawPose[p.index]), out.movementScale);
    const mvPreview = this.movement.measure();
    const stillNow = mvPreview !== null && mvPreview < exam.thresholds.movement[0];
    if (stillNow) { if (this.stillSince === null) this.stillSince = result.timestamp; }
    else this.stillSince = null;
    const stillSeconds = this.stillSince === null ? 0 : (result.timestamp - this.stillSince) / 1000;

    const metrics = [
      ...out.metrics,
      movementMetric(this.movement, exam.thresholds.movement, out.movementScaleLabel, stillSeconds),
    ];
    return { state: "OK", missingRequired: [], metrics, guides: out.guides, side, stillSeconds };
  }
}
