// R-SAFE — Real-time detection loop.
// Runs PoseLandmarker on each new video frame and emits a structured result.

import { DETECTION } from "./config.js";
import { normalizePose, findMissingLandmarks, KEY_LANDMARKS } from "./landmarks.js";

/**
 * @typedef {Object} DetectionResult
 * @property {number} timestamp       ms (performance.now)
 * @property {number} fps             smoothed processing rate
 * @property {number} inferenceMs     time spent in the model for this frame
 * @property {number} frameWidth
 * @property {number} frameHeight
 * @property {boolean} poseDetected   false when nobody is in view
 * @property {Array|null} landmarks   33 normalised landmarks (see landmarks.js) or null
 * @property {number} visibleCount    how many of the 33 are visible
 * @property {string[]} missingKeyLandmarks  key landmarks not visible
 * @property {"OK"|"PARTIAL"|"NO_POSE"} status
 */

export class PoseDetector {
  /**
   * @param {{video: HTMLVideoElement, landmarker: any,
   *          onResult?: (r: DetectionResult) => void, onError?: (e: Error) => void}} opts
   */
  constructor({ video, landmarker, onResult, onError }) {
    if (!video || !landmarker) throw new Error("PoseDetector needs a video element and a landmarker.");
    this.video = video;
    this.landmarker = landmarker;
    this.onResult = onResult || (() => {});
    this.onError = onError || ((e) => console.error(e));
    this.running = false;
    this.lastResult = null;
    this._handle = null;
    this._lastVideoTime = -1;
    this._lastTimestamp = 0;
    this._errorCount = 0;
    this._fps = 0;
    this._lastFrameAt = 0;
    this._useRVFC = typeof video.requestVideoFrameCallback === "function";
    this._tick = this._tick.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._errorCount = 0;
    this._lastVideoTime = -1;
    this._schedule();
  }

  stop() {
    this.running = false;
    if (this._handle !== null) {
      if (this._useRVFC && this.video.cancelVideoFrameCallback) this.video.cancelVideoFrameCallback(this._handle);
      else cancelAnimationFrame(this._handle);
      this._handle = null;
    }
  }

  _schedule() {
    if (!this.running) return;
    this._handle = this._useRVFC
      ? this.video.requestVideoFrameCallback(this._tick)
      : requestAnimationFrame(this._tick);
  }

  _tick() {
    this._handle = null;
    if (!this.running) return;
    try {
      this._processFrame();
      this._errorCount = 0;
    } catch (err) {
      this._errorCount++;
      if (this._errorCount >= DETECTION.MAX_CONSECUTIVE_ERRORS) {
        this.stop();
        this.onError(new Error(`Detection stopped after repeated errors: ${err && err.message ? err.message : err}`));
        return;
      }
      console.warn("[R-SAFE] Frame skipped:", err);
    }
    this._schedule();
  }

  _processFrame() {
    const v = this.video;
    if (v.readyState < 2 || v.videoWidth === 0) return; // no frame yet
    if (v.currentTime === this._lastVideoTime) return;   // same frame as before
    this._lastVideoTime = v.currentTime;

    // MediaPipe requires strictly increasing timestamps in VIDEO mode.
    let ts = performance.now();
    if (ts <= this._lastTimestamp) ts = this._lastTimestamp + 1;
    this._lastTimestamp = ts;

    const t0 = performance.now();
    const raw = this.landmarker.detectForVideo(v, ts);
    const inferenceMs = performance.now() - t0;

    const w = v.videoWidth, h = v.videoHeight;
    const rawPose = raw && raw.landmarks && raw.landmarks[0];
    const rawWorld = raw && raw.worldLandmarks && raw.worldLandmarks[0];
    if (raw && typeof raw.close === "function") raw.close(); // free any native memory

    if (this._lastFrameAt) {
      const inst = 1000 / Math.max(1, ts - this._lastFrameAt);
      this._fps = this._fps ? this._fps * 0.9 + inst * 0.1 : inst;
    }
    this._lastFrameAt = ts;

    let result;
    if (!rawPose || rawPose.length === 0) {
      result = {
        timestamp: ts, fps: this._fps, inferenceMs, frameWidth: w, frameHeight: h,
        poseDetected: false, landmarks: null, visibleCount: 0,
        missingKeyLandmarks: [...KEY_LANDMARKS], status: "NO_POSE",
      };
    } else {
      const landmarks = normalizePose(rawPose, rawWorld, w, h);
      const missing = findMissingLandmarks(landmarks, KEY_LANDMARKS);
      result = {
        timestamp: ts, fps: this._fps, inferenceMs, frameWidth: w, frameHeight: h,
        poseDetected: true, landmarks,
        visibleCount: landmarks.filter((l) => l.isVisible).length,
        missingKeyLandmarks: missing,
        status: missing.length === 0 ? "OK" : "PARTIAL",
      };
    }

    this.lastResult = result;
    this.onResult(result);
  }
}
