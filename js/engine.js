// R-SAFE — Detection engine facade.
// One object that wires camera + model + detector together.
// Phase 2 (posture analysis + dashboard) should only need this file's API.

import { startCamera, stopCamera, CameraError } from "./camera.js";
import { loadPoseModel, ModelError } from "./poseModel.js";
import { PoseDetector } from "./detector.js";

export { CameraError, ModelError };

/**
 * @param {{video: HTMLVideoElement,
 *          onResult?: (r) => void,
 *          onError?: (e: Error) => void,
 *          onStatus?: (s: string, detail?: any) => void}} opts
 */
export function createDetectionEngine({ video, onResult, onError, onStatus }) {
  const status = onStatus || (() => {});
  const fail = onError || ((e) => console.error(e));
  let model = null;   // { landmarker, delegate }
  let stream = null;
  let detector = null;
  let modelPromise = null;

  function loadModel() {
    if (model) return Promise.resolve(model);
    if (!modelPromise) {
      status("MODEL_LOADING");
      modelPromise = loadPoseModel()
        .then((m) => { model = m; status("MODEL_READY", { delegate: m.delegate }); return m; })
        .catch((e) => { modelPromise = null; throw e; });
    }
    return modelPromise;
  }

  async function start() {
    if (detector && detector.running) return;
    try {
      status("CAMERA_STARTING");
      // Load model and camera in parallel to save time.
      // allSettled (not all) so we always learn about an opened camera and can release it on failure.
      const [modelRes, camRes] = await Promise.allSettled([
        loadModel(),
        stream ? Promise.resolve({ stream, width: video.videoWidth, height: video.videoHeight })
               : startCamera(video),
      ]);
      if (camRes.status === "fulfilled") stream = camRes.value.stream;
      if (camRes.status === "rejected") throw camRes.reason;   // camera errors take priority
      if (modelRes.status === "rejected") throw modelRes.reason;
      const m = modelRes.value;
      const cam = camRes.value;
      status("CAMERA_READY", { width: cam.width, height: cam.height });

      detector = new PoseDetector({
        video,
        landmarker: m.landmarker,
        onResult: (r) => onResult && onResult(r),
        onError: (e) => { status("ERROR"); fail(e); },
      });
      detector.start();
      status("RUNNING", { delegate: m.delegate });
    } catch (err) {
      // If the model failed but the camera opened (or vice versa), release the camera.
      if (stream && !(detector && detector.running)) { stopCamera(stream, video); stream = null; }
      status("ERROR");
      fail(err);
    }
  }

  function stop() {
    if (detector) detector.stop();
    stopCamera(stream, video);
    stream = null;
    status("STOPPED");
  }

  function dispose() {
    stop();
    if (model && model.landmarker && typeof model.landmarker.close === "function") model.landmarker.close();
    model = null;
    modelPromise = null;
  }

  return {
    start,
    stop,
    dispose,
    preloadModel: loadModel,
    get isRunning() { return !!(detector && detector.running); },
    get lastResult() { return detector ? detector.lastResult : null; },
    get delegate() { return model ? model.delegate : null; },
  };
}
