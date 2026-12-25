# VTuber 2.5D Studio — Art Direction & 28-Layer Rigging Specification

> **Single Source of Truth** for [`assets/layers/layer_manifest.json`](file:///home/antigravity/J-perm2412/vtuber/assets/layers/layer_manifest.json), automated slicing/inpainting (`pipeline/`), 2.5D PixiJS v8 deformable mesh rigging (`app/src/rig25d/`), and 6-pose visual QA (`qa/`).

---

## 1. Non-Negotiable Art Constraints (Anti-Ugly Rules)

1. **Zero Procedural Character Drawing:** NEVER synthesize the character's head, face, eyes, hair, or body with Three.js primitives, SVG shapes, or Canvas 2D vector drawings. Every visible character pixel MUST come from upscaled, alpha-matted, and inpainted real artwork sliced from [`assets/ref/sprite_shirt_front.png`](file:///home/antigravity/J-perm2412/vtuber/assets/ref/sprite_shirt_front.png).
2. **Mature Early-2010s Japanese Visual Novel Aesthetic:**
   - Tall, poised young-adult **7–7.5 head proportion** (strictly NO chibi, NO moe/childlike round cheeks or oversized round eyes).
   - Slender elongated oval face tapering to a crisp **V-line chin** (measured cheek width `61 px` vs. crown-to-chin height `114 px` -> aspect ratio `0.535`).
   - Cool, poised **almond eyes** with deep midnight-indigo upper iris (`#15234A`) transitioning smoothly to a cool cyan-aqua lower crescent highlight (`#4FD0E8`) and sharp upper-right specular catchlight.
   - Delicate minimalist vertical VN nose line (`#E7E3CB`) and subtle calm mouth line (`#CBC7B4`).
   - Long waist-length **jet-black / deep-navy straight hair** (`#0B1021`, highlight sheen `#22407A`) featuring straight wispy bangs touching the eyebrows and **two iconic long thin cheek-framing sidelocks** hanging cleanly past the chest.
3. **Production Canvas Target:**
   - Primary source resolution: `250 × 398` (`sprite_shirt_front.png`).
   - Target upscaled canvas (`6x`): **`1500 × 2388`** (`height = 2388 >= 2048 px`).
4. **Coordinate & Sign Conventions:**
   - **Laterality (`viewer_space`):** `_l` denotes **viewer's left** (smaller `X`, `x < 0.5`); `_r` denotes **viewer's right** (larger `X`, `x > 0.5`). This matches mirrored webcam tracking, Pose Lab `Blink L` / `Blink R` sliders, and `yaw_left` / `yaw_right`.
   - **Head Pose Signs:**
     - `yaw ∈ [-35°, +35°]`: negative = look viewer-left (`yaw_left`), positive = look viewer-right (`yaw_right`).
     - `pitch ∈ [-25°, +25°]`: positive = look up (`pitch_up`), negative = look down.
     - `roll ∈ [-25°, +25°]`: positive = tilt clockwise on screen.

---

## 2. Reference Artwork Analysis (`assets/ref/`)

All four reference assets in [`assets/ref/manifest.json`](file:///home/antigravity/J-perm2412/vtuber/assets/ref/manifest.json) were inspected visually and programmatically:

| File | Resolution | Mode & Alpha Inspection | Pipeline & Art Direction Role |
|---|---|---|---|
| [`sprite_shirt_front.png`](file:///home/antigravity/J-perm2412/vtuber/assets/ref/sprite_shirt_front.png) | `250 × 398` | `RGBA`, **fully opaque** (`alpha_min=255, alpha_max=255`), pure white `#FFFFFF` exterior background (`1007/1296` exact `#FFFFFF` border pixels). Foreground bounds: `x=[30..249], y=[0..397]`. | **Primary slicing source.** Clean neutral front-facing half-body sprite: standing-collar tailored white shirt, diagonal burgundy leather belt with gold buckle, dark houndstooth skirt, straight wispy bangs, and two long thin sidelocks hanging past the chest (`y=62..251`). |
| [`sprite_blazer_front.png`](file:///home/antigravity/J-perm2412/vtuber/assets/ref/sprite_blazer_front.png) | `256 × 300` | `RGBA`, opaque (`alpha=255`), pure white `#FFFFFF` background. | **Color & facial consistency reference.** Confirms the cool deep-navy/cyan iris gradient (`#1D6A94` -> `#6CC3D4`/`#74CED9`), calm poised neutral expression, straight bangs, and long sidelock thickness. Optional future uniform blazer outfit swap. |
| [`ref_blazer_dynamic.png`](file:///home/antigravity/J-perm2412/vtuber/assets/ref/ref_blazer_dynamic.png) | `381 × 524` | `RGBA`, opaque (`alpha=255`), painted light-blue illustration background. | **Hair physics & gentle smile reference.** Demonstrates silky straight multi-ribbon dark-navy hair motion with sweeping glossy `#22407A` highlights, plus the target **`gentle_smile`** open-mouth VN curve (clean compact coral-pink interior, subtle upward cheek lift, softened lower eyelid). |
| [`ref_dress_piano.png`](file:///home/antigravity/J-perm2412/vtuber/assets/ref/ref_dress_piano.png) | `1277 × 713` | `RGBA`, opaque (`alpha=255`), full high-res CG scene. | **Midnight Piano Lighting & VFX reference.** Defines the nocturnal blue-violet backdrop atmosphere, cool `#7A8CFF` (sampled `#9A91EF`–`#9FA0ED` glow peaks) rim aura along dark hair silhouettes, delicate floating light motes, and subtle melancholic/blush cheek warmth. |

### Critical Matting Discovery on `sprite_shirt_front.png`
- Even though `sprite_shirt_front.png` is stored as `RGBA`, its alpha channel is **100% opaque (`255`)** against a `#FFFFFF` background.
- Because the character wears a **pure white shirt (`#FFFFFF` highlights)** bordered by **jet-black hair (`#0B1021`)**, global white-color keying is strictly forbidden (it would punch holes in the shirt!).
- `pipeline/upscale_and_matte.py` MUST use **border-seeded flood-fill exterior background removal** (plus clean detection of enclosed exterior background pockets between back hair, shoulders, and outer sleeves) combined with **foreground color decontamination** on all semi-transparent hair edge pixels (`0 < alpha < 255`) so zero white/grey halos ever appear around black hair on dark (`#0A0F24`) or chroma (`#00FF00`) backgrounds.

---

## 3. Exact Color Palette

Combines the canonical design hex tokens from `assets/ref/manifest.json` with exact median/accent pixel samples verified on `sprite_shirt_front.png`:

| Category | Token (`layer_manifest.json`) | Hex | RGB | Source & Usage |
|---|---|---|---|---|
| **Skin** | `skin_base` | `#FFFBEA` | `(255, 251, 234)` | Sampled face/cheek base skin; forehead & eye inpainting target on `head_base`. |
| **Skin** | `skin_shadow` | `#F5DBC0` | `(245, 219, 192)` | Sampled under-chin neck shadow; neck & jawline gradient shading. |
| **Skin** | `skin_ear_shadow` | `#DFCCC0` | `(223, 204, 192)` | Sampled inner ear & cheek-to-ear shadow transition. |
| **Skin** | `blush_rose` | `#F5A8B0` | `(245, 168, 176)` | Soft VN cheek blush gradient on `blush_overlay`. |
| **Face Line** | `nose_line` | `#E7E3CB` | `(231, 227, 203)` | Sampled delicate vertical VN nose bridge/shadow line. |
| **Face Line** | `mouth_line` | `#CBC7B4` | `(203, 199, 180)` | Sampled neutral closed mouth stroke (`#E1DDCC` antialiased edge). |
| **Mouth** | `mouth_interior_dark` | `#A64B58` | `(166, 75, 88)` | Upper open-mouth cavity shadow matching `ref_blazer_dynamic.png`. |
| **Mouth** | `mouth_interior_warm` | `#E89CA4` | `(232, 156, 164)` | Lower warm coral-pink tongue/cavity gradient for open vowels. |
| **Hair** | `hair_base` | `#0B1021` | `(11, 16, 33)` | Canonical jet-black / deep-navy hair base & foreground edge decontamination color. |
| **Hair** | `hair_deep_shadow` | `#060A11` | `(6, 10, 17)` | Sampled deepest hair shadow in back hair & sidelock core. |
| **Hair** | `hair_sampled_mid` | `#171C33` | `(23, 28, 51)` | Sampled crown & eyebrow stroke mid-dark navy. |
| **Hair** | `hair_highlight` | `#22407A` | `(34, 64, 122)` | Canonical deep royal-navy hair sheen band. |
| **Hair** | `hair_highlight_sampled` | `#5A6A92` | `(90, 106, 146)` | Sampled crown & sidelock specular highlight crest. |
| **Eyes** | `eye_dark` | `#15234A` | `(21, 35, 74)` | Canonical upper iris dark indigo (`#0C0A20` pupil core sampled). |
| **Eyes** | `eye_cyan_accent` | `#4FD0E8` | `(79, 208, 232)` | Canonical lower iris cyan glow (`#719DB5`–`#B8DFEF` sampled crescent). |
| **Eyes** | `sclera_white` | `#FBFBF3` | `(251, 251, 243)` | Sampled clean sclera white for iris-removed `eye_white_l/r`. |
| **Eyes** | `sclera_shadow` | `#A3A2BB` | `(163, 162, 187)` | Sampled cool lavender-grey upper-lid cast shadow on sclera. |
| **Eyes** | `eyelash_dark` | `#0C0A1A` | `(12, 10, 26)` | Sampled thick upper eyelash & lower lash line ink. |
| **Outfit** | `shirt_white` | `#FFFFFF` | `(255, 255, 255)` | Sampled white dress shirt base (strictly protected during alpha matting!). |
| **Outfit** | `shirt_shadow` | `#B6BAC6` | `(182, 186, 198)` | Sampled cool steel-grey shirt fold shadow (`#B4BAC8` standing collar). |
| **Outfit** | `belt_red_base` | `#9D364F` | `(157, 54, 79)` | Sampled burgundy-red diagonal belt lit surface (`#601E35` shadow). |
| **Outfit** | `belt_buckle_gold` | `#E1B59F` | `(225, 181, 159)` | Sampled warm brass/gold belt buckle highlight (`#F8E2B3` specular). |
| **Outfit** | `skirt_dark` / `skirt_light` | `#1D2335` / `#515769` | `(29, 35, 53)` / `(81, 87, 105)` | Sampled dark charcoal-navy houndstooth skirt pattern. |
| **VFX / OBS** | `rim_light_vfx` | `#7A8CFF` | `(122, 140, 255)` | Midnight piano rim aura & floating light particles (`ref_dress_piano.png`). |
| **VFX / OBS** | `chroma_key` | `#00FF00` | `(0, 255, 0)` | Pure OBS green screen background mode (particles disabled). |

---

## 4. Mature Proportion Rules & Pixel-Verified Landmarks

### Measured Anatomical Proportions (`sprite_shirt_front.png`, `250 × 398`)
- **Crown-to-Chin Head Height:** `y = 0` to `y = 114` = `114 px` (`684 px` at 6x).
- **Canvas Framing:** `398 px / 114 px = 3.49 heads` (classic VN standing half-body framing corresponding to a `7.0–7.5` head full-body figure).
- **Face Aspect Ratio:** Cheekbone width `61 px` (`x = 99..160`) / Head height `114 px` = `0.535` (slender mature oval).
- **Inter-Pupillary Distance (IPD):** `38.1 px` (`228.7 px` at 6x); iris size `13 × 14 px` (`78 × 84 px` at 6x), preserving compact mature almond eyes (`iris_width / face_width = 0.213`, far slimmer than chibi `~0.32+`).
- **Base Head Tilt:** Subtle natural poise tilt of `+4.5°` (viewer-right eye `3 px` lower than viewer-left eye).
- **Shoulder Width:** `143 px` (`x = 57.5..200.5`) -> `1.25×` head height (graceful slender female tailoring).
- **Sidelock Length:** `~184 px` vertical drop (`y = 66..250`, hanging `110 px` past the shoulders/collar and well past mid-chest).

### Verified Landmark Coordinate Table
Every landmark below was visually verified against pixel-grid overlays (`/tmp/landmarks_check.png` and `/tmp/landmarks_face_check.png`) generated directly from `assets/layers/layer_manifest.json`:

| Landmark ID | Raw `250×398` (px) | Normalized `[0..1]` | Target 6x `1500×2388` (px) |
|---|---|---|---|
| `head_crown` | `(132.0, 4.0)` | `(0.528000, 0.010050)` | `(792, 24)` |
| `eye_l_center` | `(109.5, 74.0)` | `(0.438000, 0.185930)` | `(657, 444)` |
| `eye_l_outer` / `eye_l_inner` | `(100.0, 71.0)` / `(119.0, 74.0)` | `(0.400000, 0.178392)` / `(0.476000, 0.185930)` | `(600, 426)` / `(714, 444)` |
| `iris_l_center` | `(111.0, 73.5)` | `(0.444000, 0.184673)` | `(666, 441)` |
| `eye_r_center` | `(150.5, 76.5)` | `(0.602000, 0.192211)` | `(903, 459)` |
| `eye_r_inner` / `eye_r_outer` | `(141.0, 76.0)` / `(161.0, 74.0)` | `(0.564000, 0.190955)` / `(0.644000, 0.185930)` | `(846, 456)` / `(966, 444)` |
| `iris_r_center` | `(149.0, 76.5)` | `(0.596000, 0.192211)` | `(894, 459)` |
| `eyebrow_l_center` | `(111.0, 64.5)` | `(0.444000, 0.162060)` | `(666, 387)` |
| `eyebrow_r_center` | `(149.0, 67.5)` | `(0.596000, 0.169598)` | `(894, 405)` |
| `nose_bridge` / `nose_tip` | `(128.0, 84.0)` / `(128.0, 95.0)` | `(0.512000, 0.211055)` / `(0.512000, 0.238693)` | `(768, 504)` / `(768, 570)` |
| `mouth_left` / `mouth_center` / `mouth_right` | `(125.0, 101.0)` / `(127.5, 100.5)` / `(130.5, 101.0)` | `(0.500000, 0.253769)` / `(0.510000, 0.252513)` / `(0.522000, 0.253769)` | `(750, 606)` / `(765, 603)` / `(783, 606)` |
| `chin_tip` | `(127.5, 114.0)` | `(0.510000, 0.286432)` | `(765, 684)` |
| `jawline_l_cheek` / `jawline_l_mid` | `(99.5, 86.0)` / `(110.5, 101.0)` | `(0.398000, 0.216080)` / `(0.442000, 0.253769)` | `(597, 516)` / `(663, 606)` |
| `jawline_r_mid` / `jawline_r_cheek` | `(145.5, 102.0)` / `(159.0, 88.0)` | `(0.582000, 0.256281)` / `(0.636000, 0.221106)` | `(873, 612)` / `(954, 528)` |
| `ear_l_center` / `ear_r_center` | `(84.0, 76.0)` / `(174.0, 79.0)` | `(0.336000, 0.190955)` / `(0.696000, 0.198492)` | `(504, 456)` / `(1044, 474)` |
| `head_pivot` | `(128.5, 111.0)` | `(0.514000, 0.278894)` | `(771, 666)` |
| `neck_pivot` | `(128.5, 128.0)` | `(0.514000, 0.321608)` | `(771, 768)` |
| `collar_center` | `(127.5, 125.0)` | `(0.510000, 0.314070)` | `(765, 750)` |
| `shoulder_l` / `shoulder_r` | `(57.5, 138.0)` / `(200.5, 143.5)` | `(0.230000, 0.346734)` / `(0.802000, 0.360553)` | `(345, 828)` / `(1203, 861)` |
| `arm_l_pivot` / `arm_r_pivot` | `(68.0, 146.0)` / `(189.0, 150.0)` | `(0.272000, 0.366834)` / `(0.756000, 0.376884)` | `(408, 876)` / `(1134, 900)` |
| `torso_pivot` | `(128.0, 355.0)` | `(0.512000, 0.891960)` | `(768, 2130)` |
| `belt_buckle_center` | `(148.0, 310.0)` | `(0.592000, 0.778894)` | `(888, 1860)` |
| `bang_line_left` / `center` / `right` | `(98.0, 64.0)` / `(130.0, 65.5)` / `(162.0, 68.5)` | `(0.392, 0.161)` / `(0.520, 0.165)` / `(0.648, 0.172)` | `(588, 384)` / `(780, 393)` / `(972, 411)` |
| `sidelock_l_root` / `mid` / `tip` | `(91.0, 66.0)` / `(87.0, 160.0)` / `(78.5, 250.0)` | `(0.364, 0.166)` / `(0.348, 0.402)` / `(0.314, 0.628)` | `(546, 396)` / `(522, 960)` / `(471, 1500)` |
| `sidelock_r_root` / `mid` / `tip` | `(168.5, 68.0)` / `(167.5, 165.0)` / `(174.0, 250.5)` | `(0.674, 0.171)` / `(0.670, 0.415)` / `(0.696, 0.629)` | `(1011, 408)` / `(1005, 990)` / `(1044, 1503)` |

---

## 5. 28-Layer Z-Order, Hierarchy & Parallax Architecture

### Skeletal & Deformer Hierarchy

```mermaid
flowchart TD
    Root["root (Canvas 1500×2388)"] --> Body["body: body_torso (z=30)"]
    Body --> ArmL["arm_l (z=20)"]
    Body --> ArmR["arm_r (z=21)"]
    Body --> Neck["neck (z=40)"]
    Neck --> Head["head: head_base (z=50)"]

    Head --> BgHair["bg_hair_back (z=10, depth -0.45, 5-joint)"]
    Head --> EarL["ear_l (z=45, depth -0.22)"]
    Head --> EarR["ear_r (z=46, depth -0.22)"]
    Head --> Blush["blush_overlay (z=55, opacity=0)"]
    Head --> Nose["nose (z=58, depth +0.75)"]
    Head --> BrowL["eyebrow_l (z=70)"]
    Head --> BrowR["eyebrow_r (z=71)"]
    Head --> Mouth["Mouth: mouth_inside (72) / lower_lip (73) / upper_lip (74)"]
    Head --> SideL["hair_sidelock_l (z=80, 5-joint)"]
    Head --> SideR["hair_sidelock_r (z=81, 5-joint)"]
    Head --> BangL["hair_bangs_l (z=85, 3-joint)"]
    Head --> BangR["hair_bangs_r (z=86, 3-joint)"]
    Head --> BangC["hair_bangs_center (z=88, 3-joint)"]

    Head --> EyeL["eye_l socket"]
    EyeL --> EWL["eye_white_l (z=60, mask)"]
    EyeL --> IrisL["iris_l (z=62, mask_by=eye_white_l)"]
    EyeL --> ELL["eyelid_lower_l (z=64)"]
    EyeL --> EUL["eyelash_upper_l (z=66)"]

    Head --> EyeR["eye_r socket"]
    EyeR --> EWR["eye_white_r (z=61, mask)"]
    EyeR --> IrisR["iris_r (z=63, mask_by=eye_white_r)"]
    EyeR --> ELR["eyelid_lower_r (z=65)"]
    EyeR --> EUR["eyelash_upper_r (z=67)"]
```

### Parallax Displacement Formula
At `1500 × 2388`, base parallax excursion amplitudes are `yaw_max_px = 54` (for `±30°` yaw) and `pitch_max_px = 38` (for `±20°` pitch):

```text
dx_px = (yaw_deg / 30) * yaw_max_px * parallax.yaw_x + (pitch_deg / 20) * pitch_max_px * parallax.pitch_x
dy_px = (yaw_deg / 30) * yaw_max_px * parallax.yaw_y - (pitch_deg / 20) * pitch_max_px * parallax.pitch_y
```

Because `dy_px` subtracts `pitch_y`, positive `pitch_y` (front facial layers) moves **UP** on screen (`dy < 0`) when `pitch > 0` (`pitch_up`), while negative `pitch_y` (`bg_hair_back = -0.45`, `ear_l/r = -0.18`) moves **DOWN** (`dy > 0`), delivering immediate, unmistakable 3D cranial depth.

### Complete 28-Layer Specification Table (Bottom-to-Top)

| # | `id` | PSD Group | `parent` | `z` | Canvas BBox `1500×2388` (`x, y, w, h`) | Canvas Pivot (`x, y`) | Parallax (`yaw_x, pitch_y, depth_z`) | Mask | Grid | Physics |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `bg_hair_back` | `Hair` | `head` | 10 | `180, 0, 1320, 2196` | `774, 192` | `-0.45, -0.45, -0.45` | — | `10×16` | 5j (`k=0.32, d=0.86, w=0.65`) |
| 2 | `arm_l` | `Body` | `body` | 20 | `180, 816, 336, 1572` | `408, 876` | `-0.04, -0.04, -0.12` | — | `6×12` | — |
| 3 | `arm_r` | `Body` | `body` | 21 | `990, 852, 330, 1536` | `1134, 900` | `-0.04, -0.04, -0.12` | — | `6×12` | — |
| 4 | `body_torso` | `Body` | `root` | 30 | `312, 684, 906, 1704` | `768, 2130` | `+0.04, +0.04, -0.05` | — | `10×14` | — |
| 5 | `neck` | `Body` | `body` | 40 | `672, 600, 198, 216` | `771, 768` | `+0.08, +0.05, 0.00` | — | `6×8` | — |
| 6 | `ear_l` | `Head` | `head` | 45 | `480, 396, 114, 150` | `570, 468` | `-0.22, -0.18, -0.22` | — | `4×6` | — |
| 7 | `ear_r` | `Head` | `head` | 46 | `954, 414, 120, 150` | `978, 486` | `-0.22, -0.18, -0.22` | — | `4×6` | — |
| 8 | `head_base` | `Head` | `neck` | 50 | `564, 204, 432, 492` | `771, 666` | `+0.16, +0.14, +0.10` | — | `12×14` | — |
| 9 | `blush_overlay` | `Head` | `head` | 55 | `600, 480, 348, 90` | `774, 525` | `+0.42, +0.38, +0.38` | — | `8×4` | — (`alpha=0`) |
| 10 | `nose` | `Head` | `head` | 58 | `750, 492, 42, 84` | `768, 537` | `+0.75, +0.72, +0.75` | — | `4×6` | — |
| 11 | `eye_white_l` | `Eyes` | `eye_l` | 60 | `594, 396, 132, 96` | `657, 444` | `+0.48, +0.48, +0.48` | — | `8×6` | — |
| 12 | `eye_white_r` | `Eyes` | `eye_r` | 61 | `840, 408, 132, 102` | `903, 459` | `+0.48, +0.48, +0.48` | — | `8×6` | — |
| 13 | `iris_l` | `Eyes` | `eye_l` | 62 | `624, 396, 84, 90` | `666, 441` | `+0.55, +0.55, +0.55` | `eye_white_l` | `6×6` | — |
| 14 | `iris_r` | `Eyes` | `eye_r` | 63 | `852, 414, 84, 90` | `894, 459` | `+0.55, +0.55, +0.55` | `eye_white_r` | `6×6` | — |
| 15 | `eyelid_lower_l` | `Eyes` | `eye_l` | 64 | `612, 474, 96, 36` | `657, 489` | `+0.52, +0.52, +0.52` | — | `8×4` | — |
| 16 | `eyelid_lower_r` | `Eyes` | `eye_r` | 65 | `858, 486, 96, 42` | `906, 507` | `+0.52, +0.52, +0.52` | — | `8×4` | — |
| 17 | `eyelash_upper_l` | `Eyes` | `eye_l` | 66 | `576, 378, 150, 66` | `657, 402` | `+0.58, +0.58, +0.58` | — | `10×6` | — |
| 18 | `eyelash_upper_r` | `Eyes` | `eye_r` | 67 | `834, 396, 156, 66` | `903, 417` | `+0.58, +0.58, +0.58` | — | `10×6` | — |
| 19 | `eyebrow_l` | `Head` | `head` | 70 | `594, 366, 144, 42` | `666, 387` | `+0.54, +0.54, +0.54` | — | `8×4` | — |
| 20 | `eyebrow_r` | `Head` | `head` | 71 | `822, 384, 150, 42` | `894, 405` | `+0.54, +0.54, +0.54` | — | `8×4` | — |
| 21 | `mouth_inside` | `Mouth` | `head` | 72 | `726, 594, 84, 54` | `765, 612` | `+0.58, +0.58, +0.58` | — | `6×6` | — (`alpha=0`) |
| 22 | `mouth_lower_lip` | `Mouth` | `head` | 73 | `720, 600, 96, 48` | `765, 612` | `+0.62, +0.62, +0.62` | — | `8×4` | — |
| 23 | `mouth_upper_lip` | `Mouth` | `head` | 74 | `720, 588, 96, 36` | `765, 603` | `+0.64, +0.64, +0.64` | — | `8×4` | — |
| 24 | `hair_sidelock_l` | `Hair` | `head` | 80 | `444, 372, 138, 1140` | `546, 396` | `+0.34, +0.30, +0.34` | — | `6×16` | 5j (`k=0.42, d=0.84, w=0.90`) |
| 25 | `hair_sidelock_r` | `Hair` | `head` | 81 | `978, 384, 102, 1134` | `1011, 408` | `+0.34, +0.30, +0.34` | — | `6×16` | 5j (`k=0.42, d=0.84, w=0.90`) |
| 26 | `hair_bangs_l` | `Hair` | `head` | 85 | `348, 0, 444, 432` | `648, 84` | `+0.28, +0.28, +0.30` | — | `8×10` | 3j (`k=0.62, d=0.82, w=0.55`) |
| 27 | `hair_bangs_r` | `Hair` | `head` | 86 | `768, 0, 426, 498` | `912, 84` | `+0.28, +0.28, +0.30` | — | `8×10` | 3j (`k=0.62, d=0.82, w=0.55`) |
| 28 | `hair_bangs_center` | `Hair` | `head` | 88 | `576, 72, 408, 366` | `780, 108` | `+0.42, +0.42, +0.42` | — | `10×10` | 3j (`k=0.68, d=0.84, w=0.50`) |

---

## 6. Occlusion & Inpainting Map (`pipeline/slice_and_inpaint.py`)

To guarantee **zero torn seams**, **zero ghosting**, and **zero white halos** across all 6 QA poses, the slicing/inpainting pipeline MUST cleanly restore every occluded region below:

1. **Behind Straight & Side Bangs (`head_base` forehead `y=34..72`):**
   - Restore continuous smooth VN skin (`#FFFBEA`) across the entire forehead and temples up to `y=34` so hair sway and pitch/yaw NEVER expose dark hair stains or background transparency above the eyebrows.
   - Maintain generous overlap between `hair_bangs_l` (`x=58..132`), `hair_bangs_r` (`x=128..199`), and `hair_bangs_center` (`x=96..164`) across the upper crown so bangs NEVER split apart during head turn.
2. **Behind Eyes, Eyebrows, Nose & Mouth (`head_base`):**
   - Completely inpaint OUT `eye_white_l/r`, `iris_l/r`, `eyelash_upper_l/r`, `eyelid_lower_l/r`, `eyebrow_l/r`, `nose`, and `mouth_*` to smooth, blemish-free VN skin (`#FFFBEA` with gentle `#F5DBC0` perimeter contour).
   - **Zero Eye Ghosting Guarantee:** When `blink = 1`, the skin revealed above the closed `eyelash_upper_l/r` is 100% pure `head_base` skin with ZERO dark iris or sclera remnants!
3. **Behind Irises (`eye_white_l`, `eye_white_r`):**
   - Completely remove the dark iris inside each sclera contour and fill smooth sclera white (`#FBFBF3`) with the subtle upper-lid lavender-grey shadow (`#A3A2BB`). When `iris_l/r` translates (`eyeX ∈ [-1, 1]`, `eyeY ∈ [-1, 1]`), no duplicate dark halo remains behind it.
   - Complete the top 2 raw px (`12 canvas px`) of each iris oval tucked beneath the upper eyelash so looking downward never shows a flat chopped iris top.
4. **Behind Both Long Thin Sidelocks (`body_torso`, `arm_l`, `arm_r`, `ear_l`, `ear_r`, `neck`):**
   - On `body_torso` & sleeves: remove the two dark vertical hair strips (`left x=75..94, y=126..251`; `right x=164..178, y=130..251`) and cleanly reconstruct the crisp white shirt (`#FFFFFF`), shoulder outlines, and cool `#B6BAC6` cloth folds underneath so swaying sidelocks reveal spotless shirt fabric!
   - On `ear_l` & `ear_r`: bridge the exposed outer ear pinnae across the vertical sidelock bands (`x=86..94` left, `x=165..171` right) so ears stay intact during yaw.
5. **Behind Chin & Collar (`neck`):**
   - Extend smooth shaded neck skin (`#F5DBC0` -> `#FFFBEA`) upward behind the V-line chin to `y=100` (`600 px`) and downward behind the standing shirt collar to `y=136` (`816 px`). Guarantees ZERO torn neck gap at `pitch_up (+15°)` or `yaw (±25°)`.
6. **Behind Head, Neck & Shoulders (`bg_hair_back`):**
   - Fill solid continuous deep-navy hair (`#0B1021` / `#060A11`) seamlessly behind the head, neck, shoulders, and upper torso (`y=0..260`) so `-0.45` negative parallax NEVER opens a transparent slit along the neck or jaw.
7. **Edge Color Decontamination (Zero White Halos):**
   - Every dark hair layer (`bg_hair_back`, `hair_sidelock_l/r`, `hair_bangs_l/r/center`) and eyelash layer (`eyelash_upper_l/r`, `eyelid_lower_l/r`) MUST replace semi-transparent edge RGB (`0 < alpha < 255`) with nearby pure foreground hair/ink color (`#0B1021` / `#0C0A1A`) so zero white-background or beige-skin fringes survive alpha compositing.

---

## 7. Expression, Vowel & QA Pose Reference

### Five Expression Presets (Hotkeys `1`–`5`)

| Key | Preset ID | Vietnamese Label | Target Layer & Rig Behavior | Reference Basis |
|---|---|---|---|---|
| `1` | `calm` | Điềm tĩnh | Neutral brows, poised almond gaze, `blush_overlay.alpha = 0.0`, flat calm neutral mouth line. | `sprite_shirt_front.png`, `sprite_blazer_front.png` |
| `2` | `gentle_smile` | Cười nhẹ | Subtle upward mouth corner lift (`mouth_upper_lip` gentle arc), subtle `eyelid_lower_l/r` rise (+10%), `blush_overlay.alpha = 0.35`, relaxed slightly lifted eyebrows. | `ref_blazer_dynamic.png` |
| `3` | `blush` | Đỏ mặt | `blush_overlay.alpha = 0.85`, very subtle shy brow inner-lift, slight eye soften/narrow, delicate closed or tiny open mouth. | `ref_dress_piano.png` |
| `4` | `melancholic` | U sầu | Inner eyebrow ends lifted +8° (`eyebrow_l` tilt CCW, `eyebrow_r` tilt CW), slight upper-eyelid droop (`blink = 0.14`), subtle downward mouth dip, `blush_overlay.alpha = 0.15`. | `ref_dress_piano.png` |
| `5` | `surprised` | Ngạc nhiên | Eyebrows raised cleanly (+18% height), `eye_white_l/r` widened +8% vertically, `iris_l/r` subtly scaled to `0.94` for crisp focus, `blush_overlay.alpha = 0.10`. | Early-2010s VN reaction standard |

### Vowel Mouth Shapes (`mouthOpen ∈ [0, 1]`)
All open vowel shapes remain strictly within `x ∈ [726..810], y ∈ [594..648]` (canvas px) so the lower lip ALWAYS stays well above `chin_tip (y = 684)` and preserves the slender V-line chin:
- **`neutral`:** `mouth_inside.alpha = 0`, crisp neutral closed line on `mouth_upper_lip`.
- **`a`:** Tallest balanced oval opening (width `~1.0×`, height `~1.0×`), warm rose-coral interior cleanly visible.
- **`i`:** Wide horizontal smiling slit (width `~1.25×`, height `~0.42×`), crisp upper lip highlight.
- **`u`:** Compact narrow pursed oval (width `~0.55×`, height `~0.55×`).
- **`e`:** Medium wide gentle-open shape (width `~1.12×`, height `~0.68×`).
- **`o`:** Rounded vertical oval (width `~0.72×`, height `~0.92×`).

### Six Visual QA Verification Poses (`qa/screenshots/`)
1. `01_neutral.png`: Calm poise, zero halos on midnight `#0A0F24` & `#00FF00` chroma, crisp pixel fidelity to `sprite_shirt_front.png`.
2. `02_yaw_left.png` (`yaw=-25°, roll=-3°, eyeX=-0.25`): Nose/eyes/mouth shift viewer-left, `bg_hair_back` shifts viewer-right (`-0.45`), left ear tucks cleanly, sidelocks sway smoothly, zero neck/crown gaps.
3. `03_yaw_right.png` (`yaw=+25°, roll=+3°, eyeX=+0.25`): Mirror of `yaw_left`, zero seams or shirt holes under swaying sidelocks.
4. `04_pitch_up.png` (`pitch=+15°, eyeY=+0.2, mouthOpen=0.12, gentle_smile`): Facial features shift up, `bg_hair_back` shifts down, continuous neck skin under chin with zero tear.
5. `05_blink.png` (`blinkLeft=1, blinkRight=1`): `eye_white_l/r` collapsed, `iris_l/r` 100% clipped/hidden, `eyelash_upper_l/r` gracefully curved downward meeting `eyelid_lower_l/r`, spotless `head_base` skin above lashes (ZERO eye ghosting!).
6. `06_mouth_open.png` (`mouthOpen=0.92, vowel='a', eyeX=+0.65, surprised`): Clean anime open mouth cavity inside chin bounds, right-gazing irises strictly clipped within almond sclera masks, raised brows.
