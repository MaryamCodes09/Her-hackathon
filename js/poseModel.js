// R-SAFE — Pose model loader.
// Loads MediaPipe Tasks Vision from the CDN and creates a PoseLandmarker in VIDEO mode.
// The library is imported dynamically so a CDN/network failure becomes a catchable ModelError.

import { MEDIAPIPE, DETECTION } from "./config.js";

export class ModelError extends Error {
  /** @param {"LIBRARY_LOAD_FAILED"|"WASM_LOAD_FAILED"|"MODEL_LOAD_FAILED"} code */
  constructor(code, message, cause) {
    super(message);
    this.name = "ModelError";
    this.code = code;
    this.cause = cause;
  }
}

let visionModulePromise = null;

async function loadVisionLibrary() {
  if (!visionModulePromise) {
    visionModulePromise = import(MEDIAPIPE.BUNDLE_URL).catch((err) => {
      visionModulePromise = null; // allow a retry later
      throw new ModelError("LIBRARY_LOAD_FAILED",
        "Could not download the MediaPipe library. Check the internet connection and reload.", err);
    });
  }
  return visionModulePromise;
}

async function createLandmarker(PoseLandmarker, fileset, delegate) {
  return PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MEDIAPIPE.MODEL_URL, delegate },
    runningMode: "VIDEO",
    numPoses: DETECTION.NUM_POSES,
    minPoseDetectionConfidence: DETECTION.MIN_POSE_DETECTION_CONFIDENCE,
    minPosePresenceConfidence: DETECTION.MIN_POSE_PRESENCE_CONFIDENCE,
    minTrackingConfidence: DETECTION.MIN_TRACKING_CONFIDENCE,
    outputSegmentationMasks: false,
  });
}

/**
 * Load the pose model. Tries GPU first, then falls back to CPU.
 * @returns {Promise<{landmarker: any, delegate: "GPU"|"CPU", PoseLandmarker: any}>}
 */
export async function loadPoseModel({ delegate = MEDIAPIPE.DEFAULT_DELEGATE } = {}) {
  const vision = await loadVisionLibrary();
  const { FilesetResolver, PoseLandmarker } = vision;
  if (!FilesetResolver || !PoseLandmarker) {
    throw new ModelError("LIBRARY_LOAD_FAILED", "The MediaPipe library loaded but is missing PoseLandmarker.");
  }

  let fileset;
  try {
    fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE.WASM_URL);
  } catch (err) {
    throw new ModelError("WASM_LOAD_FAILED", "Could not load the MediaPipe WebAssembly runtime.", err);
  }

  const order = delegate === "GPU" ? ["GPU", "CPU"] : ["CPU"];
  let lastErr;
  for (const d of order) {
    try {
      const landmarker = await createLandmarker(PoseLandmarker, fileset, d);
      return { landmarker, delegate: d, PoseLandmarker };
    } catch (err) {
      lastErr = err;
      console.warn(`[R-SAFE] PoseLandmarker failed with ${d} delegate`, err);
    }
  }
  throw new ModelError("MODEL_LOAD_FAILED",
    "Could not load the pose detection model. Check the internet connection and reload.", lastErr);
}
