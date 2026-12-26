# Nocturne Live2D Studio — Real Live2D Cubism 4/5 Web SDK & 2.5D Fallback VTuber Studio

Production-ready VTuber Studio powered by the **official Live2D Cubism 4/5 Core WebAssembly runtime** (`PixiJS v8` + `untitled-pixi-live2d-engine`), **MediaPipe FaceLandmarker** (52 ARKit blendshapes + One-Euro smoothing), **Audio Mic Lip-Sync**, **OBS Browser Source controls**, and a built-in **Kazusa 2.5D Fallback** engine backed by a lossless 18-layer Python PSD/PNG pipeline.

---

## 1. Architecture & Features

1. **Real Live2D Cubism 4/5 Engine (`app/src/live2d/`) — Default Engine**
   - Runs the official Cubism Core WebAssembly runtime (`app/public/live2d/live2dcubismcore.min.js`) integrated with **PixiJS v8** via `untitled-pixi-live2d-engine/cubism`, `@pixi/sound`, and `jszip`.
   - **100% Offline Built-In Live2D Models (`app/public/live2d/models/`):**
     - **Hiyori (Live2D Cubism 4 — Default):** 134 drawables, 70 parameters, native `.physics3.json` hair/ribbon/skirt physics, pose, and 10 motions (`Idle`, `TapBody`).
     - **Haru (Live2D Cubism 4):** 84 drawables, 42 parameters, native physics, 8 expressions (`F01`–`F08`), and 6 motions with audio.
   - **Drag-and-Drop ANY Live2D Model:** Drop any **`.zip` archive** (extracted in-browser via `JSZip`) or **`.model3.json` model folder** (from BOOTH, VTube Studio, Live2D Cubism Editor, etc.) directly onto the viewport to load immediately.
   - **Native Live2D Physics, Expressions & Hit Areas:** Tracking parameters (`ParamAngleX/Y/Z`, `ParamEyeL/ROpen`, `ParamEyeBallX/Y`, `ParamMouthOpenY/Form`, `ParamBodyAngleX/Y/Z`, `ParamBreath`) are written before Cubism evaluates `.physics3.json`, plus click/tap hit-area motions (`TapBody`) and dynamic `.exp3.json` / `.motion3.json` triggers in the Emotions tab.

2. **Kazusa 2.5D Fallback Engine (`app/src/rig25d/`) & Lossless Asset Pipeline (`pipeline/`)**
   - Switchable anytime from the **Avatar Model** selector (`Kazusa (2.5D Fallback)` or `?model=kazusa_25d`).
   - Strictly uses **real artwork pixels** (zero procedural character drawing) with a **Neutral Pixel Fidelity Gate (`SSIM = 0.99597 >= 0.98`)**.
   - `python3 -m pipeline.run_all --mode <auto|psd|expressions|minimal_cut>` exports a clean 18-layer grouped **`assets/exports/character_live2d_ready.psd`** (ready to import into Live2D Cubism Editor) and `assets/exports/inochi_template.json`.
   - See **[`docs/LIVE2D_CUBISM_GUIDE.md`](docs/LIVE2D_CUBISM_GUIDE.md)** (English + Tiếng Việt) for step-by-step instructions to rig & export Kazusa from `assets/exports/character_live2d_ready.psd` into a native `.moc3` / `.model3.json` Live2D package and drop it right into the Studio.

3. **Real-Time Tracking, OBS Controls & Debug API (`app/src/`)**
   - **Tracking Modes:** Webcam (`MediaPipe FaceLandmarker` + One-Euro Filter), Demo Mode (conversational lip-sync + Cursor Look-At), Pose Lab sliders, and Audio Mic Lip-Sync.
   - **OBS Ready:** One-click `Transparent`, `Chroma Key #00FF00`, and `Midnight Piano VFX` backdrops; hotkeys **`H`** (hide/show HUD) and **`1`–`5`** (`Calm`, `Gentle Smile`, `Blush`, `Melancholic`, `Surprised`).
   - **Automation Hook:** `window.__VTUBER_DEBUG__` (`setPose`, `switchModel`, `playMotion`, `setExpression`, `setBackground`, `setHudVisible`, `setCamera`, `getState`).

---

## 2. Quick Start (Local Machine)

### Run the Live2D VTuber Studio Web App
```bash
cd app
npm install        # on Windows PowerShell if scripts are blocked: npm.cmd install
npm run dev        # or: npm.cmd run dev
```
Open `http://localhost:5173/` in Chrome/Edge (boots directly into **Hiyori — Live2D Cubism 4**).

- **Select Model via URL:**
  `http://localhost:5173/?model=hiyori` | `?model=haru` | `?model=kazusa_25d`
- **OBS Browser Source (Transparent, HUD hidden):**
  `http://localhost:5173/?bg=transparent&hud=0` (recommended `1920×1080`, `60 fps`).
- **OBS Chroma Key (`#00FF00`):**
  `http://localhost:5173/?bg=chroma&hud=0`
- **Deterministic Debug Poses:**
  `http://localhost:5173/?debug=1&pose=neutral|yaw_left|yaw_right|pitch_up|blink|mouth_open&hud=0`

### Run Verification & Asset Pipeline
```bash
# Verify frontend TypeScript, 60 unit tests, and production bundle
cd app && npx tsc --noEmit && npm test && npm run build

# Optional: rebuild Kazusa 18-layer PSD & 2.5D fallback assets
bash setup.sh
.venv/bin/python -m pipeline.run_all --mode auto
.venv/bin/pytest pipeline/test_pipeline.py -v
```

---

## 3. Importing Custom Live2D Models (or Exporting Kazusa to `.moc3`)

- **Any `.zip` or `.model3.json` folder:** Drag and drop onto the Studio canvas (or click **Import Live2D .zip / .model3.json** in the top bar / Tracking tab).
- **Turn `assets/exports/character_live2d_ready.psd` into a native Live2D `.moc3` model:** Follow the complete bilingual guide in [`docs/LIVE2D_CUBISM_GUIDE.md`](docs/LIVE2D_CUBISM_GUIDE.md).

---

## 4. Repository Structure
```text
.
├── app/
│   ├── public/live2d/
│   │   ├── live2dcubismcore.min.js     # Official Live2D Cubism 4/5 Core WebAssembly runtime
│   │   └── models/
│   │       ├── Hiyori/                 # Built-in Cubism 4 model (default)
│   │       └── Haru/                   # Built-in Cubism 4 model (8 expressions + motions/audio)
│   └── src/
│       ├── live2d/                     # Live2DCubismStage, paramMapper, zipModelLoader, tests
│       ├── rig25d/                     # Kazusa 2.5D Fallback PixiJS v8 mesh rig
│       ├── tracking/                   # MediaPipe FaceLandmarker, One-Euro filter, Demo & Audio drivers
│       └── ui/                         # TopBar, ControlPanel, DropOverlay, presets
├── docs/
│   └── LIVE2D_CUBISM_GUIDE.md          # Bilingual (EN + VI) Live2D Cubism export & custom model guide
├── assets/
│   ├── ref/                            # Reference artwork & multi-expression sprites
│   ├── layers/                         # Sliced lossless 18-layer PNGs + bindings.json
│   └── exports/
│       ├── character_live2d_ready.psd  # 18-layer grouped PSD for Live2D Cubism / Inochi Creator
│       └── inochi_template.json        # Inochi2D node tree & physics template
├── pipeline/                           # Python CLI: upscale_and_matte, slice_and_inpaint, export_psd, run_all
└── qa/
    ├── screenshots/                    # Playwright QA captures (live2d_01..07 + 2.5D fallback 01..06)
    └── QA_REPORT.md                    # Full v3.0 Live2D Cubism & v2.2 2.5D QA report
```
