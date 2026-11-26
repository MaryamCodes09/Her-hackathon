// R-SAFE — Landmark definitions and helpers.
// Converts raw MediaPipe output into named, easy-to-use landmark objects.

import { DETECTION } from "./config.js";

// The 33 MediaPipe Pose landmarks, in index order.
export const LANDMARK_NAMES = Object.freeze([
  "nose", "left_eye_inner", "left_eye", "left_eye_outer",
  "right_eye_inner", "right_eye", "right_eye_outer",
  "left_ear", "right_ear", "mouth_left", "mouth_right",
  "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
  "left_wrist", "right_wrist", "left_pinky", "right_pinky",
  "left_index", "right_index", "left_thumb", "right_thumb",
  "left_hip", "right_hip", "left_knee", "right_knee",
  "left_ankle", "right_ankle", "left_heel", "right_heel",
  "left_foot_index", "right_foot_index",
]);

/** Name -> index lookup, e.g. LANDMARK.left_shoulder === 11 */
export const LANDMARK = Object.freeze(
  Object.fromEntries(LANDMARK_NAMES.map((n, i) => [n, i]))
);

// Landmarks Phase 2 posture checks depend on (shoulder alignment, tilt, movement).
export const KEY_LANDMARKS = Object.freeze([
  "nose", "left_shoulder", "right_shoulder", "left_hip", "right_hip",
]);

// Skeleton connections (pairs of indices) for drawing.
export const POSE_CONNECTIONS = Object.freeze([
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [28, 30], [30, 32], [27, 31], [28, 32],
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10],
  [15, 17], [15, 19], [15, 21], [17, 19], [16, 18], [16, 20], [16, 22], [18, 20],
]);

const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/**
 * Normalise one detected pose.
 * x, y are 0..1 relative to the video frame (unmirrored); px/py are pixels.
 * visibility/presence are 0..1 (presence may equal visibility if the library omits it).
 */
export function normalizePose(rawLandmarks, rawWorld, frameWidth, frameHeight,
  threshold = DETECTION.VISIBILITY_THRESHOLD) {
  return LANDMARK_NAMES.map((name, i) => {
    const p = rawLandmarks[i] || {};
    const w = rawWorld && rawWorld[i] ? rawWorld[i] : null;
    const x = num(p.x, NaN), y = num(p.y, NaN);
    const visibility = num(p.visibility, 0);
    const presence = num(p.presence, visibility);
    const inFrame = x >= 0 && x <= 1 && y >= 0 && y <= 1;
    return {
      index: i,
      name,
      x, y, z: num(p.z),
      px: x * frameWidth,
      py: y * frameHeight,
      visibility,
      presence,
      inFrame,
      isVisible: inFrame && visibility >= threshold,
      world: w ? { x: num(w.x), y: num(w.y), z: num(w.z) } : null, // metres, hip-centred
    };
  });
}

/** Get a landmark from a normalised pose by name or index. */
export function getLandmark(pose, nameOrIndex) {
  if (!pose) return null;
  const i = typeof nameOrIndex === "number" ? nameOrIndex : LANDMARK[nameOrIndex];
  return i === undefined ? null : pose[i] || null;
}

/** Which of the requested landmarks are not reliably visible. */
export function findMissingLandmarks(pose, names = KEY_LANDMARKS) {
  if (!pose) return [...names];
  return names.filter((n) => {
    const lm = getLandmark(pose, n);
    return !lm || !lm.isVisible;
  });
}
