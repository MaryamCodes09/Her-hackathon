// R-SAFE Phase 3 — Assessment report builder and renderer.
// buildReport() turns recorded session data into a plain report object. It only reorganises
// numbers the detection engine and analysis logic already produced; it never estimates or
// fills in a value. Anything that was not measured is reported as "Not Measured".
// renderReportHtml() turns that object into the HTML shown in the preview and printed to PDF.

import { RISK_BANDS, STATUS_FACTOR, prettyName } from "./exams.js";
import { trackedNames } from "./session.js";

export const BRAND = "R-SAFE";
export const TAGLINE = "Prevent Before Exposure";
export const DISCLAIMER = "This is a demonstration prototype and is not clinically validated.";
export const NOT_MEASURED = "Not Measured";

const STATUS_WORD = { ok: "Within limit", warn: "Caution", fail: "Out of limit", na: NOT_MEASURED };
const LANDMARK_WORD = { ok: "Good", warn: "Partial", fail: "Low", na: NOT_MEASURED };
const BAND_STATUS = { low: "ok", moderate: "warn", high: "fail" };

// Display units of each check, used only to describe the limits taken from js/exams.js.
const UNITS = {
  shoulderLevel: "°", trunkTilt: "°", symmetry: "%", centering: "%", movement: "%",
  headRoll: "°", headYaw: "%", wristDeviation: "°", handRotation: "",
};

// Report-only visibility grading (share of frames in which a landmark was visible).
export const VISIBILITY_LIMITS = { ok: 90, warn: 60 };
// A check flagged in at least this share of its measured frames counts as an issue
// that kept recurring, even if it is within limit in the latest frame.
const RECURRING_SHARE = 0.2;
// "No person" / "required landmark missing" frames matter once they exceed this share of all frames.
const DATA_QUALITY_SHARE = 0.1;

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);

/** Format `value` like `template`, e.g. ("3.2°", 4.567) -> "4.6°". Keeps the live display's unit and precision. */
export function formatLike(template, value) {
  if (typeof template !== "string" || !Number.isFinite(value)) return NOT_MEASURED;
  const m = template.match(/-?\d+(?:\.(\d+))?/);
  if (!m) return NOT_MEASURED;
  return template.replace(m[0], value.toFixed(m[1] ? m[1].length : 0));
}

function limitsText(id, exam) {
  const th = exam.thresholds[id];
  if (!th) return "";
  const u = UNITS[id] ?? "";
  return th[0] > th[1]
    ? `Caution at ${th[0]}${u} or lower, out of limit at ${th[1]}${u} or lower`
    : `Caution at ${th[0]}${u} or more, out of limit at ${th[1]}${u} or more`;
}

function statsFor(st, snapshotMetric, exam, assessedFrames) {
  const measured = st ? st.statusFrames.ok + st.statusFrames.warn + st.statusFrames.fail : 0;
  const has = !!st && st.n > 0;
  return {
    id: snapshotMetric.id,
    label: snapshotMetric.label,
    status: snapshotMetric.status,
    statusWord: STATUS_WORD[snapshotMetric.status] || NOT_MEASURED,
    latest: snapshotMetric.status === "na" ? NOT_MEASURED : snapshotMetric.display,
    reason: snapshotMetric.status === "na" ? snapshotMetric.detail : "",
    detail: snapshotMetric.status === "na" ? "" : snapshotMetric.detail,
    average: has ? formatLike(st.template, st.sum / st.n) : NOT_MEASURED,
    worst: has ? formatLike(st.template, st.lowerIsWorse ? st.min : st.max) : NOT_MEASURED,
    withinLimitPct: measured ? pct(st.statusFrames.ok, measured) : null,
    measuredPct: pct(measured, assessedFrames),
    flaggedFrames: st ? st.statusFrames.warn + st.statusFrames.fail : 0,
    measuredFrames: measured,
    limits: limitsText(snapshotMetric.id, exam),
  };
}

/**
 * @param data  SessionRecorder.getData()
 * @param exam  the exam profile from js/exams.js
 * @param opts  { generatedAt?: Date, delegate?: string }
 */
export function buildReport(data, exam, opts = {}) {
  if (!data || !data.snapshot || data.examId !== exam.id) {
    throw new Error("Not enough examination data to build a report.");
  }
  const snap = data.snapshot;
  const generatedAt = opts.generatedAt || new Date();
  const side = exam.id === "hand" ? (data.sideFrames.right > data.sideFrames.left ? "right" : "left") : null;

  // ---- posture rows (movement has its own section)
  const rows = snap.metrics.map((m) => statsFor(data.metrics[m.id], m, exam, data.assessedFrames));
  const posture = rows.filter((r) => r.id !== "movement");

  // ---- movement
  const mvRow = rows.find((r) => r.id === "movement");
  const mvStats = data.metrics.movement;
  const mvMeasured = !!mvStats && mvStats.n > 0;
  const movement = {
    ...mvRow,
    measured: mvMeasured,
    maxStillSeconds: data.maxStillSeconds,
    explain: "Spread of the key points over a rolling one-second window, as a percentage of a body reference length.",
    statement: mvMeasured
      ? `Within limit in ${mvRow.withinLimitPct}% of measured frames, peak ${mvRow.worst}.` +
        (data.maxStillSeconds > 0 ? ` Longest continuous still period: ${data.maxStillSeconds.toFixed(1)} s.` : "")
      : "Movement could not be measured in this session. It needs about one second of steady tracking.",
  };

  // ---- landmark visibility (dominant hand side for the hand exam)
  const landmarks = trackedNames(exam, side).map((name) => {
    const s = data.landmarks[name];
    const label = prettyName(exam.id === "hand" ? name.replace(/^(left|right)_/, "") : name);
    if (!s || s.frames === 0) return { name, label, required: false, measured: false, status: "na", visibleShare: null, avgVisibility: null };
    const visibleShare = Math.round((s.visibleFrames / s.frames) * 100);
    const status = visibleShare >= VISIBILITY_LIMITS.ok ? "ok" : visibleShare >= VISIBILITY_LIMITS.warn ? "warn" : "fail";
    return {
      name, label, required: s.required, measured: true, status, statusWord: LANDMARK_WORD[status],
      visibleShare, avgVisibility: Math.round((s.visSum / s.frames) * 100),
    };
  });

  // ---- issues
  const issues = [];
  for (const r of rows) {
    if (r.status === "warn" || r.status === "fail") {
      issues.push({
        severity: r.status, title: r.label,
        text: `${r.latest} in the latest assessed frame (${r.statusWord.toLowerCase()}). ${r.detail}`.trim(),
      });
    } else if (r.measuredFrames > 0 && r.flaggedFrames / r.measuredFrames >= RECURRING_SHARE) {
      issues.push({
        severity: "warn", title: `${r.label} (recurring)`,
        text: `Flagged in ${pct(r.flaggedFrames, r.measuredFrames)}% of measured frames during the session, worst value ${r.worst}. ` +
          (r.status === "ok" ? "Within limit in the latest frame." : "Not measured in the latest frame."),
      });
    }
    if (r.status === "na") {
      issues.push({ severity: "info", title: `${r.label}: ${NOT_MEASURED}`, text: r.reason || "This check could not be measured." });
    }
  }
  const qualityIssue = (count, text) => {
    if (data.frames > 0 && count / data.frames >= DATA_QUALITY_SHARE) {
      issues.push({ severity: "info", title: "Data quality", text: text(pct(count, data.frames)) });
    }
  };
  qualityIssue(data.noPoseFrames, (p) => `No person was detected in ${p}% of the frames recorded.`);
  qualityIssue(data.missingFrames, (p) => {
    const names = Object.keys(data.missing).join(", ");
    return `A required landmark was not visible in ${p}% of frames${names ? ` (${names})` : ""}, so those frames were not assessed.`;
  });
  for (const l of landmarks) {
    if (l.required && l.status === "fail") {
      issues.push({ severity: "warn", title: `Low visibility: ${l.label}`, text: `A required landmark was visible in only ${l.visibleShare}% of frames.` });
    }
  }
  const order = { fail: 0, warn: 1, info: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  if (!issues.length) issues.push({ severity: "ok", title: "No issues detected", text: "No positioning issues were found by the demonstration checks." });

  // ---- demonstration risk score and its calculation (from the latest assessed frame)
  const risk = snap.risk;
  const sum = risk.contributions.reduce((a, c) => a + c.points, 0);
  const riskSection = {
    score: risk.score,
    band: { id: risk.band.id, label: risk.band.label, advice: risk.band.advice },
    status: BAND_STATUS[risk.band.id],
    rows: risk.contributions.map((c) => ({
      label: c.label, status: c.status, statusWord: STATUS_WORD[c.status] || NOT_MEASURED,
      weight: c.weight, factor: STATUS_FACTOR[c.status] ?? 0, points: c.points,
    })),
    sum, capped: sum > 100,
    factors: { ok: STATUS_FACTOR.ok, warn: STATUS_FACTOR.warn, fail: STATUS_FACTOR.fail, na: STATUS_FACTOR.na },
    bands: RISK_BANDS.map((b, i) => ({ id: b.id, label: b.label, from: i === 0 ? 0 : RISK_BANDS[i - 1].max + 1, to: b.max })),
    sessionAverage: data.risk.n ? Math.round(data.risk.sum / data.risk.n) : null,
    sessionPeak: data.risk.peak,
    sessionLow: data.risk.min,
    sessionSamples: data.risk.n,
  };

  // ---- recommendations: the live advice for the latest frame, plus recurring problems from earlier
  const recommendations = snap.recs.map((r) => ({ level: r.level, text: r.text }));
  const seen = new Set(recommendations.map((r) => r.text));
  for (const r of rows) {
    const st = data.metrics[r.id];
    const recurring = r.measuredFrames > 0 && r.flaggedFrames / r.measuredFrames >= RECURRING_SHARE;
    if (recurring && r.status !== "warn" && r.status !== "fail" && st.flaggedRec && !seen.has(st.flaggedRec)) {
      recommendations.push({ level: st.flaggedStatus, text: `Earlier in this session: ${st.flaggedRec}` });
    }
  }
  const rank = { fail: 0, warn: 1, info: 2, ok: 3 };
  recommendations.sort((a, b) => (rank[a.level] ?? 4) - (rank[b.level] ?? 4));
  recommendations.push({ level: "info", text: "The radiographer confirms the patient's position visually before exposure." });

  const snapshotAge = data.lastTimestamp !== null ? Math.max(0, (data.lastTimestamp - snap.ts) / 1000) : 0;
  const counts = { fail: 0, warn: 0, ok: 0, na: 0 };
  for (const r of rows) counts[r.status]++;

  return {
    brand: BRAND, tagline: TAGLINE, title: "Pre-exposure Positioning Assessment",
    disclaimer: DISCLAIMER,
    generatedAt,
    exam: { id: exam.id, label: exam.label, title: exam.title, assumption: exam.assumption },
    side,
    session: {
      startedAt: data.startedAt,
      assessedSeconds: data.assessedSeconds, totalSeconds: data.totalSeconds,
      frames: data.frames, assessedFrames: data.assessedFrames, poseFrames: data.poseFrames,
      noPoseFrames: data.noPoseFrames, missingFrames: data.missingFrames,
      delegate: opts.delegate || null,
      snapshotAgeSeconds: snapshotAge,
    },
    summary: { score: risk.score, band: riskSection.band, status: riskSection.status, headline: risk.band.advice, counts },
    posture, movement, landmarks, issues,
    risk: riskSection,
    recommendations,
  };
}

/** File name (without extension) used when saving the PDF. */
export function reportFileName(report) {
  const d = report.generatedAt;
  const p = (n) => String(n).padStart(2, "0");
  return `R-SAFE_${report.exam.label}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

// ---------------------------------------------------------------- HTML

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const chip = (status, text) => `<span class="rp-chip" data-s="${status}"><i aria-hidden="true"></i>${esc(text || STATUS_WORD[status] || NOT_MEASURED)}</span>`;
const fmtDate = (d) => d.toLocaleString("en-GB", { dateStyle: "long", timeStyle: "medium" });
const dur = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${s.toFixed(1)} s`);
const notMeasured = (v) => (v === NOT_MEASURED ? `<span class="rp-nm">${NOT_MEASURED}</span>` : esc(v));

const MARK = `<svg class="rp-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M4 10V4h6M22 4h6v6M28 22v6h-6M10 28H4v-6" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M16 9v14M9 16h14" stroke="currentColor" stroke-width="1.6" opacity=".55"/></svg>`;

export function renderReportHtml(r) {
  const s = r.session;
  const sideNote = r.side ? ` (patient's ${r.side} hand)` : "";

  const postureRows = r.posture.map((p) => `
      <tr>
        <th scope="row" data-label="Check"><span class="rp-strong">${esc(p.label)}</span><span class="rp-sub">${esc(p.limits)}</span>${p.reason ? `<span class="rp-sub">${esc(p.reason)}</span>` : ""}</th>
        <td data-label="Latest">${notMeasured(p.latest)}</td>
        <td data-label="Session average">${notMeasured(p.average)}</td>
        <td data-label="Worst value">${notMeasured(p.worst)}</td>
        <td data-label="Time within limit">${p.withinLimitPct === null ? `<span class="rp-nm">${NOT_MEASURED}</span>` : p.withinLimitPct + "%"}</td>
        <td data-label="Status">${chip(p.status)}</td>
      </tr>`).join("");

  const lmRows = r.landmarks.map((l) => `
      <tr>
        <th scope="row" data-label="Landmark"><span class="rp-strong rp-cap">${esc(l.label)}</span>${l.required ? `<span class="rp-tag">Required</span>` : ""}</th>
        <td data-label="Average visibility">${l.measured
          ? `<span class="rp-bar" data-s="${l.status}" aria-hidden="true"><i style="width:${l.avgVisibility}%"></i></span> ${l.avgVisibility}%`
          : `<span class="rp-nm">${NOT_MEASURED}</span>`}</td>
        <td data-label="Visible in frames">${l.measured ? l.visibleShare + "%" : `<span class="rp-nm">${NOT_MEASURED}</span>`}</td>
        <td data-label="Status">${chip(l.status, LANDMARK_WORD[l.status])}</td>
      </tr>`).join("");

  const mv = r.movement;
  const movementBlock = `
      <div class="rp-grid4">
        <div><dt>Latest</dt><dd>${notMeasured(mv.latest)}</dd></div>
        <div><dt>Session average</dt><dd>${notMeasured(mv.average)}</dd></div>
        <div><dt>Peak</dt><dd>${notMeasured(mv.worst)}</dd></div>
        <div><dt>Status (latest)</dt><dd>${chip(mv.status)}</dd></div>
      </div>
      <p>${esc(mv.statement)}</p>
      <p class="rp-note">${esc(mv.explain)} ${esc(mv.limits)}.</p>`;

  const issuesHtml = r.issues.map((i) => `
      <li data-s="${i.severity}">
        <span class="rp-sev">${{ fail: "Out of limit", warn: "Caution", info: "Note", ok: "Clear" }[i.severity]}</span>
        <div><p class="rp-strong">${esc(i.title)}</p><p>${esc(i.text)}</p></div>
      </li>`).join("");

  const riskRows = r.risk.rows.map((c) => `
      <tr>
        <th scope="row" data-label="Check">${esc(c.label)}</th>
        <td data-label="Result">${chip(c.status)}</td>
        <td data-label="Weight">${c.weight}</td>
        <td data-label="Factor">× ${c.factor}</td>
        <td data-label="Points">${c.points.toFixed(1)}</td>
      </tr>`).join("");

  const bandHtml = r.risk.bands.map((b) => `<li data-s="${BAND_STATUS[b.id]}">${chip(BAND_STATUS[b.id], b.label)} <span>${b.from}–${b.to}</span></li>`).join("");

  const recLabel = { fail: "Priority", warn: "Advised", info: "Note", ok: "Clear" };
  const recsHtml = r.recommendations.map((x) => `<li data-s="${x.level}"><span class="rp-sev">${recLabel[x.level] || "Note"}</span><span>${esc(x.text)}</span></li>`).join("");

  const c = r.summary.counts;
  return `
<article class="rp">
  <header class="rp-head">
    <div class="rp-brand">${MARK}<div><p class="rp-name">${esc(r.brand)}</p><p class="rp-tagline">${esc(r.tagline)}</p></div></div>
    <div class="rp-doc"><h1>${esc(r.title)}</h1><p>Demonstration report</p></div>
  </header>

  <dl class="rp-meta">
    <div><dt>Examination</dt><dd>${esc(r.exam.title)}${esc(sideNote)}</dd></div>
    <div><dt>Report generated</dt><dd>${esc(fmtDate(r.generatedAt))}</dd></div>
    <div><dt>Assessed time</dt><dd>${esc(dur(s.assessedSeconds))} of ${esc(dur(s.totalSeconds))} recorded</dd></div>
    <div><dt>Frames analysed</dt><dd>${s.assessedFrames} assessed of ${s.frames} recorded</dd></div>
    <div><dt>Processor</dt><dd>${s.delegate ? esc(s.delegate) : NOT_MEASURED}</dd></div>
    <div><dt>Patient identification</dt><dd>Not recorded</dd></div>
  </dl>

  <section class="rp-summary" data-s="${r.summary.status}">
    <div class="rp-score">
      <p class="rp-score-num"><span>${r.summary.score}</span><small>/100</small></p>
      <p class="rp-score-cap">Demonstration risk score</p>
    </div>
    <div class="rp-score-text">
      <p class="rp-band">${chip(r.summary.status, r.summary.band.label + " demonstration risk")}</p>
      <p>${esc(r.summary.headline)}</p>
      <p class="rp-note">${c.fail} out of limit, ${c.warn} caution, ${c.ok} within limit, ${c.na} ${NOT_MEASURED} (movement included).
        ${s.snapshotAgeSeconds >= 1 ? `Values are from the last fully assessed frame, ${s.snapshotAgeSeconds.toFixed(0)} s before the end of the recording.` : "Values are from the latest fully assessed frame."}</p>
    </div>
  </section>
  <p class="rp-callout"><strong>Demonstration score, not a clinical risk prediction.</strong> It is a simple rule-based number for this prototype. It does not predict repeat exams, image quality or patient outcome.</p>

  <section class="rp-sec">
    <h2>Posture analysis</h2>
    <p class="rp-note">${esc(r.exam.assumption)} Left and right mean the patient's left and right.</p>
    <table class="rp-table">
      <thead><tr><th scope="col">Check</th><th scope="col">Latest</th><th scope="col">Session average</th><th scope="col">Worst value</th><th scope="col">Time within limit</th><th scope="col">Status</th></tr></thead>
      <tbody>${postureRows}</tbody>
    </table>
  </section>

  <section class="rp-sec">
    <h2>Landmark visibility</h2>
    <p class="rp-note">Share of frames, with a person detected, in which each landmark was visible to the model. Green at ${VISIBILITY_LIMITS.ok}% or more, amber at ${VISIBILITY_LIMITS.warn}% or more, red below. Required landmarks must be visible before an exam can be assessed.</p>
    <table class="rp-table">
      <thead><tr><th scope="col">Landmark</th><th scope="col">Average visibility</th><th scope="col">Visible in frames</th><th scope="col">Status</th></tr></thead>
      <tbody>${lmRows}</tbody>
    </table>
  </section>

  <section class="rp-sec">
    <h2>Movement assessment</h2>
    ${movementBlock}
  </section>

  <section class="rp-sec">
    <h2>Detected issues</h2>
    <ul class="rp-issues">${issuesHtml}</ul>
  </section>

  <section class="rp-sec">
    <h2>Demonstration risk score calculation</h2>
    <p>Score = sum of (check weight × result factor), capped at 100. The factors are ${r.risk.factors.ok} within limit, ${r.risk.factors.warn} caution, ${r.risk.factors.fail} out of limit and ${r.risk.factors.na} for a check that could not be measured (uncertainty). Weights and limits are demonstration values from the prototype and are not clinically derived.</p>
    <table class="rp-table rp-table-risk">
      <thead><tr><th scope="col">Check</th><th scope="col">Result</th><th scope="col">Weight</th><th scope="col">Factor</th><th scope="col">Points</th></tr></thead>
      <tbody>${riskRows}</tbody>
      <tfoot><tr><th scope="row" colspan="4" data-label="Total">Sum of points${r.risk.capped ? " (capped at 100)" : ", rounded"}</th><td data-label="Total"><strong>${r.risk.sum.toFixed(1)} → ${r.risk.score}</strong></td></tr></tfoot>
    </table>
    <ul class="rp-bands" aria-label="Score bands">${bandHtml}</ul>
    <p class="rp-note">${r.risk.sessionSamples
      ? `For context only: across the ${r.risk.sessionSamples} assessed frames the live score averaged ${r.risk.sessionAverage}, ranging from ${r.risk.sessionLow} to ${r.risk.sessionPeak}. The reported score uses the latest assessed frame.`
      : ""}</p>
  </section>

  <section class="rp-sec">
    <h2>Corrective recommendations</h2>
    <ol class="rp-recs">${recsHtml}</ol>
  </section>

  <section class="rp-sec rp-disclaimer">
    <h2>Disclaimer</h2>
    <p class="rp-strong">${esc(r.disclaimer)}</p>
    <p>Measurements are approximate 2D geometry from a single webcam and a pose model. They are not medical measurements and do not replace the radiographer's judgement. The radiographer stays responsible for positioning. This report holds numbers and text only: no video or images were recorded, stored or uploaded.</p>
  </section>

  <footer class="rp-foot"><span>${esc(r.brand)} · ${esc(r.tagline)}</span><span>Demonstration prototype · not clinically validated</span></footer>
</article>`;
}
