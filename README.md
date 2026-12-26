# VTuber 2.5D Studio — Live2D-Grade Deformer Tree & Lossless Real-Artwork Pipeline

Production-ready 2.5D VTuber Studio built on **PixiJS v8 WebGL**, **MediaPipe FaceLandmarker**, and a **3-mode lossless Python slicing/inpainting pipeline** — strictly using **real artwork pixels** (zero procedural character drawing) with a **Neutral Pixel Fidelity Gate (`SSIM = 0.99637 >= 0.98`)**.

---

## 1. Architecture (4-Entity Live2D / Inochi2D Standard)

1. **Lossless Multi-Source Asset Pipeline (`pipeline/`)**
   - `python3 -m pipeline.run_all --mode <auto|psd|expressions|minimal_cut>`
   - **Mode 1 (`psd`) — External Artist / AI PSD (e.g. `shitagaki-lab/see-through`):** Drop any layered PSD at `assets/ref/character_layers.psd` and run `--mode psd` to auto-map Live2D Part IDs, bleed alpha edges, and emit `bindings.json`.
   - **Mode 2 (`expressions`) — Official Multi-Expression RGBA Sprites (Active Default):** Drop aligned RGBA sprites into `assets/ref/expressions/` (`neutral.png`, `blink.png`, `mouth_open.png`, `smile.png`, `blush.png`, `sad.png`, `surprised.png`). Preserves `neutral.png` losslessly and extracts true artist-drawn expression overlays via aligned `absdiff` + feathered masks.
   - **Mode 3 (`minimal_cut`) — Single-Sprite Fallback:** Cleanly upscales (ONNX `RealESRGAN_x4plus_anime_6B` / `realesr-animevideov3` in `pipeline/weights/` when available, else single-pass edge-preserving Lanczos4 with explicit warning) and produces cohesive minimal-cut layers with untouched `HeadUnified` pixels.
   - Exports both **`assets/exports/character_live2d_ready.psd`** (verified via `psd-tools`) and **`app/public/character/bindings.json`** + **`assets/exports/inochi_template.json`**.

2. **Live2D-Grade 2.5D WebGL Engine (`app/src/rig25d/`)**
   - `parameters.ts` — Standard Live2D Parameter Bus (`ParamAngleX/Y/Z`, `ParamEyeL/ROpen`, `ParamEyeBallX/Y`, `ParamMouthOpenY/Form`, `ParamBodyAngleX/Y/Z`, `ParamBreath`, `ParamHair*`).
   - `deformerTree.ts` — Composable `RotationDeformer` + `>= 4×4` `WarpDeformer` hierarchy (`Root → BodyRotation → BodyWarp → NeckRotation (30% Z) → HeadXYWarp` with **3×3 Keyform bilinear corner synthesis** and safe `Yaw ±18°`, `Pitch ±12°`, `Roll ±15°` clamping).
   - `physicsEngine.ts` — 2–3 segment damped harmonic pendulum solver driving `ParamHairSideL/R`, `ParamHairFront`, and `ParamHairBack` with curved mesh bending.
   - `Rig25DStage.ts` — PixiJS v8 2× supersampled WebGL renderer with **Zero-Destruction Neutral Guarantee** (`0.0` vertex displacement and `alpha = 0.0` overlays at neutral).

3. **Real-Time Tracking, OBS Controls & Live2D Adapter (`app/src/`)**
   - MediaPipe `FaceLandmarker` (52 ARKit blendshapes + head matrix) + **One-Euro Filter**, **Demo Mode**, **Pose Lab** sliders, **Audio Mic Lip-Sync**, and drag-and-drop reload for `bindings.json` (+ PNGs), `.model3.json`, or `.psd` guidance.
   - OBS backgrounds (`Transparent`, `Chroma Key #00FF00`, `Midnight Piano VFX`), hotkeys **`H`** (hide/show HUD) and **`1`–`5`** (`Calm`, `Gentle Smile`, `Blush`, `Melancholic`, `Surprised`), and `window.__VTUBER_DEBUG__.setPose(...)` + `?debug=1&pose=<name>`.

---

## 2. Quick Start (Local Machine)

### Run the 2.5D VTuber Studio Web App
```bash
cd app
npm install        # on Windows PowerShell if scripts are blocked: npm.cmd install
npm run dev        # or: npm.cmd run dev
```
Open `http://localhost:5173/` in Chrome/Edge.

- **OBS Browser Source (Transparent, HUD hidden):**
  `http://localhost:5173/?bg=transparent&hud=0` (recommended `1920×1080`, `60 fps`).
- **Deterministic Debug Poses:**
  `http://localhost:5173/?debug=1&pose=neutral|yaw_left|yaw_right|pitch_up|blink|mouth_open&hud=0`

### Run the Lossless Asset Pipeline & Automated Verification
```bash
# Bootstrap Python .venv (first time)
bash setup.sh

# Auto-detect best input (PSD -> expressions -> minimal_cut)
.venv/bin/python -m pipeline.run_all --mode auto

# Explicit modes:
.venv/bin/python -m pipeline.run_all --mode expressions   # Uses assets/ref/expressions/*.png
.venv/bin/python -m pipeline.run_all --mode psd           # Uses assets/ref/character_layers.psd
.venv/bin/python -m pipeline.run_all --mode minimal_cut   # Uses assets/ref/sprite_shirt_front.png

# Verify pipeline & neutral pixel fidelity SSIM gate (>= 0.98 expressions / >= 0.96 minimal_cut)
.venv/bin/pytest pipeline/test_pipeline.py -v
.venv/bin/python qa/verify_neutral_fidelity.py --rendered qa/screenshots/01_neutral.png

# Verify frontend TypeScript, unit tests, and production bundle
cd app && npx tsc --noEmit && npm test && npm run build
```

---

## 3. Swapping in Your Own Character Pack
- **Official Multi-Expression Sprites (Recommended):** Place `neutral.png` (and optional `blink.png`, `mouth_open.png`, `smile.png`, `blush.png`, `sad.png`, `surprised.png`) in `assets/ref/expressions/` and run `.venv/bin/python -m pipeline.run_all --mode expressions`.
- **External AI / Artist Layered PSD (e.g. `shitagaki-lab/see-through`):** Place your layered PSD at `assets/ref/character_layers.psd` and run `.venv/bin/python -m pipeline.run_all --mode psd`.
- **Optional ONNX Anime Super-Resolution:** Drop `RealESRGAN_x4plus_anime_6B.onnx` or `realesr-animevideov3.onnx` into `pipeline/weights/` and install `onnxruntime` inside `.venv` to automatically switch from single-pass edge-preserving upscale to 4× ONNX super-resolution.

---

## 4. Repository Structure
```text
.
├── assets/
│   ├── ref/
│   │   ├── expressions/                # Official aligned RGBA multi-expression sprites
│   │   ├── sprite_shirt_front.png      # Fallback single-sprite base (minimal_cut)
│   │   └── manifest.json               # Reference metadata & palette
│   ├── layers/                         # Sliced lossless PNGs + bindings.json
│   └── exports/
│       ├── character_live2d_ready.psd  # Grouped PSD for Live2D Cubism / Inochi Creator
│       └── inochi_template.json        # Inochi2D node tree & physics template
├── pipeline/                           # Python CLI: upscale_and_matte, slice_and_inpaint, export_psd, run_all, test_pipeline
├── app/                                # Vite + React + TypeScript + PixiJS v8 2.5D Rig + MediaPipe + OBS HUD
├── qa/
│   ├── verify_neutral_fidelity.py      # Hard SSIM pixel fidelity gate (>= 0.98 / >= 0.96)
│   ├── screenshots/                    # 6 Playwright QA captures (01_neutral..06_mouth_open)
│   └── QA_REPORT.md                    # Full QA report & before/after metrics
└── scripts/blender/                    # Optional legacy headless Blender utilities
```
