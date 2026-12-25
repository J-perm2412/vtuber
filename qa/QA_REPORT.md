# 2.5D Real-Artwork VTuber Studio — Visual & Technical QA Report

**Status:** **PASS (All 6 QA Poses, Anti-Ugly Audit, Pipeline/PSD/Inochi Exports, TypeScript/Vitest/Build, & OBS Runtime Checks)**  
**Benchmark Reference:** `assets/ref/sprite_shirt_front.png` (`250×398`, upscaled 6× to `1500×2388`)  
**QA Reviewer:** `@verifier-2` (Visual QA Critic & Final Gatekeeper)  
**Browser Engine:** Playwright Chromium (`1280×720`, `device_scale_factor=1`, WebGL Angle/SwiftShader) against production `app/dist/` (`vite preview`)  

---

## 1. Executive Summary & Verification Matrix

| Verification Gate | Command / Check | Final Result |
|---|---|---|
| **Anti-Ugly Rule Audit (`AGENTS.md`)** | Zero `three`, `@pixiv/three-vrm`, `stylizedVNAvatar.ts`, or procedural SVG/Canvas character drawing in `app/src/`; 28 real RGBA PNG layers sliced from `1500×2388` upscaled `sprite_shirt_front.png` | **PASS** |
| **Layer Sync & Integrity** | SHA-256 byte-equality across all 28 PNGs + `rig_data.json` between `assets/layers/` and `app/public/character/` (`canvas_size: 1500×2388`, non-empty RGBA) | **PASS (28/28)** |
| **Python Pipeline Tests** | `.venv/bin/pytest pipeline/test_pipeline.py -v` | **PASS (12/12)** |
| **Live2D Ready PSD Readback** | `psd_tools.PSDImage.open('assets/exports/character_live2d_ready.psd')` — `1500×2388`, `20.80 MB`, 6 groups (`Hair_Back`, `Body`, `Head`, `Eyes`, `Mouth`, `Hair`), 28 non-empty RGBA layers | **PASS** |
| **Inochi2D Template Validation** | `assets/exports/inochi_template.json` — valid JSON, 28 `Part` nodes, `eye_white_l`/`eye_white_r` clipping masks, 6 physics chains, 10 parameters | **PASS** |
| **TypeScript Strict Check** | `cd app && npx tsc --noEmit` | **PASS (0 errors)** |
| **Frontend Unit Tests** | `cd app && npm test` (Vitest: `tracking`, `adapters`, `ui`, `rig25d`) | **PASS (6/6 files, 48/48 tests)** |
| **Production Build** | `cd app && npm run build` (`dist/` synced with final Round 3 `public/character/` assets) | **PASS** |
| **Runtime Console / Network Audit** | Playwright listeners across HUD, Transparent, Chroma, and all 6 poses | **PASS (0 console errors, 0 page errors, 0 HTTP ≥ 400)** |
| **OBS Alpha & Chroma Verification** | `?bg=transparent&hud=0` corners = `RGBA(0,0,0,0)` with opaque avatar center `RGBA(166,178,186,255)`; `?bg=chroma&hud=0` corners = pure `#00FF00` `RGB(0,255,0)` | **PASS** |
| **Hotkeys & Interactive HUD** | Keys `1`–`5` (`calm`, `gentle_smile`, `blush`, `melancholic`, `surprised`) & `H` (HUD toggle `true -> false -> true`) | **PASS** |
| **Visual 6-Pose Harsh Critic Audit** | 3-Round iterative visual inspection (`01_neutral.png` .. `06_mouth_open.png` + tight zoomed face crops + `#00FF00` chroma edge zoom) | **PASS (6/6 poses)** |

---

## 2. Iterative Visual Auto-Refinement Log (3 Rounds)

### Round 1 — Initial Visual Inspection (**FAIL — 9 Defects Caught**)
All CLI tests, PSD/Inochi checks, OBS alpha/chroma checks, and zero-white-halo hair checks passed, and `05_blink.png` already showed zero iris ghosting. However, strict zoomed face/layer inspection exposed 6 slicing/inpainting defects and 3 rig deformation issues:

| # | Severity | Owner | Defect Observed in Round 1 | Fix Requested |
|---|---|---|---|---|
| 1 | **CRITICAL** | `@slice-inpaint-engineer` | `bg_hair_back.png` contained a 1–2px transparent (`alpha=0`) hairline crack tracing the original head, ears, neck, shoulders, and sleeve silhouettes, plus a pale gray wash behind shoulders — visible as traced background outlines in `02_yaw_left.png` & `03_yaw_right.png`. | Close/overlap solid interior mask by `>=12px` so `bg_hair_back` has `alpha=255` throughout its interior and deep dark-navy (`#0A0F22`–`#121A33`) behind occluded regions. |
| 2 | **CRITICAL** | `@slice-inpaint-engineer` | `ear_l.png` & `ear_r.png` had large boxy square skin blocks hanging straight down underneath the earlobes and cutting over the cheeks, causing visible tabs in all 6 poses and puzzle-piece splitting on yaw. | Mask `ear_l`/`ear_r` tightly to organic curved ear silhouettes tucked cleanly behind `head_base`. |
| 3 | **HIGH** | `@slice-inpaint-engineer` | `head_base.png` had a ~60px flat-chopped horizontal chin tip instead of the delicate pointed V-line chin from `sprite_shirt_front.png`. | Preserve crisp Catmull-Rom pointed V-line chin contour over `neck` warm peach shadow. |
| 4 | **HIGH** | `@slice-inpaint-engineer` | `body_torso.png`, `arm_l.png`, `arm_r.png` showed blocky stairstepped shoulder/sleeve corners, isolated floating pixel specks off the sleeves, and a faint vertical gray shadow smudge where the lower right sidelock was inpainted. | Filter to single largest connected component, apply Gaussian SDF edge smoothing, and smoothly interpolate white shirt cloth across sidelock zones. |
| 5 | **MODERATE** | `@slice-inpaint-engineer` | `hair_sidelock_l/r` had tan ear-skin specks near upper edges and ragged washed-out gray lower tips; `hair_bangs_center` had a small vertical transparent gap at top-center crown parting. | Strip warm skin specks from sidelocks, taper lower tips into sleek dark-navy strands, and widen crown medial overlap across `hair_bangs_*`. |
| 6 | **MODERATE** | `@slice-inpaint-engineer` | `eyelid_lower_l/r` included chunky dark smudge beneath the irises. | Refine `eyelid_lower_l/r` to delicate tapered VN lower lash strokes. |
| 7 | **HIGH** | `@rig-25d-engineer` | `bg_hair_back` top crown (`y=0`) shifted opposite to `hair_bangs` on `yaw = ±25°`, exposing a sharp diagonal corner step at top-left/top-right crown. | Lock `bg_hair_back` top rows (`v <= 0.16`, smoothstep to `0.34`) to unified `headCrownTx/Ty/Rotation` while preserving full opposite parallax on mid/lower back hair. |
| 8 | **MODERATE** | `@rig-25d-engineer` | `04_pitch_up.png` (`gentle_smile`, `mouthOpen=0.12`, `vowel='e'`) rendered lips as two flat parallel horizontal dashes (`=`) and upward `+15°` pitch looked subtle. | Add parabolic upward corner smile warp (`nx^2`), suppress `mouth_inside` for subtle `gentle_smile`, and strengthen upward pitch parallax (`1.48×`) + chin vertical lift. |
| 9 | **MINOR** | `@rig-25d-engineer` | Faint gray fuzz from `eyelid_lower_l/r` lingered directly under the closed upper lash in `05_blink.png`. | Fade `eyelid_lower_l/r` opacity smoothly `1 -> 0` over `blink ∈ [0.45, 0.85]`. |

---

### Round 2 — Post-Fix Re-Capture (**ALMOST PASS — 1 Fidelity Polish Item Found**)
Both engineers resolved all 9 Round 1 defects and added 6 new regression tests (`pipeline`: 12/12 passed; `app`: 48/48 passed). Re-capture confirmed:
- Zero transparent cracks in `bg_hair_back`, zero boxy ear tabs, crisp pointed V-line chin, sleek tapered sidelocks, spotless `05_blink.png` (zero ghosting/fuzz), warm upturned VN smile & clear `+15°` head tilt in `04_pitch_up.png`, and locked crown silhouette on `yaw_left`/`yaw_right`.
- **However**, zoomed comparison against `sprite_shirt_front.png` caught **1 visual fidelity regression** plus a minor sleeve bump:
  1. **Flat matte fill over visible neck-side back hair (`bg_hair_back.png`):** The wide solid dark-navy interior fill was composited *over* the visible neck-to-shoulder back hair (`y ≈ 350..1200`), erasing the original glossy vertical `#22407A` blue-navy silk hair highlights from `sprite_shirt_front.png`.
  2. **Minor outer sleeve bump (`arm_l.png`/`arm_r.png`):** Small 2–3px outer edge bumps remained near `y ≈ 920..1080` on the upper outer white sleeves.

Fix requested from `@slice-inpaint-engineer`: separate the wide alpha-solidity bridge from the tight RGB occluder so real upscaled glossy `#22407A` back-hair artwork composites **on top** of the crack-free dark-navy under-fill, and smooth the upper outer sleeve masks.

---

### Round 3 — Final Re-Capture (**100% PASS — ALL 6 POSES APPROVED**)
Re-ran `pipeline/test_pipeline.py` (12/12), PSD/Inochi verification, `npx tsc --noEmit` (0 errors), `npm test` (48/48), `npm run build`, and Playwright capture across all 6 poses + OBS modes:
- Glossy `#22407A` vertical blue-navy silk highlights on `bg_hair_back` beside the neck and behind the shoulders are 100% restored while maintaining a completely solid, crack-free dark-navy interior behind jaw/neck/shoulders during yaw and pitch.
- Upper outer white sleeves (`arm_l`/`arm_r`) and shoulders are clean and smooth with zero stray specks.
- Zero white halos around jet-black/deep-navy hair on both dark Midnight Piano (`#0A0F24`) and Chroma Key Green (`#00FF00`).

---

## 3. Final 6-Pose Visual Verification Table (Round 3)

| Pose File | Pose Parameters | Visual Inspection Verdict & Notes |
|---|---|---|
| [`qa/screenshots/01_neutral.png`](screenshots/01_neutral.png) | `yaw=0°`, `pitch=0°`, `roll=0°`, `blink=(0,0)`, `mouth=0`, `expr=calm` | **PASS** — Faithful early-2010s mature VN portrait matching `sprite_shirt_front.png`: crisp V-line chin over warm peach neck shadow, almond `#15234A -> #4FD0E8` eyes, straight glossy bangs, compact curved ears, sleek long cheek-framing sidelocks over clean white shirt, glossy `#22407A` back-hair sheen, zero halos. |
| [`qa/screenshots/02_yaw_left.png`](screenshots/02_yaw_left.png) | `yaw=-25°`, `pitch=0°`, `roll=-3°`, `eye=(-0.25,0)`, `expr=calm` | **PASS** — Clean 2.5D head turn left with natural opposing back-hair parallax, locked crown silhouette (zero top step), 100% crack-free dark-navy interior behind jaw/neck/shoulders, zero sidelock ghosting on white shirt, zero neck/collar tear. |
| [`qa/screenshots/03_yaw_right.png`](screenshots/03_yaw_right.png) | `yaw=+25°`, `pitch=0°`, `roll=+3°`, `eye=(+0.25,0)`, `expr=calm` | **PASS** — Clean 2.5D head turn right symmetrical with `yaw_left`: crisp jawline, compact curved ears, smooth sidelock sway over spotless white shirt, zero outline ghosts on `bg_hair_back`, sealed bangs crown. |
| [`qa/screenshots/04_pitch_up.png`](screenshots/04_pitch_up.png) | `yaw=0°`, `pitch=+15°`, `mouth=0.12`, `vowel=e`, `eye=(0,+0.20)`, `expr=gentle_smile` | **PASS** — Unmistakable upward head tilt (`+15°`) with warm, delicate upturned VN gentle smile (`◡`), soft rose cheek blush, lifted gaze, continuous sealed neck-to-chin bridge, and intact bangs/crown. |
| [`qa/screenshots/05_blink.png`](screenshots/05_blink.png) | `yaw=0°`, `pitch=0°`, `blink=(1.0,1.0)`, `expr=calm` | **PASS** — Spotless full eye closure: curved dark upper eyelashes rest gracefully on porcelain VN skin with **zero iris ghosting**, **zero sclera leftovers**, and **zero lower-lid gray fuzz**. |
| [`qa/screenshots/06_mouth_open.png`](screenshots/06_mouth_open.png) | `yaw=0°`, `pitch=0°`, `mouth=0.92`, `vowel=a`, `eye=(+0.65,+0.10)`, `expr=surprised` | **PASS** — Clean surprised VN vowel `'A'` mouth with soft coral-rose interior properly aligned on face; right-glancing irises clipped strictly inside `eye_white_l`/`eye_white_r` via PixiJS v8 `AlphaMask` (zero spill onto skin or eyelids). |

---

## 4. Final Gallery Preview

| 01 Neutral (`calm`) | 02 Yaw Left (`-25°`) | 03 Yaw Right (`+25°`) |
| :---: | :---: | :---: |
| ![Neutral](screenshots/01_neutral.png) | ![Yaw Left](screenshots/02_yaw_left.png) | ![Yaw Right](screenshots/03_yaw_right.png) |

| 04 Pitch Up (`+15°` + Gentle Smile) | 05 Blink (`1.0 / 1.0`) | 06 Mouth Open (`A` + Gaze Right) |
| :---: | :---: | :---: |
| ![Pitch Up](screenshots/04_pitch_up.png) | ![Blink](screenshots/05_blink.png) | ![Mouth Open](screenshots/06_mouth_open.png) |
