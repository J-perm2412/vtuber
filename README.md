# Nocturne Live2D Studio — Touma Kazusa VTuber Studio (Live2D Cubism 4/5 & 2.5D Preview)

Production-ready VTuber Studio built for **Touma Kazusa**, combining a built-in **Touma Kazusa 2.5D Preview** (`PixiJS v8` 18-layer deformable mesh rig) with the **official Live2D Cubism 4/5 Core WebAssembly runtime** (`untitled-pixi-live2d-engine` + `live2dcubismcore.min.js`), **MediaPipe FaceLandmarker** (52 ARKit blendshapes + One-Euro smoothing), **Audio Mic Lip-Sync**, **OBS Browser Source controls**, and a lossless 18-layer Python PSD/PNG export pipeline.

---

## 1. Quick Start (Local Machine)

```bash
git pull
cd app
npm install        # on Windows PowerShell if scripts are blocked: npm.cmd install
npm run dev        # or: npm.cmd run dev
```

Open `http://localhost:5173/` in Chrome/Edge — the studio boots directly into **Touma Kazusa (2.5D Preview)** with animated Demo Mode, Cursor Look-At, 5 VN expression hotkeys (`1`–`5`), and 5 one-shot motions.

- **OBS Browser Source (Transparent, HUD hidden):**
  `http://localhost:5173/?bg=transparent&hud=0` (recommended `1920×1080`, `60 fps`).
- **OBS Chroma Key (`#00FF00`):**
  `http://localhost:5173/?bg=chroma&hud=0`
- **Local Kazusa Live2D Cubism 4/5 Export:**
  `http://localhost:5173/?model=kazusa_live2d` (once `Kazusa.model3.json` is placed in `app/public/live2d/models/Kazusa/`).
- **Deterministic Debug Poses:**
  `http://localhost:5173/?debug=1&pose=neutral|yaw_left|yaw_right|pitch_up|blink|mouth_open&hud=0`

---

## 2. 5-Minute Live2D Cubism Editor Workflow (Upgrade Kazusa to Full `.moc3`)

The repository already includes a clean 18-layer grouped PSD ready for Live2D Cubism Editor: **`assets/exports/character_live2d_ready.psd`**.

1. **Open PSD:** Launch **Live2D Cubism Editor Free** and open `assets/exports/character_live2d_ready.psd`.
2. **Apply Template:** Click **`File → Apply Template`** (or rig parameters & physics directly) to auto-bind head XY/Z, eye blink/gaze, mouth forms, and hair physics.
3. **Export `.moc3`:** Click **`File → Export For Runtime → Export as moc3 file`** to generate `Kazusa.model3.json`, `Kazusa.moc3`, and texture atlas PNGs.
4. **Load in Nocturne Studio (Zero Restart):**
   - **Drag & Drop:** Drag the exported folder or `.zip` archive anywhere onto the browser window (or click **Import Kazusa Live2D** in the Inspector) — the studio immediately hot-switches to the **official Live2D Cubism 4/5 Web SDK** (`Live2D Cubism 4 Active`).
   - **Or Local Path:** Copy the exported files into `app/public/live2d/models/Kazusa/Kazusa.model3.json` and click **Load Local Kazusa `.moc3`** (or open `?model=kazusa_live2d`).

For the full bilingual (English + Tiếng Việt) step-by-step guide, see **[`docs/LIVE2D_CUBISM_GUIDE.md`](docs/LIVE2D_CUBISM_GUIDE.md)**.

---

## 3. Architecture & Features

1. **Touma Kazusa Default 2.5D Preview (`app/src/rig25d/`) & Lossless Pipeline (`pipeline/`)**
   - Strictly uses **real artwork pixels** (zero procedural character drawing) with a **Neutral Pixel Fidelity Gate (`SSIM >= 0.98`)**.
   - 18-layer PixiJS v8 triangulated mesh rig with Verlet hair/sidelock physics, vowel A/I/U/E/O lip-sync, 5 VN expressions, and 5 one-shot motions (`Nod & Greet`, `Shy Head Tilt`, `Happy Bounce`, `Gentle Sigh`, `Look Around`).
   - `python3 -m pipeline.run_all --mode <auto|psd|expressions|minimal_cut>` builds `assets/exports/character_live2d_ready.psd` and `assets/exports/inochi_template.json`.

2. **Real Live2D Cubism 4/5 Web SDK (`app/src/live2d/`)**
   - Bundles the official Cubism Core WebAssembly runtime (`app/public/live2d/live2dcubismcore.min.js`) integrated with **PixiJS v8** via `untitled-pixi-live2d-engine/cubism`, `@pixi/sound`, and `jszip`.
   - Drag-and-drop **any `.zip` archive or `.model3.json` folder** to run full Live2D Cubism 4/5 deformers, `.physics3.json` hair/cloth physics, native `.motion3.json` motions, `.exp3.json` expressions, and hit-area tap reactions.

3. **Real-Time Tracking, OBS Controls & Debug API (`app/src/`)**
   - **Tracking Modes:** Webcam (`MediaPipe FaceLandmarker` + One-Euro Filter), Demo Mode (conversational lip-sync + Cursor Look-At), Pose Lab sliders, and Audio Mic Lip-Sync.
   - **OBS Ready:** One-click `Transparent`, `Chroma Key #00FF00`, and `Midnight Piano VFX` backdrops; hotkeys **`H`** (hide/show HUD) and **`1`–`5`** (`Calm`, `Gentle Smile`, `Blush`, `Melancholic`, `Surprised`).
   - **Automation Hook:** `window.__VTUBER_DEBUG__` (`setPose`, `switchModel`, `playMotion`, `setExpression`, `setBackground`, `setHudVisible`, `setCamera`, `getState`).

---

## 4. Verification & Asset Pipeline

```bash
# Verify frontend TypeScript, unit tests, and production bundle
cd app && npx tsc --noEmit && npm test && npm run build

# Optional: rebuild Kazusa 18-layer PSD & 2.5D assets
bash setup.sh
.venv/bin/python -m pipeline.run_all --mode auto
.venv/bin/pytest pipeline/test_pipeline.py -v
```

---

## 5. Repository Structure
```text
.
├── app/
│   ├── public/
│   │   ├── character/                  # Touma Kazusa 18-layer PNGs + bindings.json (default)
│   │   └── live2d/
│   │       ├── live2dcubismcore.min.js # Official Live2D Cubism 4/5 Core WebAssembly runtime
│   │       └── models/                 # Place exported Kazusa/Kazusa.model3.json here (or drag-and-drop)
│   └── src/
│       ├── live2d/                     # Live2DCubismStage, paramMapper, zipModelLoader, tests
│       ├── rig25d/                     # Touma Kazusa 2.5D Preview PixiJS v8 mesh rig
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
    ├── screenshots/                    # Playwright QA captures across all debug poses
    └── QA_REPORT.md                    # Full visual & functional QA report
```
