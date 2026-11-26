// R-SAFE Phase 2 — Rule-based demonstration risk score and recommendations.
// Score = sum over checks of (check weight × status factor), capped at 100.
// Status factors: ok 0, warn 0.5, fail 1, not measurable 0.25 (uncertainty).
// This is a transparent demo rule, NOT a validated clinical risk model.

import { RISK_BANDS, STATUS_FACTOR } from "./exams.js";

/**
 * @returns {{score: number|null, band: object|null, contributions: Array<{id,label,status,weight,points}>, reason?: string}}
 */
export function computeRisk(analysis, exam) {
  if (analysis.state === "NO_POSE") return { score: null, band: null, contributions: [], reason: "No person in view." };
  if (analysis.state === "MISSING") {
    return { score: null, band: null, contributions: [], reason: `Cannot assess: ${analysis.missingRequired.join(", ")} not visible.` };
  }
  const contributions = analysis.metrics.map((m) => {
    const weight = exam.weights[m.id] || 0;
    const points = weight * (STATUS_FACTOR[m.status] ?? 0);
    return { id: m.id, label: m.label, status: m.status, weight, points };
  });
  const score = Math.min(100, Math.round(contributions.reduce((a, c) => a + c.points, 0)));
  const band = RISK_BANDS.find((b) => score <= b.max);
  return { score, band, contributions };
}

/** Ordered list of practical recommendations: [{level: "fail"|"warn"|"info", text}] */
export function buildRecommendations(analysis, exam) {
  if (analysis.state === "NO_POSE") {
    return [{ level: "info", text: "No person detected. Ask the patient to step into the camera view." }, ...exam.tips.map((t) => ({ level: "info", text: t }))];
  }
  if (analysis.state === "MISSING") {
    return [
      { level: "fail", text: `Make sure the ${analysis.missingRequired.join(", ")} ${analysis.missingRequired.length > 1 ? "are" : "is"} clearly visible to the camera.` },
      { level: "info", text: "Improve lighting, remove anything blocking the view, or adjust the camera distance." },
    ];
  }
  const order = { fail: 0, warn: 1 };
  const recs = analysis.metrics
    .filter((m) => m.rec && (m.status === "fail" || m.status === "warn"))
    .sort((a, b) => order[a.status] - order[b.status] || (exam.weights[b.id] || 0) - (exam.weights[a.id] || 0))
    .map((m) => ({ level: m.status, text: m.rec }));

  for (const m of analysis.metrics) {
    if (m.status === "na" && m.id !== "movement") recs.push({ level: "info", text: `${m.label} not checked: ${m.detail}` });
  }
  if (!recs.some((r) => r.level !== "info")) {
    recs.unshift({ level: "ok", text: "No positioning issues found by the demo checks. Confirm positioning visually before exposure." });
  }
  return recs;
}
