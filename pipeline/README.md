# Automated 2.5D VTuber Slicing, Inpainting & Live2D/Inochi Export Pipeline

Deterministic Python CLI pipeline that transforms the native reference sprite (`assets/ref/sprite_shirt_front.png`, `250×398`) into a production-ready **1500×2388 (6×)** 28-layer Live2D / Inochi2D / PixiJS v8 2.5D avatar rig using **100% real upscaled artwork pixels** (zero procedural character drawing).

## Modules

| Module | Responsibility |
| --- | --- |
| [`upscale_and_matte.py`](upscale_and_matte.py) | White-shirt-safe border flood-fill matting, neutral-white hair-gap removal, analytical foreground color decontamination (zero white halos on `#0B1021` hair), and progressive multi-stage anime edge-preserving super-resolution (`>=2048px` height). |
| [`slice_and_inpaint.py`](slice_and_inpaint.py) | Reads `assets/layers/layer_manifest.json` and slices + seamlessly inpaints all 28 layers (`bg_hair_back`, `arm_l/r`, `body_torso`, `neck`, `ear_l/r`, `head_base`, `blush_overlay`, `nose`, `eye_white_l/r`, `iris_l/r`, `eyelid_lower_l/r`, `eyelash_upper_l/r`, `eyebrow_l/r`, `mouth_inside`, `mouth_lower_lip`, `mouth_upper_lip`, `hair_sidelock_l/r`, `hair_bangs_l/r/center`), writes `assets/layers/rig_data.json`, and syncs runtime assets to `app/public/character/`. |
| [`export_psd.py`](export_psd.py) | Exports grouped Live2D Cubism / Inochi Creator PSD (`assets/exports/character_live2d_ready.psd`) with groups `Hair_Back`, `Body`, `Head`, `Eyes`, `Mouth`, `Hair` and verifies structural + pixel integrity via `psd-tools` readback. |
| [`export_inochi_template.py`](export_inochi_template.py) | Generates Inochi2D-compatible node hierarchy, clipping mask bindings, physics chains, and parameter ranges at `assets/exports/inochi_template.json`. |
| [`run_all.py`](run_all.py) | Single-command end-to-end runner executing all stages in order. |
| [`test_pipeline.py`](test_pipeline.py) | Pytest unit & integration regression suite covering schema integrity, public asset sync, zero white halos on hair, zero eye ghosting on `head_base` & `eye_white`, white-shirt inpainting behind sidelocks, PSD readback, and Inochi2D template validity. |

## Usage

```bash
# 1. Run full pipeline (upscale -> matte -> slice -> inpaint -> sync app/public -> PSD -> Inochi)
.venv/bin/python pipeline/run_all.py

# 2. Run automated regression tests
.venv/bin/pytest pipeline/test_pipeline.py -v
```

## Outputs

- `assets/layers/*.png` — 28 trimmed transparent RGBA layers (1500×2388 canvas space)
- `assets/layers/rig_data.json` — Runtime rig metadata consumed by PixiJS v8 `Rig25DStage`
- `app/public/character/layers/*.png` & `app/public/character/rig_data.json` — Synced browser runtime copies
- `assets/exports/character_live2d_ready.psd` — Grouped PSD ready for Live2D Cubism / Inochi Creator
- `assets/exports/inochi_template.json` — Inochi2D node tree, clipping masks, and spring physics template
