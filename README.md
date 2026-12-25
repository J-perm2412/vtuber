# Nocturne 2.5D — Real-Artwork VTuber Studio & Live2D/Inochi Pipeline

A production-ready **2.5D Live2D-style VTuber Studio and automated artwork slicing/inpainting pipeline** built strictly from **real high-resolution character artwork** (zero procedural 3D primitives or vector/SVG-drawn faces), preserving mature early-2010s Japanese Visual Novel aesthetics: slender V-line chin, cool almond eyes (`#15234A` → `#4FD0E8`), long jet-black/deep-navy hair (`#0B1021` with `#22407A` highlights), straight bangs, two long cheek-framing sidelocks, and subtle `#7A8CFF` Midnight Piano rim lighting.

| Primary Source Artwork (`assets/ref/sprite_shirt_front.png`) | Verified 2.5D WebGL Rig — Neutral (`qa/screenshots/01_neutral.png`) |
| :---: | :---: |
| ![Source Sprite](assets/ref/sprite_shirt_front.png) | ![2.5D Rig Neutral](qa/screenshots/01_neutral.png) |

---

## Key Features

- **Automated Python 2.5D Slicing, Matting, Inpainting & Export Pipeline (`pipeline/`):**
  - Upscales `assets/ref/sprite_shirt_front.png` (`250×398`) 6× to **`1500×2388`** (`>=2048px` height), performs clean zero-white-halo alpha matting + edge pigment decontamination, and slices & inpaints **28 transparent RGBA PNG layers** (`assets/layers/` synced to `app/public/character/layers/`) plus `rig_data.json`.
  - Exports an industry-standard grouped **Live2D Cubism / Inochi Creator PSD** (`assets/exports/character_live2d_ready.psd`, `1500×2388`, 6 groups: `Hair_Back`, `Body`, `Head`, `Eyes`, `Mouth`, `Hair`, 28 non-empty RGBA layers verified via `psd-tools`).
  - Exports an **Inochi2D rig template** (`assets/exports/inochi_template.json`) with 28 `Part` nodes, `eye_white_l`/`eye_white_r` clipping masks, 6 spring hair physics chains, and 10 parameter bindings.
- **PixiJS v8 WebGL 2.5D Studio Web App (`app/`):**
  - Renders all 28 sliced/inpainted PNG artwork layers onto deformable triangulated PixiJS v8 `Mesh` + `MeshGeometry` grids (`app/src/rig25d/`), featuring XYZ 2.5D depth parallax, unified crown/neck bridge sealing, PixiJS v8 `AlphaMask` iris sclera clipping, zero-ghosting blink closure, multi-joint spring-pendulum hair physics, and A/I/U/E/O vowel lip-sync.
  - **4 Tracking & Control Modes:** **Demo Mode** (lifelike idle animation out of the box), **Pose Lab** (manual Yaw/Pitch/Roll/Blink/Gaze/Mouth sliders, A/I/U/E/O vowels, 6 one-click QA poses, physics toggle), **Webcam MediaPipe FaceLandmarker** (ARKit 52 + One-Euro smoothing), and **Web Audio Lip-Sync**.
  - **Live2D `.model3.json` & Custom `rig_data.json` Adapter (`app/src/adapters/`):** Drag-and-drop Live2D Cubism 3/4/5 `.model3.json` packages (with companion asset validation & live Cubism parameter telemetry) or custom 2.5D `rig_data.json` rigs, with one-click return to the built-in 2.5D avatar.
  - **OBS Studio Ready:** Pure **Transparent Alpha** (`?bg=transparent&hud=0`), **Chroma Key `#00FF00`** (`?bg=chroma&hud=0`), and **Midnight Piano VFX** (`#7A8CFF` rim aura + auto-suppressed particles), non-passive wheel zoom + drag pan, persistent camera presets, one-click Copy OBS URL, and deterministic `window.__VTUBER_DEBUG__` Playwright QA hook.
- **Verified Visual QA Suite (`qa/`):**
  - Automated Playwright Chromium 6-pose verification (`01_neutral.png`, `02_yaw_left.png`, `03_yaw_right.png`, `04_pitch_up.png`, `05_blink.png`, `06_mouth_open.png`) + OBS alpha/chroma/hotkey/console-error checks documented in [`qa/QA_REPORT.md`](qa/QA_REPORT.md).

---

## Architecture Overview

```mermaid
flowchart LR
    Ref["assets/ref/sprite_shirt_front.png<br/>(250×398)"] --> Pipe["pipeline/run_all.py<br/>6× Upscale · Zero-Halo Matte<br/>28-Layer Slice & Inpaint"]
    Pipe --> Layers["assets/layers/*.png<br/>+ rig_data.json (1500×2388)"]
    Pipe --> PSD["assets/exports/<br/>character_live2d_ready.psd<br/>+ inochi_template.json"]
    Layers --> Public["app/public/character/<br/>(Synced Runtime Assets)"]
    Public --> Pixi["app/src/rig25d/<br/>PixiJS v8 Mesh Deformer<br/>AlphaMask · Parallax · Hair Physics"]
    Track["app/src/tracking/<br/>Demo · Pose Lab · MediaPipe · Audio<br/>+ One-Euro Filter"] --> Pixi
    L2D["app/src/adapters/<br/>Live2D .model3.json Adapter"] --> Pixi
    Pixi --> OBS["OBS Browser Source<br/>Transparent Alpha / Chroma #00FF00 / Piano VFX"]
```

---

## Repository Structure

```text
.
├── setup.sh                              # Bootstrap Python .venv, system libs, app/ npm deps & Playwright Chromium
├── AGENTS.md                             # Anti-Ugly visual constraints & verification bar
├── assets/
│   ├── ref/                              # Read-only reference artwork & manifest.json
│   ├── layers/                           # 28 sliced RGBA PNGs + layer_manifest.json + rig_data.json
│   └── exports/
│       ├── character_live2d_ready.psd    # Grouped 1500×2388 PSD for Live2D Cubism / Inochi Creator
│       └── inochi_template.json          # 28-Part Inochi2D rig template (masks, physics, parameters)
├── pipeline/
│   ├── upscale_and_matte.py              # 6× anime upscale, clean alpha matting & edge decontamination
│   ├── slice_and_inpaint.py              # 28-layer semantic slicing, face/shirt/back-hair inpainting
│   ├── export_psd.py                     # Grouped Live2D-ready PSD writer
│   ├── export_inochi_template.py         # Inochi2D JSON rig template exporter
│   ├── run_all.py                        # End-to-end orchestrator + sync to app/public/character/
│   ├── test_pipeline.py                  # 12 Pytest checks (schema, sync, zero-halo, zero-ghost, PSD, Inochi)
│   └── README.md                         # Pipeline CLI documentation
├── app/                                  # Vite + React + TypeScript + PixiJS v8 VTuber Studio
│   ├── public/character/                 # Runtime-synced 28 RGBA PNG layers + rig_data.json
│   └── src/
│       ├── rig25d/                       # PixiJS v8 Stage, MeshDeformer, ParallaxSolver, HairPhysics + Vitest
│       ├── tracking/                     # MediaPipe FaceLandmarker, One-Euro Filter, Audio Lip-Sync, Demo + Vitest
│       ├── adapters/                     # Live2D .model3.json parser/telemetry adapter + Vitest
│       └── ui/                           # Studio HUD, Pose Lab, Live2D Status Card, Camera/OBS Presets + Vitest
├── qa/
│   ├── screenshots/                      # Verified 6-pose Playwright captures (01_neutral .. 06_mouth_open)
│   └── QA_REPORT.md                      # Full 3-round visual & technical verification report
├── docs/
│   ├── ART_SPEC.md                       # 28-layer anatomy, 49 landmarks, palette & expression specification
│   ├── SPEC.md                           # System architecture & visual aesthetic specification
│   └── MODEL_CREATION_GUIDE.md           # Reference guide for optional external 3D/VRM workflows
└── scripts/blender/                      # Optional legacy Blender CLI utilities (inspect_vrm.py, apply_vn_look.py)
```

---

## 1. Quick Start & Environment Setup

Requirements: **Python 3.10+** (tested on Python 3.12) and **Node.js 20+** (or 22 LTS).

```bash
# Bootstrap Python virtualenv (.venv), OpenCV/Pillow/psd-tools/pytest, app/ deps & Playwright Chromium
./setup.sh
```

### Run the 2.5D VTuber Studio Web App

```bash
cd app
npm run dev
```

Open `http://localhost:5173` in your browser:
- Starts immediately in **Demo Mode** (`?mode=demo`) with real-time 2.5D head parallax, blinking, eye gaze, lip-sync, and spring hair sway—no webcam required.
- Switch to **Pose Lab** (`?mode=pose`) to inspect individual axes, vowels (`A/I/U/E/O`), and all 6 QA poses.
- Switch to **Webcam** (`?mode=webcam`) for MediaPipe FaceLandmarker ARKit 52 tracking, or **Audio** (`?mode=audio`) for microphone lip-sync.
- Drag-and-drop a Live2D `.model3.json` folder or custom `rig_data.json` rig directly onto the canvas to inspect/preview it.

---

## 2. Regenerating Layers & Live2D / Inochi Exports (`pipeline/`)

To regenerate all 28 RGBA layers (`1500×2388`), `rig_data.json`, `assets/exports/character_live2d_ready.psd`, `assets/exports/inochi_template.json`, and sync them to `app/public/character/`:

```bash
.venv/bin/python pipeline/run_all.py
.venv/bin/pytest pipeline/test_pipeline.py -v
```

### Opening in Live2D Cubism / Inochi Creator
- **Live2D Cubism Editor:** Import `assets/exports/character_live2d_ready.psd` directly — layers are pre-grouped into `Hair_Back`, `Body`, `Head`, `Eyes`, `Mouth`, and `Hair` with clean alpha and inpainted behind-layer fills.
- **Inochi Creator:** Pair `assets/exports/character_live2d_ready.psd` with `assets/exports/inochi_template.json` as reference for clipping masks (`iris_l -> eye_white_l`, `iris_r -> eye_white_r`), physics chains, and parameter ranges.

---

## 3. Running Tests & Production Build (`app/`)

```bash
cd app
npx tsc --noEmit   # Strict TypeScript check (0 errors)
npm test           # Vitest suite (48 tests across tracking, adapters, ui, rig25d)
npm run build      # Production bundle -> app/dist/
```

---

## 4. OBS Studio Integration (Browser Source)

1. In **OBS Studio**, add **Sources → `+` → Browser**.
2. Choose your Browser Source URL (or click **Copy OBS URL** inside the Studio's **VFX** tab):
   - **Transparent Alpha (Recommended):**
     ```text
     http://localhost:5173/?bg=transparent&hud=0
     ```
   - **Chroma Key Green (`#00FF00`):**
     ```text
     http://localhost:5173/?bg=chroma&hud=0
     ```
   - **Webcam Tracking + Transparent Alpha:**
     ```text
     http://localhost:5173/?mode=webcam&bg=transparent&hud=0
     ```
3. Set **Width `1920` × Height `1080`**, **FPS `60`**, and add Custom CSS:
   ```css
   body {
     background-color: rgba(0, 0, 0, 0);
     margin: 0 auto;
     overflow: hidden;
   }
   ```

### URL Query Parameters & Hotkeys

| Query Param | Values | Description |
|---|---|---|
| `?mode=` | `demo` \| `pose` \| `webcam` \| `audio` | Tracking source on load (default `demo`). |
| `?pose=` | `neutral` \| `yaw_left` \| `yaw_right` \| `pitch_up` \| `blink` \| `mouth_open` | Boots directly into Pose Lab at the specified deterministic QA pose. |
| `?bg=` | `piano` \| `transparent` \| `chroma` | Midnight Piano VFX (`#7A8CFF` rim), pure RGBA transparency, or `#00FF00` Chroma Key. |
| `?hud=` | `1` \| `0` | Pass `0` to start with a clean HUD-free canvas for OBS capture. |

| Hotkey | Action |
|---|---|
| **`H`** | Toggle entire Studio HUD visibility (clean OBS capture view) |
| **`1`** | Expression: **Calm** (poised neutral VN gaze) |
| **`2`** | Expression: **Gentle Smile** (warm upturned smile & subtle cheek glow) |
| **`3`** | Expression: **Blush** (delicate rose cheek overlay) |
| **`4`** | Expression: **Melancholic** (softened wistful brow & mouth) |
| **`5`** | Expression: **Surprised** (widened almond eyes & lifted brows) |

---

## 5. Visual QA Verification (`qa/QA_REPORT.md`)

All 6 poses (`neutral`, `yaw_left`, `yaw_right`, `pitch_up`, `blink`, `mouth_open`) are verified via headless Playwright Chromium WebGL captures and zoomed pixel inspection against `assets/ref/sprite_shirt_front.png`. See [`qa/QA_REPORT.md`](qa/QA_REPORT.md) for the full 3-round refinement log, defect audit, OBS alpha/chroma checks, and final 6-pose visual gallery:

| Neutral | Yaw Left (`-25°`) | Yaw Right (`+25°`) | Pitch Up (`+15°`) | Blink | Mouth Open (`A`) |
| :---: | :---: | :---: | :---: | :---: | :---: |
| ![Neutral](qa/screenshots/01_neutral.png) | ![Yaw Left](qa/screenshots/02_yaw_left.png) | ![Yaw Right](qa/screenshots/03_yaw_right.png) | ![Pitch Up](qa/screenshots/04_pitch_up.png) | ![Blink](qa/screenshots/05_blink.png) | ![Mouth Open](qa/screenshots/06_mouth_open.png) |

---

## 6. Optional Legacy 3D / Blender Utilities (`scripts/blender/`)

The repository also retains legacy headless Blender CLI tools (`scripts/blender/inspect_vrm.py`, `scripts/blender/apply_vn_look.py`, and mock-`bpy` tests `scripts/blender/test_scripts.py`) for users who separately post-process external `.vrm` avatars outside the primary 2.5D real-artwork studio pipeline.
