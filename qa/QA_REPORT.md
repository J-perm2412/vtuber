# Visual QA Report — Nocturne Live2D Cubism 4/5 & 2.5D VTuber Studio

## v3.1 Kazusa-First Studio & 25-Layer Live2D Cubism Template PSD Verification (Current)

### 1. Executive Summary
All automated verification gates for the **Touma Kazusa-First Studio** (default boot directly into `kazusa_25d` with full Live2D Cubism 4/5 `.moc3`/`.zip` hot-swap preserved, Hiyori/Haru removed) and the **25-Layer Live2D Cubism Editor "Apply Template" PSD** (`assets/exports/character_live2d_ready.psd`) have **PASSED 100%**.

| Gate | Requirement | Measured Result | Status |
| :--- | :--- | :--- | :---: |
| **Python Pipeline & Cubism PSD Tests** | `.venv/bin/pytest pipeline/test_pipeline.py -v` | **7/7 PASSED** (`1356×2160` RGBA, **8 groups / 25 non-empty layers** verified via `psd-tools`, `Blush` opacity=0, zero synthetic drawing) | **PASS** |
| **TypeScript Strict Check** | `cd app && npx tsc --noEmit` | **0 errors** | **PASS** |
| **Vitest Unit Tests** | `cd app && npm test` | **8 test files / 61/61 tests PASSED** | **PASS** |
| **Production Build** | `cd app && npm run build` | Clean Vite production build (`dist/` built in 12.62s) | **PASS** |
| **Default Boot (`?mode=demo&bg=piano`)** | `ready === true`, `modelId === 'kazusa_25d'`, 0 errors | `ready: true`, `engine: 'rig25d'`, `modelId: 'kazusa_25d'` (Touma Kazusa), **0 console errors, 0 `pageerror`, 0 HTTP ≥ 400** (no Hiyori/Haru/Kazusa 404s) | **PASS** |
| **Neutral Pixel Fidelity (`?debug=1&pose=neutral`)** | `SSIM(face_roi) >= 0.98` | **`0.99597`** (`dx=0, dy=0`, threshold `0.98`) | **PASS** |
| **HUD & Cubism PSD Visual Audit** | Clean Kazusa HUD + 25-layer PSD composite | Verified `/tmp/qa_kazusa_default_hud.png`, `/tmp/qa_kazusa_neutral.png`, and `/tmp/cubism_psd_audit.png` — spotless `FaceBase`, decontaminated `HairFront`, clean Kazusa-only UI & Cubism import CTAs | **PASS** |
| **Zero Lingering Preview Servers** | Port `4186` clean after QA | Confirmed temporary `vite preview` on port `4186` terminated cleanly (`PORT_4186_IN_USE: False`) | **PASS** |

---

## v3.0 Real Live2D Cubism 4/5 Studio Verification (Historical)

### 1. Executive Summary
All automated verification gates for the **Real Live2D Cubism 4/5 WebAssembly Engine** (`untitled-pixi-live2d-engine` + PixiJS v8 + official `live2dcubismcore.min.js`), bundled offline models (**Hiyori** & **Haru**), dual-engine model switcher (**Kazusa 2.5D Fallback**), headless Playwright 7-capture visual audit, HUD inspection, and OBS transparent/chroma checks have **PASSED 100%**.

| Gate | Requirement | Measured Result | Status |
| :--- | :--- | :--- | :---: |
| **TypeScript Strict Check** | `cd app && npx tsc --noEmit` | **0 errors** | **PASS** |
| **Vitest Unit Tests** | `cd app && npm test` | **8 test files / 60/60 tests PASSED** (incl. `live2dCubism.test.ts` 8/8) | **PASS** |
| **Production Build** | `cd app && npm run build` | Clean Vite production bundle (`dist/assets/live2d-*.js`, `pixi-*.js`, `mediapipe-*.js`) | **PASS** |
| **Default Boot Engine & Model** | `engine === 'live2d-cubism'`, `modelId === 'hiyori'` | `Hiyori (Live2D Cubism 4)`, 134 drawables, 70 parameters, `ready: true` | **PASS** |
| **Live2D Model Switching (`haru`)** | `switchModel('haru')` -> ready | `Haru (Live2D Cubism 4)`, 84 drawables, 42 parameters, 8 expressions (`F01`–`F08`) | **PASS** |
| **OBS Transparent (`bg=transparent`)** | Corner alpha sum = `0` (`omit_background=True`) | Corner alphas `[0, 0, 0, 0]` (`sum = 0`, `109,133` character pixels) | **PASS** |
| **OBS Chroma Key (`bg=chroma`)** | Exact `[0, 255, 0]` across all 4 corners | `[[0, 255, 0], [0, 255, 0], [0, 255, 0], [0, 255, 0]]` | **PASS** |
| **Playwright Runtime Errors** | 0 console errors, 0 page errors, 0 HTTP ≥ 400 | **0 console errors, 0 page errors, 0 HTTP ≥ 400** across all captures | **PASS** |
| **HUD Demo View (`?mode=demo`)** | Clean Avatar Switcher + Import `.zip`/`.model3.json` | Verified unobstructed TopBar, Live2D Cubism 4 badge, and Inspector controls | **PASS** |
| **Zero Lingering Preview Servers** | Port `4185` clean after QA | Confirmed `vite preview` terminated cleanly (`Port 4185 clean`) | **PASS** |

### 2. Per-Capture Live2D Cubism 4 Visual Verification (`qa/screenshots/live2d_*.png`)

| Capture | Model & Pose | Visual Verdict |
| :--- | :--- | :--- |
| `qa/screenshots/live2d_01_neutral.png` | **Hiyori** (`neutral`) | **PASS** — Centered upper-body/full-bust framing with generous headroom, silky-smooth anti-aliased Cubism 4 WebGL rendering, zero halos or clipping. |
| `qa/screenshots/live2d_02_yaw_left.png` | **Hiyori** (`yaw_left`) | **PASS** — Genuine Live2D Cubism 3D head turn left with cheek/bangs parallax and native hair/ribbon physics. |
| `qa/screenshots/live2d_03_yaw_right.png` | **Hiyori** (`yaw_right`) | **PASS** — Symmetric genuine Live2D Cubism 3D head turn right with crisp contours and natural hair sway. |
| `qa/screenshots/live2d_04_pitch_up.png` | **Hiyori** (`pitch_up`) | **PASS** — Clean upward 3D head pitch and warm smile expression. |
| `qa/screenshots/live2d_05_blink.png` | **Hiyori** (`blink`) | **PASS** — Both eyes cleanly closed with crisp lash curves and zero iris ghosting. |
| `qa/screenshots/live2d_06_mouth_open.png` | **Hiyori** (`mouth_open`) | **PASS** — Clean open vowel `'a'` mouth deformation, widened brows, and rightward eye gaze (`eyeX +0.65`). |
| `qa/screenshots/live2d_07_haru.png` | **Haru** (`pitch_up`) | **PASS** — Seamless hot-swap to Haru (Live2D Cubism 4), cleanly centered with comfortable headroom, upward pitch, and smile. |

---

## v2.2 Pro Polish — Touma Kazusa 2.5D Fallback Rig Verification

### 1. Executive Summary
All automated verification gates, unit tests, 18-layer antialiased PSD/Inochi exports, headless Playwright 6-pose captures, zoomed eye-flexibility & neck-turn audits, OBS transparent/chroma checks, and the **Hard Neutral Pixel Fidelity Gate (`SSIM >= 0.98`)** have **PASSED 100%**.

| Gate | Requirement | Measured Result | Status |
| :--- | :--- | :--- | :---: |
| **Neutral Pixel Fidelity (`01_neutral.png`)** | `SSIM(face_roi) >= 0.98` (Mode 2 `expressions`) | **`0.99597`** (`dx=0, dy=0`) | **PASS** |
| **Neutral Pixel Fidelity (OBS Transparent)** | `SSIM(face_roi) >= 0.98`, pure `alpha=0` border | **`0.99600`**, corner alpha sum `0` (`max=0`) | **PASS** |
| **OBS Chroma Key (`#00FF00`)** | Exact `(0, 255, 0)` backdrop, zero halo | `[[0, 255, 0]]` verified across all 4 corners | **PASS** |
| **Anti-Ugly / Zero Synthetic Drawing Ban** | Zero `fit_smooth_skin_field`, `cv2.polylines`, `bilateralFilter`, `top_fade_c` | Verified by `test_no_synthetic_drawing_functions_remain` | **PASS** |
| **Python Pipeline & 3-Mode Tests** | `.venv/bin/pytest pipeline/test_pipeline.py -v` | **7/7 PASSED** (`expressions`, `minimal_cut`, `psd` roundtrip) | **PASS** |
| **Live2D PSD Readback** | `psd-tools` `PSDImage.open` | `1356×2160`, 6 groups, **18/18** non-empty RGBA layers (incl. `Neck`, `ChinShadow`) | **PASS** |
| **TypeScript Strict Check** | `cd app && npx tsc --noEmit` | **0 errors** | **PASS** |
| **Vitest Unit Tests** | `cd app && npm test` | **7 files / 52 tests PASSED** (`rig25d` 18/18, `demoDriver`, `headRotation`, `blendshapeMapper`, `oneEuroFilter`, `live2dAdapter`, `presets`) | **PASS** |
| **Production Build** | `cd app && npm run build` | Clean Vite bundle (`app/dist/` rebuilt & synced with all 18 antialiased layers) | **PASS** |
| **Playwright Runtime Errors** | 0 console errors, 0 page errors, 0 HTTP ≥ 400 | **0 errors** across all 6 poses, detail gaze/half-blink tests, and OBS modes | **PASS** |

---

## 2. v2.2 Pro Polish Upgrades Verified

| Area | v2.2 Pro Polish Enhancement Verified |
| :--- | :--- |
| **Silky-Smooth Anti-Aliasing** | Non-ringing `INTER_CUBIC` + SDF contour smoothing + `sigma=0.55` semi-transparent band AA, Catmull-Rom `cv2.LINE_AA` polygonal cuts, 3-iteration alpha-edge color bleed, HiDPI WebGL `resolution >= 2`, mipmaps + 4× anisotropic filtering. Zoomed audit confirms **zero jagged stair-steps** on sleeves, lapels, jawline, and hair strands. |
| **3D Head XYZ, `Neck` & `ChinShadow`** | Upgraded `>= 8×8` spherical dome `HeadXYWarp` (`Yaw ±26°`, `Pitch ±20°`, `Roll ±18°`) with inner-face vs outer-contour parallax, far-side foreshortening, opposite 3D ear counter-motion on Pitch, dedicated `Neck` (`NeckRotation` lean/shear/stretch pinned at collar), dynamic `ChinShadow` (`0.0` at neutral), and `>= 6×6` `BodyWarp` 3D arc shoulder twist. |
| **Flexible Expressive Eyes & Eyebrows** | 2.2× wider sclera-clipped iris gaze (`AlphaMask` + expanded spotless `EyeGazePatchL/R` + crisp isolated `IrisL/R`), expression-reactive iris scale + `EyeOpenBouncePhysics`, physical eyelid closing deformation, Live2D crescent eye-smile on `pitch_up`, and localized Gaussian eyebrow mobility. |

---

## 3. Refinement Notes Caught & Fixed During QA
1. **v2.2 Round 1 → Round 2 (`Neck.png` residual chin-tip outline):** Round 1 zoomed inspection caught a faint U/V-shaped tan outline from the original chin contour remaining on the exposed `Neck` skin during `yaw_left` and `pitch_up`. Fixed by `@pipeline-antialiased` (shifting `exposed_neck_zone` below `chin_y + 3` with `sigma=2.5` feathering and re-running `pipeline.run_all`), resulting in spotless smooth neck shading across all head poses.
2. **v2.2 Round 1 → Round 2 (Mid-blink `blink=0.5` bangs artifact):** Round 1 close-up test at `blinkLeft=0.5, blinkRight=0.5` caught a pale semi-transparent patch pushed upward over the jet-black bangs. Fixed by `@rig-live2d-ultra` in `Rig25DStage.ts` (replacing upward `-Y` lift on `BlinkOverlayL/R` with inward vertical eyelid squeeze pinned inside the eye socket), leaving bangs crisp and dark throughout mid-blink while keeping neutral (`b=0`) and full blink (`b=1`) 100% untouched.
3. **Zero Leftover Preview Processes:** Confirmed `vite preview --host 127.0.0.1 --port 4182` terminated cleanly with zero orphaned processes.

---

## 4. Per-Pose Visual Verification (`qa/screenshots/`)

| Capture | Pose Parameters | Visual Verdict |
| :--- | :--- | :--- |
| `qa/screenshots/01_neutral.png` | `ParamAngleX/Y/Z=0`, `EyeOpen=1`, `MouthOpen=0` | **PASS** — Pixel-identical to official Touma Kazusa artwork (**`SSIM = 0.99597`**), silky-smooth anti-aliased sleeves/hair/jawline, crisp collar tips, zero halos, all overlays `alpha=0`. |
| `qa/screenshots/02_yaw_left.png` | `Yaw -18°`, `Roll -3°`, `EyeX -0.22` | **PASS** — Expressive 3D cylindrical head foreshortening, far-ear tuck, spotless smooth `Neck` + subtle `ChinShadow`, 3D shoulder arc twist, crown-locked `BackHair`, zero crown/jaw/collar seams. |
| `qa/screenshots/03_yaw_right.png` | `Yaw +18°`, `Roll +3°`, `EyeX +0.22` | **PASS** — Symmetric 3D head turn with preserved V-line chin, smooth crown silhouette, spotless `Neck` skin, and silky-smooth anti-aliased hair & jacket contours. |
| `qa/screenshots/04_pitch_up.png` | `Pitch +12°`, `gentle_smile`, `EyeY +0.16` | **PASS** — Clear upward 3D dome pitch with opposite ear counter-motion, warm Live2D crescent eye-smile + soft blush + `SmileOverlay`, and spotless shaded `Neck` inside collar. |
| `qa/screenshots/05_blink.png` | `ParamEyeLOpen=0`, `ParamEyeROpen=0` | **PASS** — 100% artist-drawn closed eyes (`BlinkOverlayL/R`) with zero iris ghosting; mid-blink (`0.5`) verified clean with dark crisp bangs. |
| `qa/screenshots/06_mouth_open.png` | `MouthOpenY=0.92`, vowel `'a'`, `EyeX +0.65`, `surprised` | **PASS** — Expressive widened surprised eyes + wide sclera-clipped `IrisL/R` gaze via PixiJS v8 `AlphaMask` + artist-drawn open mouth (`MouthOverlay`); strong gaze (`-0.9, +0.4`) verified zero early clipping. |
