---
description: "Core architecture, anti-ugly constraints, and 2.5D VTuber pipeline standards for this repository."
---

# VTuber 2.5D Studio — Global Agent Rules

## 1. Non-Negotiable Visual Constraints (Anti-Ugly Rules)
- **NEVER draw the character procedurally in code:** Do NOT construct the character face, hair, or body using Three.js primitives (spheres/cylinders), SVG shapes, or Canvas vector drawings.
- **ALWAYS use real artwork pixels:** Every visible part of the 2.5D avatar MUST be sliced, alpha-matted, inpainted, and rigged as deformable triangulated meshes from the reference artwork in `assets/ref/` (following `assets/ref/manifest.json`).
- **Preserve mature Japanese Visual Novel aesthetics:**
  - Slender V-line chin, delicate nose, mature 7–7.5 head proportion (NO chibi, NO round/childlike face).
  - Cool almond eyes (`#15234A` upper iris transitioning to `#4FD0E8` lower highlight).
  - Long jet-black/deep-navy hair (`#0B1021`, highlight `#22407A`) with straight bangs and two long thin cheek-framing sidelocks hanging past the chest.
  - Primary slicing source: `assets/ref/sprite_shirt_front.png` (must be upscaled to >=2048px height before slicing).

## 2. Repository Contract
- `assets/ref/` — Reference images & `manifest.json` (read-only inputs).
- `assets/layers/` — Clean transparent PNG layers + `layer_manifest.json` + `rig_data.json`.
- `assets/exports/character_live2d_ready.psd` — Grouped PSD ready for Live2D Cubism / Inochi Creator.
- `pipeline/` — Python CLI tools for upscale, alpha matting, slicing, inpainting, and PSD export.
- `app/` — Vite + React + TypeScript + PixiJS 2.5D WebGL Rig + MediaPipe FaceLandmarker + OBS controls.
- `qa/screenshots/` & `qa/QA_REPORT.md` — Visual verification captures across 6 poses (`neutral`, `yaw_left`, `yaw_right`, `pitch_up`, `blink`, `mouth_open`).

## 3. Verification Bar
- Never declare the task finished without passing:
  1. `pipeline/` execution producing non-empty PNG layers + valid readable `.psd` via `psd-tools`.
  2. `app/`: `npx tsc --noEmit`, `npm test`, and `npm run build`.
  3. Visual screenshot inspection of all 6 debug poses via Browser / Playwright with zero white halos around black hair, zero eye ghosting during blink, and zero torn neck/bang seams.
