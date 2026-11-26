// R-SAFE — central configuration for the detection engine.
// All external URLs live here so they can be changed in one place.

// Pinned MediaPipe Tasks Vision version (pinning avoids surprise breaking changes).
const MEDIAPIPE_VERSION = "0.10.14";
const MEDIAPIPE_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;

export const MEDIAPIPE = Object.freeze({
  VERSION: MEDIAPIPE_VERSION,
  // ES module bundle of the Tasks Vision library.
  BUNDLE_URL: `${MEDIAPIPE_BASE}/vision_bundle.mjs`,
  // Folder containing the WebAssembly runtime files.
  WASM_URL: `${MEDIAPIPE_BASE}/wasm`,
  // Official Google-hosted pose model. "lite" is fastest; swap to "full" for accuracy:
  // https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
  MODEL_URL:
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
  // Try GPU first; poseModel.js falls back to CPU automatically if GPU fails.
  DEFAULT_DELEGATE: "GPU",
});

export const DETECTION = Object.freeze({
  NUM_POSES: 1, // one patient at a time
  MIN_POSE_DETECTION_CONFIDENCE: 0.5,
  MIN_POSE_PRESENCE_CONFIDENCE: 0.5,
  MIN_TRACKING_CONFIDENCE: 0.5,
  // A landmark counts as "visible" when its visibility score >= this and it is inside the frame.
  VISIBILITY_THRESHOLD: 0.5,
  // Stop the detection loop after this many consecutive inference errors.
  MAX_CONSECUTIVE_ERRORS: 10,
});

export const CAMERA = Object.freeze({
  IDEAL_WIDTH: 1280,
  IDEAL_HEIGHT: 720,
  FACING_MODE: "user",
  METADATA_TIMEOUT_MS: 10000,
});
