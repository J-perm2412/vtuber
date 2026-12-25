#!/usr/bin/env python3
"""
Single-Command 2.5D VTuber Automated Asset Pipeline Runner.

Executes end-to-end:
  1. Upscale `assets/ref/sprite_shirt_front.png` (>=2048px height) & zero-halo alpha matte
  2. Slice & seamlessly inpaint all 28 Live2D/Inochi2D layers from `layer_manifest.json`
  3. Generate `assets/layers/rig_data.json` & sync runtime assets to `app/public/character/`
  4. Export & verify grouped PSD at `assets/exports/character_live2d_ready.psd`
  5. Export Inochi2D template at `assets/exports/inochi_template.json`

Usage:
  .venv/bin/python -m pipeline.run_all
  # or
  .venv/bin/python pipeline/run_all.py
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict

# Ensure repo root is importable when invoked as `python3 pipeline/run_all.py`
REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from pipeline.export_inochi_template import export_inochi_template
from pipeline.export_psd import export_psd
from pipeline.slice_and_inpaint import slice_and_inpaint_all
from pipeline.upscale_and_matte import upscale_and_matte


def run_pipeline(
    manifest_path: Path | str = "assets/layers/layer_manifest.json",
    layers_dir: Path | str = "assets/layers",
    public_dir: Path | str = "app/public/character",
    psd_output: Path | str = "assets/exports/character_live2d_ready.psd",
    inochi_output: Path | str = "assets/exports/inochi_template.json",
) -> Dict[str, Any]:
    t0 = time.perf_counter()
    manifest_p = Path(manifest_path)
    layers_p = Path(layers_dir)
    public_p = Path(public_dir)

    with manifest_p.open("r", encoding="utf-8") as f:
        manifest = json.load(f)

    canvas_w = int(manifest["canvas_size"]["width"])
    canvas_h = int(manifest["canvas_size"]["height"])
    source_image = str(manifest["source_image"])

    if canvas_h < 2048:
        raise ValueError(f"Canvas height must be >= 2048px per AGENTS.md (got {canvas_h})")

    print(f"[1/4] Upscaling & matting {source_image} -> {canvas_w}x{canvas_h} RGBA...")
    master_rgba = upscale_and_matte(source_image, canvas_w, canvas_h)

    print(f"[2/4] Slicing & seamlessly inpainting {len(manifest['layers'])} layers...")
    slice_summary = slice_and_inpaint_all(
        manifest_path=manifest_p,
        layers_out_dir=layers_p,
        public_char_dir=public_p,
        master_rgba=master_rgba,
    )

    rig_data_p = layers_p / "rig_data.json"

    print(f"[3/4] Exporting & verifying grouped Live2D PSD -> {psd_output}...")
    psd_summary = export_psd(
        rig_data_path=rig_data_p,
        layers_dir=layers_p,
        output_path=psd_output,
        verify=True,
    )

    print(f"[4/4] Exporting Inochi2D rig template -> {inochi_output}...")
    inochi_template = export_inochi_template(
        rig_data_path=rig_data_p,
        output_path=inochi_output,
    )

    elapsed = time.perf_counter() - t0
    summary = {
        "elapsed_seconds": round(elapsed, 2),
        "canvas_size": {"width": canvas_w, "height": canvas_h},
        "slice": slice_summary,
        "psd": psd_summary,
        "inochi": {
            "output_path": str(inochi_output),
            "layer_count": inochi_template["meta"]["layer_count"],
            "parameters": len(inochi_template["parameters"]),
            "physics_chains": len(inochi_template["physics"]["chains"]),
        },
    }
    print(
        f"[run_all] SUCCESS in {elapsed:.2f}s — {slice_summary['layer_count']} layers "
        f"({canvas_w}x{canvas_h}), PSD verified ({psd_summary['file_size_bytes'] / (1024 * 1024):.2f} MB), "
        f"synced {slice_summary['synced_count']} PNGs + rig_data.json to {public_p}"
    )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run full 2.5D VTuber slicing, inpainting & export pipeline.")
    parser.add_argument("--manifest", default="assets/layers/layer_manifest.json")
    parser.add_argument("--layers-dir", default="assets/layers")
    parser.add_argument("--public-dir", default="app/public/character")
    parser.add_argument("--psd-output", default="assets/exports/character_live2d_ready.psd")
    parser.add_argument("--inochi-output", default="assets/exports/inochi_template.json")
    args = parser.parse_args()

    run_pipeline(
        manifest_path=args.manifest,
        layers_dir=args.layers_dir,
        public_dir=args.public_dir,
        psd_output=args.psd_output,
        inochi_output=args.inochi_output,
    )


if __name__ == "__main__":
    main()
