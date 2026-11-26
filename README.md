# R-SAFE – AI Vision-Based X-Ray Preparation Assistant

Phase 1: the core detection engine. It uses MediaPipe Pose Landmarker and runs entirely in the browser.

## Folder structure
```
r-safe/
├── index.html            Launcher: links to the dashboard and runs a project file check (Phase 4)
├── engine-test.html      Phase 1 detection engine test page (debug only)
├── dashboard.html        Main application (Phase 2 dashboard + Phase 3 report + Phase 4)
├── css/test.css          Styles for the test page only
├── js/
│   ├── config.js         CDN URLs, model URL, thresholds (all settings in one place)
│   ├── camera.js         startCamera / stopCamera + CameraError
│   ├── poseModel.js      loadPoseModel (GPU, falls back to CPU) + ModelError
│   ├── landmarks.js      33 landmark names, normalizePose, getLandmark, findMissingLandmarks
│   ├── detector.js       PoseDetector: the real-time per-frame detection loop
│   ├── engine.js         createDetectionEngine: one API that wires the above together
│   └── test-harness.js   Test page logic (skeleton drawing + raw data readout)
└── README.md
```

## Run
ES modules and the camera both need an http(s) page. Opening the file directly (file://) will not work.

```bash
cd r-safe
python3 -m http.server 8000
```
Then open **http://localhost:8000** in Chrome or Edge, click **Start camera**, and allow camera access.

- `localhost` counts as a secure page, so the camera works on the same computer.
- **On a phone:** `http://<laptop-ip>:8000` is NOT treated as secure, so the camera will be blocked. Deploy the folder to an HTTPS host (GitHub Pages or Netlify drag-and-drop) and open that address instead.
- An internet connection is needed the first time, to download MediaPipe (~ a few MB) from jsDelivr and the model from Google storage. The video itself never leaves the browser.

## Test checklist
1. Stand 1.5–2 m from the camera with your upper body in view. Status shows **Detecting**, a skeleton appears, and the visible-landmark count is above 0.
2. Step out of view. The page shows **No person detected**.
3. Cover one shoulder. It shows up under **Missing key landmarks**.
4. Click **Stop**. The camera light turns off.
5. Block camera permission (click the lock icon in the address bar) and reload. A `PERMISSION_DENIED` message appears.
6. Disconnect from the internet and load the page with a hard refresh. A `LIBRARY_LOAD_FAILED` or `MODEL_LOAD_FAILED` message appears, and the camera is released.
7. In the browser console, run `rsafe.lastResult` to see the full result object.

## Engine API (for Phase 2)
```js
import { createDetectionEngine, CameraError, ModelError } from "./js/engine.js";
const engine = createDetectionEngine({ video, onResult, onError, onStatus });
engine.start(); engine.stop(); engine.dispose(); engine.lastResult;
```
`onResult(result)` is called once for each processed frame:
```
{ timestamp, fps, inferenceMs, frameWidth, frameHeight,
  poseDetected, status: "OK" | "PARTIAL" | "NO_POSE",
  visibleCount, missingKeyLandmarks: [...names],
  landmarks: null | [33 × { index, name, x, y, z, px, py, visibility, presence, inFrame, isVisible, world }] }
```
Coordinates are in **unmirrored** image space: x and y run 0–1, and px and py are pixels. MediaPipe's "left" means the patient's own left.

---

## Phase 3: assessment report (added)
- Dashboard: `dashboard.html`. After about 5 s of assessed data, use **Generate report**, then **Preview**, **Download PDF** or **Print** (the browser's print dialog; choose Save as PDF).
- New files: `js/session.js` (records the session), `js/report.js` (builds and renders the report), `css/report.css` (report and print styles), `tests/report.test.mjs`.
- Tests: `node tests/logic.test.mjs` and `node tests/report.test.mjs`.
- Full details, test status and limits: `PROJECT_HANDOVER.md`, section 9.
