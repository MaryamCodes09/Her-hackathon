# R-SAFE – Project Handover

**R-SAFE – AI Vision-Based X-Ray Preparation Assistant** (hackathon MVP)

Last updated: 26 November 2026, end of Phase 4 (bug-fix, restoration and integration). Sections 1–9 are the earlier handover, kept intact; **Section 10 is the Phase 4 record and takes precedence where they differ** (run instructions, entry point, status).

> Note on this document: no PROJECT_HANDOVER.md existed at the end of Phase 1. Phase 1 only shipped a `README.md`. This file was created in Phase 2. Section 3 carries over all the Phase 1 information from that README and the Phase 1 build notes, without losing anything.

---

## 1. Project summary

R-SAFE helps reduce preventable X-ray positioning errors and unnecessary repeat exams. It watches the patient's posture through a webcam in real time and flags possible problems before exposure:
- body landmarks
- approximate shoulder alignment
- body tilt
- symmetry
- movement

It then gives corrective recommendations. The goal is to support radiographers, not replace their judgement.

**Constraints, which apply in every phase:**
- HTML, CSS and vanilla JavaScript only. MediaPipe Tasks Vision is loaded from a CDN.
- All video is processed locally in the browser and is never uploaded, recorded or stored.
- No server, database, login, paid API, API key or unnecessary dependency.
- No fake or simulated detection, and no fabricated measurements.
- No claims of clinical accuracy or medical validation.

---

## 2. Overall status at a glance

| Area | Status |
|---|---|
| Phase 1 detection engine | Complete. **Not changed in Phase 2 or Phase 3.** |
| Phase 2 dashboard and analysis | Complete. **Tested by the project owner on a real Windows laptop with Chrome** (webcam, MediaPipe detection, skeleton, measurement lines, movement monitoring, dynamic analysis all working). |
| Phase 3 report generation | Complete as code. Logic tests and headless-browser tests pass (synthetic data). **A real-webcam end-to-end report run has NOT yet been done**: do the checklist in section 9.4. |
| Phase 4 (this update) | Phase 3 "dead dashboard" failure mode fixed and regression-tested (section 10). 36 browser checks + 3 Node suites pass. **Real webcam, real model download and real pose inference were NOT possible in the build environment and are still unverified by me.** |
| Clinical validity | None claimed. All thresholds, weights and scores are demonstration values. |

> Earlier sections (3 and 4) describe the build state at the end of Phase 1 / Phase 2. Where they say live detection was "NOT VERIFIED", that is now out of date: the project owner has since confirmed it works on a real laptop. That confirmation was reported by the owner; it is not something the build environment could test.

---

## 3. Phase 1 – Core detection engine (carried over)

### 3.1 What Phase 1 delivers
- Webcam start and stop, with full error handling.
- MediaPipe Pose Landmarker (Tasks Vision `0.10.14`, pinned) in VIDEO mode, detecting one person.
- It tries the GPU first and falls back to the CPU automatically.
- All 33 landmarks, each with:
  - normalised `x, y, z`
  - pixel `px, py`
  - `visibility` and `presence`
  - `inFrame` and `isVisible` (visibility ≥ 0.5 and inside the frame)
  - world coordinates in metres
- Each frame gets a status: `OK`, `PARTIAL` (key landmarks missing) or `NO_POSE`.
- Errors are handled for:
  - permission denied
  - no camera, or camera in use
  - insecure page (not https or localhost)
  - unsupported browser
  - camera timeout
  - library, WASM runtime or model failing to load
  - repeated per-frame inference errors (the loop stops after 10 in a row)
- Debug test page: `index.html`.

### 3.2 Phase 1 files (all unchanged in Phase 2)
| File | Purpose |
|---|---|
| `index.html` | Phase 1 engine test page (debug only) |
| `css/test.css` | Styles for the test page |
| `js/config.js` | CDN and model URLs, detection thresholds, camera settings |
| `js/camera.js` | `startCamera`, `stopCamera`, `CameraError` |
| `js/poseModel.js` | `loadPoseModel` (GPU, then CPU), `ModelError` |
| `js/landmarks.js` | `LANDMARK_NAMES`, `LANDMARK`, `KEY_LANDMARKS`, `POSE_CONNECTIONS`, `normalizePose`, `getLandmark`, `findMissingLandmarks` |
| `js/detector.js` | `PoseDetector`: the real-time loop (`requestVideoFrameCallback`, falls back to `requestAnimationFrame`) |
| `js/engine.js` | `createDetectionEngine({ video, onResult, onError, onStatus })` → `start / stop / dispose / preloadModel / isRunning / lastResult / delegate` |
| `js/test-harness.js` | Logic for the test page |
| `README.md` | Phase 1 run instructions and engine API |

External resources (set in `js/config.js`):
- Library: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs`
- WASM: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm`
- Model: `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`

### 3.3 Phase 1 verification status (preserved exactly)
- **Passed:** Node.js syntax check (`node --check`) of every JS module.
- **Passed:** every relative import path resolves to an existing file.
- **Passed:** a Node test of the landmark helpers using hand-made data (33 names and indices, pixel conversion, missing-landmark detection).
- **Passed:** headless Chromium with a simulated test camera and no internet:
  - permission denied shows `PERMISSION_DENIED`
  - a model download failure shows `LIBRARY_LOAD_FAILED`
- **Bug found and fixed in Phase 1:** the camera stayed on after a model-load failure. `engine.js` now uses `Promise.allSettled` and releases it. Re-tested: the camera is released.
- **NOT verified:** live browser webcam capture with a real camera, MediaPipe library/model download, and real pose detection. **This is still true after Phase 2.**

---

## 4. Phase 2 – Dashboard, analysis and demo risk score

### 4.1 Features implemented
1. **Medical-tech dashboard** (`dashboard.html`), styled as a dim radiology viewing room:
   - blue-slate panels, with amber guide lines like an X-ray machine's light beam
   - corner brackets and a crosshair over the live view
   - L/R side markers
2. **Examination selection:** Chest PA, Hand PA, Skull PA.
   - A segmented control that also works with the keyboard (arrow keys).
   - Switching exams resets the analysis. Each exam has its own landmarks, checks, limits, weights and setup tips.
3. **Engine integration** through `createDetectionEngine()` from `js/engine.js`, with no changes to the engine.
4. **Live webcam feed with skeleton overlay.**
   - The video and canvas are mirrored together so they stay aligned.
   - The exam's landmarks are highlighted, and landmarks below the visibility limit are drawn red.
   - Measurement lines are coloured by status: shoulder line, trunk line with a vertical reference, eye line, head midline, forearm and hand lines.
   - The reference point is circled.
5. **Live pose information:**
   - pose detected or not
   - visible count out of 33
   - frame rate and model time per frame
   - GPU or CPU
   - a visibility bar for each landmark the exam uses, with required landmarks marked
6. **Analysis** (`js/analysis.js`): transparent, demonstration-level 2D geometry.
   - **Chest:**
     - shoulder alignment (angle of the shoulder line)
     - body tilt (shoulder midpoint vs hip midpoint, measured from vertical)
     - symmetry (left vs right shoulder-to-hip length)
     - horizontal centring
     - movement
   - **Skull:**
     - head tilt (angle of the eye line)
     - head rotation (nose offset from the midpoint between the ears)
     - centring
     - movement
   - **Hand:**
     - the side is picked automatically
     - wrist alignment (angle between forearm and hand)
     - rotation indicator (index-to-little-finger span ÷ wrist-to-knuckle length; marked approximate)
     - centring
     - movement
   - **Movement:** the spread of the key points over the last 1 s, as a % of a body reference length (shoulder width, eye-to-eye distance, or hand length). It is measured on raw landmark positions, and a "still for X s" timer is shown.
   - **Smoothing:** landmark positions are lightly smoothed before measuring, so each value, its status and its advice always come from the same geometry.
   - **Left/right** always means the patient's left/right, assuming the patient faces the camera.
   - If a check can't be measured (for example, hips out of view), it shows **"Not measured" with the reason**. A value is never made up.
7. **Demonstration risk score, 0–100** (`js/risk.js`):
   - Rule: score = Σ (check weight × factor), capped at 100. The factor is 0 for within limit, 0.5 for a warning, 1 for out of limit, and 0.25 for not measurable (uncertainty).
   - Bands: 0–24 Low, 25–59 Moderate, 60–100 High.
   - A full breakdown table is shown in the UI under "How this score is calculated".
   - **No score is shown** when no person is detected or a required landmark is missing. The UI shows "Cannot assess" with the reason instead.
8. **Recommendations:**
   - Practical, patient-side wording, e.g. "Patient's left shoulder is about 6° higher. Ask them to relax and lower it…".
   - Ordered by severity, then by check weight.
   - Includes notes for checks that couldn't be measured, and setup tips when no one is in view.
9. **Error handling:**
   - Camera, model and detection errors show a plain explanation and the fix in the camera view.
   - The Start button becomes "Try again".
   - The camera is released and the readout is cleared, with no stale numbers left on screen.
   - Missing landmarks show a banner on the video plus a "Waiting for: …" message.
10. **Responsive layout:**
    - Desktop: two columns.
    - At 1080 px and below: one column, ordered camera view → risk → recommendations → measurements → telemetry → landmarks.
    - At 640 px and below: a portrait camera view.
    - Reduced-motion preferences are respected, and keyboard focus is visible.
11. **Disclaimer** always visible: demonstration prototype, not clinically validated, the radiographer stays responsible, video stays on the device.

### 4.2 Files created in Phase 2
| File | Purpose |
|---|---|
| `dashboard.html` | Main Phase 2 dashboard (new entry point) |
| `css/dashboard.css` | Dashboard styles (design tokens at the top) |
| `js/exams.js` | Exam profiles: required and tracked landmarks, **demo thresholds**, weights, tips, risk bands, status factors |
| `js/analysis.js` | `PostureAnalyzer`, `MovementTracker`, `resolveHandSide`: all posture geometry |
| `js/risk.js` | `computeRisk`, `buildRecommendations` |
| `js/dashboard.js` | UI controller: engine wiring, overlay drawing, rendering, error display |
| `tests/logic.test.mjs` | Node logic tests for analysis and risk, using hand-made landmark data |
| `PROJECT_HANDOVER.md` | This document |

### 4.3 Files modified in Phase 2
**None.** All 10 Phase 1 files were compared byte for byte with the Phase 1 package and are identical. `index.html` is still the Phase 1 test page, and the dashboard is a separate page at `dashboard.html`.

### 4.4 Phase 2 verification: what was actually run
| Test | Result |
|---|---|
| `node --check` on all 11 JS modules | Passed |
| Every relative import resolves to a file, and every named import matches a real export | Passed |
| `node tests/logic.test.mjs`: 25 checks on hand-made landmark data (correct left/right wording for shoulder, lean, centring, head tilt and rotation; missing hips → "Not measured" + uncertainty points; missing shoulder → no score; no pose; movement needs 1 s of data; a slow sway is flagged and tiny jitter isn't; hand side selection, wrist bend, edge-on hand; score cap and bands) | All passed |
| Headless Chromium, desktop 1440×900: page loads with no JS errors; exam switching by click and arrow keys; correct landmark list per exam | Passed |
| Headless Chromium, simulated test camera, no internet: Start → camera opens → model download fails → "Pose model could not load", camera released, "Try again" enabled, **no score shown** | Passed |
| Headless Chromium: camera permission denied → "Camera could not start" with the fix | Passed |
| Headless Chromium, Pixel 7 emulation: no horizontal overflow; one-column order correct | Passed |
| Screenshots of the idle state (desktop and mobile) reviewed visually | Done |
| **Live webcam + real MediaPipe pose detection + live analysis on a real person** | **NOT RUN.** No internet in the build environment. |
| Accuracy of any measurement against a real reference (goniometer, phantom, expert review) | **NOT RUN.** Not claimed. |

**Bugs found and fixed during Phase 2 testing:**
- **L/R markers swapped.** The mirrored preview shows the patient's left on the screen's left. Corrected before release.
- **Movement under-reported.** It was measured on smoothed landmarks, which hid real motion. It now uses raw positions; caught by a logic test.
- **Values could disagree with their status.** Smoothing used to be applied to the computed values. It now smooths landmark positions instead, so each value and its status always match.
- **Mobile panel order.** The risk score sat below the landmark list. It has been reordered.

### 4.5 Known issues and limitations
1. **Live detection is unverified.** The first real run may show problems that only appear in practice:
   - landmark jitter levels
   - GPU vs CPU behaviour on a given laptop
   - the speed of the first model download
2. **All thresholds and weights are guesses for demonstration** (`js/exams.js`). They need tuning against real people and expert review.
3. **2D, single-camera geometry.** Results depend on camera angle and height, lens distortion and patient distance. Real rotation (depth) is not measured, and MediaPipe's `z` is deliberately unused because it is unreliable.
4. **Assumes the patient faces the camera.** If the patient stands with their back to the camera (common for PA chest with a wall detector), left/right wording is reversed. A "patient facing / back to camera" toggle is a sensible next step.
5. **Hand analysis is coarse.** The Pose model gives only wrist, index, pinky and thumb points. Finger-level positioning needs MediaPipe Hand Landmarker, which is not added, to avoid extra scope.
6. **Skull rotation needs both ears visible.** Otherwise it shows "Not measured" (+ uncertainty points).
7. **Movement thresholds** are a % of a body reference length, so they are sensitive to distance from the camera and to model jitter.
8. **Phone access:** the camera works only on `localhost` or HTTPS. A LAN address like `http://192.168.x.x:8000` will be blocked.
9. **Fonts:** Archivo loads from Google Fonts. Offline, the system font is used instead, which is purely cosmetic.
10. **Needs internet the first time** for MediaPipe (jsDelivr) and the model (Google storage). After that, the browser cache usually serves them.

---

## 5. How to run

**Requirements:** Python 3 (or any static file server), Chrome or Edge (latest), a webcam, and internet for the first load.

```bash
cd r-safe
python3 -m http.server 8000
```
- **Dashboard (Phase 2):** http://localhost:8000/dashboard.html
- Phase 1 engine test page: http://localhost:8000/ (or `/index.html`)

Do **not** open the HTML files by double-clicking (`file://`). ES modules and camera access will not work that way.

**On a phone:** deploy the `r-safe` folder to an HTTPS host. Either drag and drop it at https://app.netlify.com/drop, or push it to GitHub Pages. Then open `<your-url>/dashboard.html`.

**Logic tests (no browser needed):**
```bash
cd r-safe
node tests/logic.test.mjs
```

---

## 6. Manual test checklist (to run first, with a real webcam)

Record pass/fail for each and update section 4.4.

1. Open `/dashboard.html` and click **Start camera**, then allow access.
   - Expected: the status shows "Live", the processor shows GPU or CPU, and the frame rate is above 0.
2. **Chest:** stand 1.5–2 m away, facing the camera, with shoulders and hips visible.
   - Expected: a skeleton, a shoulder line, a trunk line and a score appear.
3. Raise your **left** shoulder.
   - Expected: Shoulder alignment turns amber or red, and the advice names the **patient's left** shoulder.
   - The "L" marker is on the same side of the screen as your left shoulder.
4. Lean sideways: Body tilt is flagged. Step sideways: Centring advice tells you to move to your left or right correctly.
5. Sway or shift your weight: Movement is flagged. Stand still: "Still for X s" counts up.
6. Step out of view.
   - Expected: the banner says "No person detected" and the score shows "—" / Cannot assess.
7. Cover one shoulder.
   - Expected: "Not visible: right shoulder" (or left), and no score.
8. **Skull:** face the camera, then tilt your head (Head tilt) and turn it (Head rotation). Check the left/right wording.
9. **Hand:** raise one hand, palm to the camera, with the elbow in view. Bend the wrist (Wrist alignment), then turn the hand edge-on (Hand rotation).
10. Switch exams while live: the panels update without errors.
11. Click **Stop camera**: the camera light goes off.
12. Block camera permission and reload: a clear error message appears.
13. Load offline with a hard refresh: "Pose model could not load", and the camera is released.
14. Check the browser console: no uncaught errors during 2+ minutes of live use.

Write down the observed resting movement % and the typical values while standing straight. These are the starting data for tuning thresholds.

---

## 7. Exact next steps

**Before Phase 3 (do first):**
1. Run the section 6 checklist on a real laptop webcam and record the results here.
2. If a check misfires, tune its numbers **only in `js/exams.js`**: thresholds and weights. Don't change the analysis code just to make results look better.
3. Optional small additions if time allows: a "patient facing / back to camera" toggle (it flips the left/right wording), and showing each exam's tips in the empty state.

**Phase 3 (DONE, see section 9; original plan kept below for reference):**
- PDF / printable preparation report. Generate it locally (e.g. `window.print()` with a print stylesheet, or one small client-side library), with no server.
  - It should contain: the exam, a timestamp, each check's value and status, the score with its breakdown, the recommendations shown, and the disclaimer.
  - **It should not contain patient video or images** unless this is explicitly decided and consented to.
  - Read data from `analyzer.analyse()` / `computeRisk()` / `buildRecommendations()` outputs; there is no need to change those modules.

**Rules for future phases:**
- Do not rewrite `js/config.js`, `camera.js`, `poseModel.js`, `landmarks.js`, `detector.js`, `engine.js`, `analysis.js`, `risk.js` or `exams.js` unless a specific bug needs it. Record any change in this document.
- Keep the status lines honest. Mark something as tested only when it was actually run.

---

## 8. Data flow (for orientation)

```
webcam ──► camera.js ──► <video>
                            │
config.js ─► poseModel.js ──┤  (MediaPipe PoseLandmarker, VIDEO mode, local)
                            ▼
                      detector.js  ── per frame ──► result {landmarks[33], status, fps…}
                            │                         (engine.js wires the above)
                            ▼
dashboard.js ──► analysis.js (exams.js limits) ──► metrics + overlay guides
             └─► risk.js ──► score 0–100 + recommendations ──► UI
```

---

## 9. Phase 3 – Smart assessment and report generation

### 9.1 What was added
1. **Session recorder** (`js/session.js`). `SessionRecorder.record(result, analysis, exam)` is called once per frame (before the UI throttle) with the same analysis object the dashboard uses. It keeps only numbers and short text. **No video, images or patient identity are stored.** It records:
   - frame counts: total, person detected, no person, required landmark missing, fully assessed
   - assessed time (gaps longer than 0.5 s between frames are not counted)
   - per-check statistics: samples, sum, min, max, counts of ok / warn / fail / not measured, last flagged advice
   - per-landmark visibility: frames, visible frames, summed visibility, required flag
   - live risk score: average, lowest and highest
   - longest continuous still period
   - a **snapshot of the last fully assessed frame** (metrics, risk contributions, recommendations)
2. **Readiness gate.** `readiness()` allows a report only after **5 s and 60 frames of fully assessed data** (`MIN_ASSESSED_SECONDS`, `MIN_ASSESSED_FRAMES`). Both are demonstration values. If nothing was assessed, `buildReport()` throws and the Generate button stays disabled. Frames with no person, or with a required landmark missing, do not count.
3. **Report builder** (`js/report.js`). `buildReport(data, exam, {delegate})` returns a plain object. `renderReportHtml(report)` returns the HTML. The builder only reorganises numbers produced by `analysis.js`, `risk.js` and `exams.js`. It never estimates a value; anything unavailable is shown as **Not Measured**.
4. **Report content** (in order):
   - header: R-SAFE, "Prevent Before Exposure", exam, generated time, assessed time, frames, processor, "Patient identification: Not recorded"
   - summary: demonstration score, band chip, counts, and a callout: "Demonstration score, not a clinical risk prediction"
   - **Posture analysis**: latest, session average, worst value, time within limit, status, and the limits taken from `exams.js`
   - **Landmark visibility**: average visibility and share of frames visible. Report-only grading: green at 90% or more, amber at 60% or more, red below (`VISIBILITY_LIMITS` in `report.js`). The hand exam shows the side used most.
   - **Movement assessment**: latest, average, peak, share of time within limit, longest still period
   - **Detected issues**: current problems, problems that recurred during the session (flagged in 20% of measured frames or more) even if fine now, checks that were Not Measured with the reason, and data-quality notes (no person or missing required landmark in 10% of frames or more)
   - **Risk score calculation**: weight × factor × points per check, the sum and the rounded score, the bands, and the session average / range for context. The reported score is the **latest assessed frame's** score, so it matches `computeRisk()` on that frame.
   - **Corrective recommendations**: the live advice for the latest frame, plus advice for recurring problems ("Earlier in this session: …"), plus one standard line that the radiographer confirms position visually
   - **Disclaimer**: "This is a demonstration prototype and is not clinically validated." (shown twice)
5. **UI** (`dashboard.html`, `css/dashboard.css`, `js/dashboard.js`):
   - an **Assessment report** panel under Recommendations with a progress bar and **Generate report / Preview / Download PDF / Print**
   - Generate builds a snapshot and opens the preview dialog. Preview, Download PDF and Print stay disabled until a report exists.
   - the preview dialog has Download PDF, Print and Close; it is full-screen on phones
   - the report is also written into a hidden `#reportPrint` element; the print stylesheet shows only that
6. **PDF approach:** no library. **Download PDF and Print both open the browser's print dialog** (`window.print()`). For a PDF, choose **Save as PDF** as the destination. The page title is set to a suggested file name such as `R-SAFE_Chest_2026-11-26_1432` while printing, then restored. Reason: no dependency, works offline, and the output is real text rather than an image.
7. **Report stylesheet** (`css/report.css`): light "paper" layout with green / amber / red chips that always carry a text label. Tables turn into labelled blocks on screens of 640 px or less. A4 page margins and page-break rules are set for print.
8. **Session rules:**
   - Start camera begins a new session and clears any generated report.
   - Switching exam starts a new session, so a report never mixes exams. Clicking the already-selected exam changes nothing.
   - Stop camera keeps the recorded data, so a report can still be generated afterwards.
   - A generated report is a snapshot. Press Generate again to include newer data.
9. Small wording change: the header sub-title now reads "Prevent Before Exposure".

### 9.2 Files
| File | Status |
|---|---|
| `js/session.js` | New |
| `js/report.js` | New |
| `css/report.css` | New |
| `tests/report.test.mjs` | New |
| `dashboard.html` | Modified: report stylesheet link, report panel, preview dialog, print root, sub-title |
| `css/dashboard.css` | Modified: appended a "Phase 3" section only |
| `js/dashboard.js` | Modified: imports, recorder wiring, report panel, dialog, print. `window.rsafe` now also exposes `recorder`, `report` and `refreshReportPanel`. |
| All other files | **Unchanged** (checked against the Phase 2 package): `config.js`, `camera.js`, `poseModel.js`, `landmarks.js`, `detector.js`, `engine.js`, `analysis.js`, `risk.js`, `exams.js`, `index.html`, `test.css`, `test-harness.js`, `tests/logic.test.mjs` |

### 9.3 Phase 3 verification: what was actually run
| Test | Result |
|---|---|
| `node --check` on all JS modules | Passed |
| `node tests/logic.test.mjs` (Phase 2, 25 checks) | Passed, unchanged |
| `node tests/report.test.mjs` (51 checks, hand-made landmark data through the real analyser): readiness gate (empty, no person, missing landmark, too short, time gap), report matches `computeRisk()`, Not Measured everywhere for missing hips and missing ears, left/right wording in issues and advice, recurring problems, data-quality note, movement, hand side and required landmarks, exam change resets the record, wrong-exam report refused, number formatting, HTML contains all sections and the disclaimer, markup is escaped, no video or image elements | All passed |
| Headless Chromium, desktop 1440×900 and Pixel-sized 390×844, using hand-made frames pushed into the recorder: buttons disabled at start, "collecting" at 20 frames, ready at 220 frames, Generate opens the preview, Preview/PDF/Print enable, exam switch clears the report, no page errors, no horizontal overflow | Passed |
| Headless Chromium `page.pdf()` with print media: 3 A4 pages, text inside 12 mm margins, dashboard hidden, status chips and tables readable | Passed (reviewed visually) |
| **Live webcam through to a generated report on a real person** | **NOT RUN** (no camera or internet in the build environment) |
| The browser's own print dialog and Save as PDF on Chrome / Edge / phone browsers | **NOT RUN.** Only Chromium's print-media rendering was checked. |

**Bugs found and fixed during Phase 3 testing:**
- The margin reset `.rp p {margin:0}` outranked the callout's own padding. It is now zero-specificity (`:where()`).
- `@page` was inside `@media print`, which is invalid. It is now top-level.
- Landmark visibility was labelled "Out of limit". It now reads Good / Partial / Low.
- The report panel said "Waiting for a person…" before the camera started. It now says to start the camera.

### 9.4 Manual test checklist (real webcam)
1. Open `/dashboard.html`: the Generate report button is disabled and the panel asks you to start the camera.
2. Start the camera, stand correctly for **Chest**. The progress bar fills; after about 5 s the status says "Ready" and Generate enables.
3. Click **Generate report**. Check the preview against the live panel: the exam name, score, each check's latest value and status, and the left/right wording all match what the dashboard showed.
4. Raise one shoulder and lean for a few seconds, then stand straight and generate again. The leaning should appear under "Detected issues" as recurring, with "Earlier in this session" advice.
5. Cover one shoulder: the readiness bar stops advancing. Step out of view: the report is not newly generated from empty data.
6. **Download PDF**: the print dialog opens with a suggested name `R-SAFE_Chest_…`. Choose Save as PDF, then open the file: no dashboard, no cut-off tables, the disclaimer is present.
7. **Print**: same dialog; check the page breaks do not split a table row.
8. Repeat for **Hand** and **Skull**.
9. Open the dashboard on a phone over HTTPS: the preview fits the screen and the tables read as labelled blocks.
10. Switch exam: the report and its buttons reset. Stop camera: the data stays and Generate still works.

### 9.5 Known issues and limitations (Phase 3)
1. The score in the report is the latest assessed frame's score, not an average. It can differ from the session average shown for context. This is deliberate, so the breakdown table adds up exactly.
2. The readiness minimum (5 s, 60 frames), the recurring-issue share (20%), the data-quality share (10%) and the visibility grading (90% / 60%) are demonstration values. Tune them in `session.js` and `report.js`.
3. "Download PDF" and "Print" are the same browser print dialog. On some phones, Save as PDF is under Share or Print.
4. Browsers add their own header and footer (date, URL) to printed pages unless "Headers and footers" is switched off in the print dialog.
5. There is no patient identification field. Adding one would need a decision on consent and storage.
6. The reported "Processor" is Not Measured if the report is generated before the engine has reported GPU or CPU.
7. Report text is English only.
8. The report holds no images. Adding a snapshot of the patient would need explicit consent handling.

### 9.6 Suggested next steps
1. Run the section 9.4 checklist on the real laptop and record the results here.
2. Add the optional "patient facing / back to camera" toggle from section 7, because it flips left/right wording in both the dashboard and the report.
3. Optional: a patient or case reference field that is typed by the operator and printed on the report only (not stored).


---

## 10. Phase 4 – Bug fix, restoration and final integration (26 November 2026)

### 10.1 Folder structure (complete)
```
r-safe/
├── index.html              Launcher (Phase 4). Big link to the dashboard + a file-integrity check of all 18 project files.
├── engine-test.html        Phase 1 engine test page. Byte-identical to the original Phase 1 index.html (restored under this name).
├── dashboard.html          MAIN APPLICATION (Phase 2 dashboard + Phase 3 report + Phase 4 additions)
├── start-r-safe.bat        Windows launcher: starts the local server and opens the dashboard (not tested on Windows by me)
├── README.md               Phase 1 readme (structure list updated)
├── PROJECT_HANDOVER.md     This document
├── css/
│   ├── dashboard.css       Dashboard styles. Phase 4 section appended at the end.
│   ├── report.css          Report / print styles (Phase 3, unchanged)
│   └── test.css            Phase 1 test page styles (unchanged)
├── js/
│   ├── config.js  camera.js  poseModel.js  landmarks.js  detector.js  engine.js   Phase 1 engine (unchanged)
│   ├── exams.js  analysis.js  risk.js                                              Phase 2 analysis (unchanged)
│   ├── session.js  report.js                                                       Phase 3 report (unchanged)
│   ├── dashboard.js        UI controller (modified in Phase 4)
│   └── test-harness.js     Phase 1 test page logic (unchanged)
└── tests/
    ├── logic.test.mjs      Phase 2 logic tests (unchanged)
    ├── report.test.mjs     Phase 3 logic tests (unchanged)
    ├── check-files.mjs     NEW: file / import / export / element-id integrity check (Node)
    └── dashboard.e2e.py    NEW: browser tests with Playwright (optional, needs Python + Playwright)
```
A full copy of the project as received (Phase 3) was made before any change and is delivered separately as `r-safe-BACKUP-phase3-original.zip` (not part of the project ZIP).

### 10.2 Status of each phase (honest)
| Phase | Status |
|---|---|
| Phase 1 engine | Unchanged. Owner confirmed it working on a real Windows laptop in Phase 2. |
| Phase 2 dashboard/analysis | Code unchanged (`analysis.js`, `risk.js`, `exams.js`, engine). Owner confirmed it working on a real laptop. After Phase 4, **all dashboard controls are verified working in real Chromium** (exam buttons, keyboard, Start/Stop/Try again flow); the live camera + real detection itself is NOT re-verified by me. |
| Phase 3 report | Code unchanged (`session.js`, `report.js`, `report.css`). Generate / Preview / Print / Download PDF verified in real Chromium using hand-made frames. Not verified with a live webcam. |

### 10.3 The Phase 3 bug: exact description and root cause
**Symptom reported:** after Phase 3, Start camera, Chest/Hand/Skull and every other dashboard button did nothing, with no visible error.

**What I could and could not establish**
- The supplied `r-safe-phase3.zip` **does contain `dashboard.html`** and, in real headless Chromium, **its buttons all work** (exam switching, Start camera). So the zip as delivered is not itself dead. The reporter's local folder differed from the zip: it had `engine-test.html` (which is not in the zip) and no `dashboard.html`. **I cannot see that folder, so I cannot prove which file was wrong there.**
- **Demonstrated mechanism (reproduced):** in Phase 3, `js/dashboard.js` imported `session.js` and `report.js` with **static `import` statements** next to the Phase 2 code. An ES-module graph is all-or-nothing: if *any* imported file fails to load (missing, 404, wrong or stale copy, opened as `file://`), **the whole module never runs**. No event listeners are attached, so every button is dead, and nothing is shown on the page. I reproduced this exactly by deleting only `js/report.js`: Chest/Hand/Skull and Start camera all stopped responding, silently.
- **Most probable trigger in the local folder:** an incomplete or mixed file set (a Phase 3 `dashboard.js` with a missing/older Phase 3 file, or a missing `dashboard.html`/`js` file). This is an inference from the symptoms and the reproduced mechanism, not something I observed on that machine.
- Not the cause (checked): CSS overlay (the report dialog only displays when `[open]`), DOM id mismatches (all ids used by `dashboard.js` exist), import/export name mismatches, script order, syntax errors.

**Design flaw fixed:** Phase 2 (the core product) depended on Phase 3 (an add-on), and failed silently.

### 10.4 Fixes implemented
1. **Report modules are now optional** (`js/dashboard.js`). `session.js` and `report.js` are loaded with dynamic `import()` after the dashboard has started. If they fail, only the report panel is disabled, with a message naming the two files; exam buttons, camera, detection, skeleton, analysis, score and recommendations keep working. A small `NullRecorder` stands in until the real recorder loads. `window.rsafe.recorder` is now a getter.
2. **Boot self-check** (`dashboard.html`, small classic script). If the dashboard script does not start within 4 s (or its `<script>` errors), a red banner lists every missing file, or says it was opened as `file://`, or points to the console. It hides itself if the dashboard starts late.
3. **`index.html` launcher + `engine-test.html`.** The Phase 1 page is preserved byte-for-byte as `engine-test.html`. `index.html` now links to the dashboard and checks that all 18 project files are reachable.
4. **Phase 4 improvements (small, premium look kept):**
   - **Restart camera** button (visible while live): releases the camera and starts it again, keeping the recorded session.
   - **Camera lost recovery:** if the camera is unplugged or taken by another app, the dashboard stops cleanly, shows the reason and offers "Try again".
   - **Loading indicator** (spinner) while the camera and pose model start or restart.
   - **Smooth exam switching:** soft fade of the exam header; re-clicking the selected exam does nothing.
   - **Consistent status colours** for the engine dot/text (idle grey, busy amber, live green, error red).
   - **About / Project innovation section** (problem, innovation, privacy, honest limitations) linked from the top note.
   - **Judge demonstration guide** (7 steps, about 2 minutes), a collapsible block at the bottom of the page.
   - Responsive tweaks for the top-bar buttons; the About section is hidden when printing.
5. **`tests/check-files.mjs`:** would have caught the missing-file class of problem immediately. **`start-r-safe.bat`:** one-click start on Windows.

### 10.5 Files modified and created
| File | Change |
|---|---|
| `js/dashboard.js` | Modified: optional Phase 3 loading, restart, camera-lost recovery, exam fade, boot flag |
| `dashboard.html` | Modified: Restart button, About section, judge guide, boot banner + self-check script, top-note link |
| `css/dashboard.css` | Modified: Phase 4 section **appended** (nothing earlier edited) |
| `index.html` | Modified: now a launcher (original preserved as `engine-test.html` and in the backup) |
| `engine-test.html` | New (copy of the original Phase 1 `index.html`) |
| `start-r-safe.bat` | New |
| `tests/check-files.mjs`, `tests/dashboard.e2e.py` | New |
| `README.md` | Modified: file list lines |
| `PROJECT_HANDOVER.md` | Modified: this section and the status table |
| **Unchanged, byte-identical to Phase 3** | `config.js camera.js poseModel.js landmarks.js detector.js engine.js exams.js analysis.js risk.js session.js report.js test-harness.js`, `report.css`, `test.css`, both Node test files |

No file or folder was deleted or renamed.

### 10.6 Test results (Phase 4)
**Labels:** REAL = real Chromium running the real page code. SIMULATED = hand-made data or a faked browser API. NOT RUN = could not be done.

| Test | Result |
|---|---|
| `node --check` on all JS and test modules | **Passed** |
| `node tests/check-files.mjs` (HTML refs, 92 import/export/id checks) | **Passed** |
| `node tests/logic.test.mjs` (Phase 2 logic, 25 checks) | **Passed** |
| `node tests/report.test.mjs` (Phase 3 logic, 51 checks) | **Passed** |
| `python tests/dashboard.e2e.py`: 36 browser checks | **36 passed, 0 failed** (details below) |
| Dashboard loads with no uncaught JS errors; boot flag set; banner hidden; report modules loaded; report buttons disabled before data | Passed, REAL |
| Chest / Hand / Skull buttons switch the exam; arrow keys switch; landmark list matches each exam | Passed, REAL |
| Start camera with Chromium's fake camera device, no internet: clear "Pose model could not load" message, camera released, "Try again" | Passed, REAL (fake camera, **offline**) |
| Camera permission denied: clear message with the fix, "Try again" | Passed, **SIMULATED** (`getUserMedia` rejected) |
| Report: disabled at 20 frames, enabled at 220; Generate opens preview with exam, posture section and disclaimer; Preview re-opens; Preview/PDF/Print enable; exam switch clears the report | Passed, **SIMULATED data** through the real UI and recorder |
| Download PDF and Print both call `window.print()` (stubbed) | Passed, REAL click |
| Print-media rendering produces a valid PDF of the report | Passed, REAL Chromium (`page.pdf`) |
| Restart camera: shows loading state, calls stop() then start(), hides buttons | Passed, **SIMULATED** (engine stubbed, since live state needs the model) |
| Responsive: no horizontal overflow at 1440 px and 390 px; top-bar buttons inside the viewport | Passed, REAL |
| **Regression:** `report.js` deleted: exam buttons and Start camera still work, report says "unavailable" and stays disabled | Passed, REAL (this is the Phase 3 failure) |
| **Regression:** `risk.js` (core) deleted: a visible banner names the file | Passed, REAL |
| Opened as `file://`: a visible banner explains how to run it | Passed, REAL |
| Launcher finds all 18 files; `engine-test.html` loads; About section and 7-step judge guide present | Passed, REAL |
| Screenshots reviewed: desktop full page, mobile, launcher | Done |
| **Real MediaPipe library + WASM loaded through the project's own loader** (npm copy of the pinned 0.10.14 served to the page) | Passed, REAL |
| **Real pose model download, GPU/CPU delegate, real pose inference, skeleton, measurement lines, score and recommendations from live frames** | **NOT RUN.** The official model file is only reachable from the internet (storage.googleapis.com); a substitute model built from the old pip package was rejected by MediaPipe (missing metadata), which is a limitation of that substitute, not of R-SAFE. |
| **Real webcam with a real person** | **NOT RUN.** I make no claim that the live camera works. Phase 2 live operation was confirmed by the project owner on a real laptop; it needs re-confirming after this update (checklist 10.8). |
| Browser's own print dialog / Save as PDF on Chrome, Edge, phones; Windows-specific behaviour; `start-r-safe.bat` | **NOT RUN** |
| Report generated from a real live session | **NOT RUN** |

**Bug found by my own tests during Phase 4:** a string replacement that was meant to register the Restart button silently did not apply, which left `el.restartBtn` undefined and broke dashboard startup. The e2e suite caught it immediately; it is fixed and now covered by the regression checks. (The same suite also showed two mistakes in my own test code, which were corrected; they were not app bugs.)

### 10.7 How to run on Windows
Requirements: Python 3 (python.org; tick "Add python.exe to PATH"), Chrome or Edge, a webcam, internet for the first load (MediaPipe library and model are downloaded from jsDelivr and Google).

```
cd C:\path\to\r-safe
python -m http.server 8000
```
(if `python` is not recognised: `py -m http.server 8000`)

Then open **http://localhost:8000/dashboard.html** in Chrome or Edge. The launcher with the file check is at **http://localhost:8000/**. Or double-click `start-r-safe.bat`.
Never double-click `dashboard.html` (`file://`): the camera and ES modules do not work that way; the page now says so.
After replacing files, press **Ctrl+F5** to bypass the browser cache.

Checks (optional): `node tests\check-files.mjs`, `node tests\logic.test.mjs`, `node tests\report.test.mjs`. Browser tests: `pip install playwright`, `playwright install chromium`, `python tests\dashboard.e2e.py`.

**If the dashboard looks dead:** open http://localhost:8000/ and read the file check, or read the red banner on the dashboard; it names missing files. Make sure the folder contains `dashboard.html`, `css\` and `js\` exactly as in 10.1.

### 10.8 Exact next steps
1. On the real laptop, run the section 6 checklist (Phase 2) and the section 9.4 checklist (report) and record the results here. This is the only way to confirm the live camera path after this update.
2. If the dashboard is still dead on that machine, open `http://localhost:8000/` (file check) and send the banner text plus the F12 Console error.
3. Optional: "patient facing / back to camera" toggle (flips left/right wording); optional operator-typed case reference on the report.
4. Tune thresholds only in `js/exams.js` after real observations.

### 10.9 Known limitations (carried over and new)
All limitations in sections 4.5 and 9.5 still apply. New: the Restart/camera-lost paths were checked with stubs only; the boot self-check waits 4 s before reporting a failed start; `start-r-safe.bat` is untested on Windows.
