// R-SAFE Phase 2 — Examination profiles.
// All thresholds and weights are DEMONSTRATION values chosen for a prototype.
// They are NOT clinically derived or validated. Tune them here, in one place.

export const EXAMS = Object.freeze({
  chest: {
    id: "chest",
    label: "Chest",
    title: "Chest PA",
    assumption: "Patient stands facing the camera with shoulders and, ideally, hips in view.",
    // Landmarks that must be visible before any score is calculated.
    required: ["left_shoulder", "right_shoulder"],
    // Shown in the visibility panel; improve the analysis when visible.
    tracked: ["nose", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow", "left_hip", "right_hip"],
    // Weight of each check in the 0–100 demo score (sums to 100).
    weights: { shoulderLevel: 25, trunkTilt: 20, symmetry: 15, centering: 15, movement: 25 },
    // [warn, fail] limits for each check.
    thresholds: {
      shoulderLevel: [3, 6],   // degrees from horizontal
      trunkTilt: [4, 8],       // degrees from vertical
      symmetry: [6, 12],       // % difference between left and right torso length
      centering: [8, 15],      // % of frame width from centre
      movement: [3, 6],        // RMS spread over 1 s, % of shoulder width
    },
    tips: [
      "Ask the patient to stand upright, facing the camera, weight on both feet.",
      "Make sure both shoulders and both hips are in the camera view.",
      "Ask the patient to roll the shoulders forward and keep still.",
    ],
  },

  hand: {
    id: "hand",
    label: "Hand",
    title: "Hand PA",
    assumption: "One hand held up, palm facing the camera, with wrist and forearm in view.",
    required: ["wrist", "index", "pinky"], // resolved to the better-visible side at runtime
    tracked: ["elbow", "wrist", "thumb", "index", "pinky"],
    weights: { wristDeviation: 25, handRotation: 20, centering: 20, movement: 35 },
    thresholds: {
      wristDeviation: [12, 25], // degrees between forearm and hand direction
      handRotation: [0.45, 0.3], // index–pinky span ÷ wrist–knuckle length (LOWER is worse)
      centering: [12, 22],       // % of frame from centre
      movement: [5, 10],         // RMS spread over 1 s, % of wrist–knuckle length
    },
    tips: [
      "Ask the patient to hold the palm flat, facing the camera, fingers slightly apart.",
      "Keep the forearm and hand in one straight line.",
      "Rest the elbow if possible so the hand stays still.",
    ],
  },

  skull: {
    id: "skull",
    label: "Skull",
    title: "Skull PA",
    assumption: "Patient faces the camera with the whole head in view.",
    required: ["nose", "left_eye", "right_eye"],
    tracked: ["nose", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder", "right_shoulder"],
    weights: { headRoll: 25, headYaw: 25, centering: 20, movement: 30 },
    thresholds: {
      headRoll: [3, 6],     // degrees the eye line is off horizontal
      headYaw: [8, 15],     // nose offset from ear midline, % of ear-to-ear width
      centering: [10, 18],  // % of frame from centre
      movement: [6, 12],    // RMS spread over 1 s, % of eye-to-eye distance
    },
    tips: [
      "Ask the patient to look straight ahead with the chin level.",
      "Make sure both ears are visible so head rotation can be checked.",
      "Ask the patient to hold the head still.",
    ],
  },
});

export const DEFAULT_EXAM = "chest";

// Score bands for the demonstration risk score.
export const RISK_BANDS = Object.freeze([
  { max: 24, id: "low", label: "Low", advice: "No issues found by the demo checks. The technologist confirms positioning." },
  { max: 59, id: "moderate", label: "Moderate", advice: "Review the flagged items before exposure." },
  { max: 100, id: "high", label: "High", advice: "Reposition the patient before exposure." },
]);

// How much of a check's weight is added for each result.
export const STATUS_FACTOR = Object.freeze({ ok: 0, warn: 0.5, fail: 1, na: 0.25 });

export const prettyName = (n) => n.replace(/_/g, " ");
