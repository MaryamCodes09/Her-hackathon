// R-SAFE — Camera module.
// Opens the webcam with getUserMedia and attaches it to a <video> element.
// The stream stays in the browser: nothing is recorded, uploaded or stored.

import { CAMERA } from "./config.js";

export class CameraError extends Error {
  /**
   * @param {"UNSUPPORTED"|"INSECURE_CONTEXT"|"PERMISSION_DENIED"|"NO_CAMERA"|"CAMERA_IN_USE"|"TIMEOUT"|"UNKNOWN"} code
   */
  constructor(code, message, cause) {
    super(message);
    this.name = "CameraError";
    this.code = code;
    this.cause = cause;
  }
}

function mapGetUserMediaError(err) {
  switch (err && err.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return new CameraError("PERMISSION_DENIED",
        "Camera permission was denied. Allow camera access in the browser's site settings and try again.", err);
    case "NotFoundError":
    case "DevicesNotFoundError":
      return new CameraError("NO_CAMERA", "No camera was found on this device.", err);
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return new CameraError("CAMERA_IN_USE",
        "The camera could not be started. It may be in use by another app or browser tab.", err);
    default:
      return new CameraError("UNKNOWN", `Could not start the camera: ${err && err.message ? err.message : err}`, err);
  }
}

function waitForVideoReady(video, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
    const timer = setTimeout(() => {
      cleanup();
      reject(new CameraError("TIMEOUT", "The camera started but no video frames arrived."));
    }, timeoutMs);
    const onReady = () => {
      if (video.videoWidth > 0) { cleanup(); resolve(); }
    };
    function cleanup() {
      clearTimeout(timer);
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("loadedmetadata", onReady);
    }
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("loadedmetadata", onReady);
  });
}

/**
 * Start the webcam and play it in `video`.
 * @param {HTMLVideoElement} video
 * @returns {Promise<{stream: MediaStream, width: number, height: number}>}
 */
export async function startCamera(video) {
  if (!(video instanceof HTMLVideoElement)) {
    throw new CameraError("UNKNOWN", "startCamera() needs a <video> element.");
  }
  if (!window.isSecureContext) {
    throw new CameraError("INSECURE_CONTEXT",
      "Camera access needs a secure page. Open it via http://localhost or an https:// address.");
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new CameraError("UNSUPPORTED", "This browser does not support camera access.");
  }

  const preferred = {
    audio: false,
    video: {
      width: { ideal: CAMERA.IDEAL_WIDTH },
      height: { ideal: CAMERA.IDEAL_HEIGHT },
      facingMode: CAMERA.FACING_MODE,
    },
  };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(preferred);
  } catch (err) {
    // If our preferred settings can't be met, retry with any camera at all.
    if (err && (err.name === "OverconstrainedError" || err.name === "ConstraintNotSatisfiedError")) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } catch (err2) {
        throw mapGetUserMediaError(err2);
      }
    } else {
      throw mapGetUserMediaError(err);
    }
  }

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true; // required for iOS Safari inline playback
  video.setAttribute("playsinline", "");

  try {
    await waitForVideoReady(video, CAMERA.METADATA_TIMEOUT_MS);
    await video.play();
  } catch (err) {
    stopCamera(stream, video);
    if (err instanceof CameraError) throw err;
    throw new CameraError("UNKNOWN", `Video playback failed: ${err && err.message ? err.message : err}`, err);
  }

  return { stream, width: video.videoWidth, height: video.videoHeight };
}

/** Stop all camera tracks and detach the stream from the video element. */
export function stopCamera(stream, video) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (video) {
    video.pause();
    video.srcObject = null;
  }
}
