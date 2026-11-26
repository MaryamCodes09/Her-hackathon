// R-SAFE Phase 3 — Examination session recorder.
// Collects what the existing detection engine and analysis logic actually produced during one
// examination, so a report can be built from real data. It stores only numbers and short text:
// NO video, NO images, NO patient identity. Nothing here measures anything itself.

import { getLandmark } from "./landmarks.js";
import { resolveHandSide } from "./analysis.js";
import { computeRisk, buildRecommendations } from "./risk.js";

/** A report needs at least this much fully assessed data (all required landmarks visible). */
export const MIN_ASSESSED_SECONDS = 5;
export const MIN_ASSESSED_FRAMES = 60;

// A gap between two frames longer than this (tab hidden, stall) is not counted as examination time.
const MAX_GAP_MS = 500;

const STATUSES = ["ok", "warn", "fail", "na"];

/** Landmark names the exam shows for the chosen hand side (patient's left/right). */
export function trackedNames(exam, side) {
  return exam.id === "hand" ? exam.tracked.map((n) => `${side || "left"}_${n}`) : exam.tracked;
}

/** Landmark names that must be visible before the exam can be assessed. */
export function requiredNamesFor(exam, side) {
  return exam.id === "hand" ? exam.required.map((n) => `${side || "left"}_${n}`) : exam.required;
}

export class SessionRecorder {
  constructor() {
    this.reset(null);
  }

  /** Start a fresh session for `examId`. */
  reset(examId) {
    this.examId = examId;
    this.startedAt = null;
    this.frames = 0;
    this.poseFrames = 0;
    this.noPoseFrames = 0;
    this.missingFrames = 0;
    this.assessedFrames = 0;
    this.totalMs = 0;
    this.assessedMs = 0;
    this.prevTs = null;
    this.metrics = new Map();   // check id -> running statistics
    this.landmarks = new Map(); // landmark name -> visibility statistics
    this.missing = new Map();   // required landmark (pretty name) -> frames it was missing
    this.sideFrames = { left: 0, right: 0 };
    this.risk = { n: 0, sum: 0, min: null, peak: null };
    this.maxStillSeconds = 0;
    this.snapshot = null;       // last fully assessed frame
  }

  /**
   * Record one detection result with the analysis that was computed from it.
   * Call once per frame, with the same `analysis` object the dashboard uses.
   */
  record(result, analysis, exam) {
    if (exam.id !== this.examId) this.reset(exam.id);
    const ts = result.timestamp;
    if (this.startedAt === null) this.startedAt = new Date();

    let dt = 0;
    if (this.prevTs !== null && ts > this.prevTs) dt = Math.min(ts - this.prevTs, MAX_GAP_MS);
    this.prevTs = ts;
    this.frames++;
    this.totalMs += dt;

    if (!result.poseDetected) { this.noPoseFrames++; return; }
    this.poseFrames++;

    // Landmark visibility for the landmarks this exam uses.
    const side = exam.id === "hand" ? analysis.side || resolveHandSide(result.landmarks) : null;
    if (side) this.sideFrames[side]++;
    const required = new Set(requiredNamesFor(exam, side));
    for (const name of trackedNames(exam, side)) {
      const lm = getLandmark(result.landmarks, name);
      if (!lm) continue;
      let s = this.landmarks.get(name);
      if (!s) { s = { frames: 0, visibleFrames: 0, visSum: 0, required: false }; this.landmarks.set(name, s); }
      s.frames++;
      s.visSum += lm.visibility;
      if (lm.isVisible) s.visibleFrames++;
      s.required = required.has(name);
    }

    if (analysis.state === "MISSING") {
      this.missingFrames++;
      for (const n of analysis.missingRequired) this.missing.set(n, (this.missing.get(n) || 0) + 1);
      return;
    }
    if (analysis.state !== "OK") return;

    // Fully assessed frame.
    this.assessedFrames++;
    this.assessedMs += dt;
    if (typeof analysis.stillSeconds === "number") this.maxStillSeconds = Math.max(this.maxStillSeconds, analysis.stillSeconds);

    for (const m of analysis.metrics) {
      let s = this.metrics.get(m.id);
      if (!s) {
        const th = exam.thresholds[m.id];
        s = {
          id: m.id, label: m.label,
          lowerIsWorse: Array.isArray(th) && th[0] > th[1], // e.g. hand rotation: a LOWER ratio is worse
          n: 0, sum: 0, min: null, max: null, template: null,
          statusFrames: { ok: 0, warn: 0, fail: 0, na: 0 },
          flaggedRec: null, flaggedStatus: null,
        };
        this.metrics.set(m.id, s);
      }
      s.statusFrames[STATUSES.includes(m.status) ? m.status : "na"]++;
      if (m.status !== "na" && typeof m.value === "number" && Number.isFinite(m.value)) {
        s.n++;
        s.sum += m.value;
        s.min = s.min === null ? m.value : Math.min(s.min, m.value);
        s.max = s.max === null ? m.value : Math.max(s.max, m.value);
        s.template = m.display; // used to format averages in the same unit as the live display
      }
      if ((m.status === "warn" || m.status === "fail") && m.rec) { s.flaggedRec = m.rec; s.flaggedStatus = m.status; }
    }

    const risk = computeRisk(analysis, exam);
    if (risk.score !== null) {
      this.risk.n++;
      this.risk.sum += risk.score;
      this.risk.min = this.risk.min === null ? risk.score : Math.min(this.risk.min, risk.score);
      this.risk.peak = this.risk.peak === null ? risk.score : Math.max(this.risk.peak, risk.score);
    }

    this.snapshot = {
      ts,
      side,
      stillSeconds: analysis.stillSeconds || 0,
      metrics: analysis.metrics,
      risk,
      recs: buildRecommendations(analysis, exam),
    };
  }

  /** Is there enough fully assessed data to build a report? */
  readiness() {
    const seconds = this.assessedMs / 1000;
    const ready = !!this.snapshot && this.assessedFrames >= MIN_ASSESSED_FRAMES && seconds >= MIN_ASSESSED_SECONDS;
    const progress = Math.min(1, seconds / MIN_ASSESSED_SECONDS, this.assessedFrames / MIN_ASSESSED_FRAMES);
    let reason = "";
    if (!ready) {
      reason = this.assessedFrames === 0
        ? "Waiting for a person with all required landmarks in view."
        : `Collecting data: ${Math.min(seconds, MIN_ASSESSED_SECONDS).toFixed(1)} of ${MIN_ASSESSED_SECONDS} s assessed.`;
    }
    return { ready, progress, reason, assessedSeconds: seconds, assessedFrames: this.assessedFrames };
  }

  /** Plain-object copy of everything recorded, for the report builder. */
  getData() {
    return {
      examId: this.examId,
      startedAt: this.startedAt,
      frames: this.frames,
      poseFrames: this.poseFrames,
      noPoseFrames: this.noPoseFrames,
      missingFrames: this.missingFrames,
      assessedFrames: this.assessedFrames,
      totalSeconds: this.totalMs / 1000,
      assessedSeconds: this.assessedMs / 1000,
      metrics: Object.fromEntries(this.metrics),
      landmarks: Object.fromEntries(this.landmarks),
      missing: Object.fromEntries(this.missing),
      sideFrames: { ...this.sideFrames },
      risk: { ...this.risk },
      maxStillSeconds: this.maxStillSeconds,
      lastTimestamp: this.prevTs,
      snapshot: this.snapshot,
    };
  }
}
