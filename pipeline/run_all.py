#!/usr/bin/env python3
"""Unified multi-source lossless 2.5D VTuber asset pipeline runner.

Usage:
    python3 -m pipeline.run_all --mode <auto|psd|expressions|minimal_cut>
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path
from typing import Any, Dict

from pipeline.export_cubism_template_psd import export_cubism_template_psd
from pipeline.export_inochi_template import export_inochi_template
from pipeline.export_psd import export_psd
from pipeline.slice_and_inpaint import (
    LAYERS_DIR,
    PUBLIC_CHAR_DIR,
    REF_DIR,
    REPO_ROOT,
    detect_best_mode,
    run_mode_expressions,
    run_mode_minimal_cut,
    run_mode_psd,
)

EXPORTS_DIR = REPO_ROOT / "assets" / "exports"
PSD_OUTPUT = EXPORTS_DIR / "character_live2d_ready.psd"
INOCHI_OUTPUT = EXPORTS_DIR / "inochi_template.json"


def run_pipeline(
    mode: str = "auto",
    ref_dir: Path = REF_DIR,
    layers_dir: Path = LAYERS_DIR,
    public_dir: Path = PUBLIC_CHAR_DIR,
    psd_output: Path = PSD_OUTPUT,
    inochi_output: Path = INOCHI_OUTPUT,
    min_height: int = 2048,
) -> Dict[str, Any]:
    resolved_mode = detect_best_mode(ref_dir) if mode == "auto" else mode
    logging.info("Running 2.5D lossless pipeline in mode='%s' (requested='%s')", resolved_mode, mode)

    if resolved_mode == "psd":
        bindings = run_mode_psd(ref_dir / "character_layers.psd", out_dir=layers_dir, public_dir=public_dir)
    elif resolved_mode == "expressions":
        bindings = run_mode_expressions(
            ref_dir / "expressions", out_dir=layers_dir, public_dir=public_dir, min_height=min_height
        )
    elif resolved_mode == "minimal_cut":
        bindings = run_mode_minimal_cut(
            ref_dir / "sprite_shirt_front.png", out_dir=layers_dir, public_dir=public_dir, min_height=min_height
        )
    else:
        raise ValueError(f"Unsupported pipeline mode: {resolved_mode}")

    bindings_path = layers_dir / "bindings.json"
    if resolved_mode == "expressions":
        psd_summary = export_cubism_template_psd(
            layers_dir, ref_dir / "expressions", psd_output, verify=True
        )
    else:
        psd_summary = export_psd(bindings_path, layers_dir, psd_output, verify=True)
    inochi_summary = export_inochi_template(bindings_path, inochi_output)

    return {
        "mode": resolved_mode,
        "canvas_size": bindings["canvas_size"],
        "upscale_method": bindings["upscale_method"],
        "part_count": len(bindings["parts"]),
        "parts": [p["id"] for p in bindings["parts"]],
        "psd_verified": psd_summary.get("verified", True),
        "psd_path": str(psd_output),
        "inochi_nodes": len(inochi_summary["nodes"]),
    }


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(name)s: %(message)s")
    parser = argparse.ArgumentParser(description="Run lossless 2.5D VTuber asset pipeline.")
    parser.add_argument(
        "--mode",
        choices=("auto", "psd", "expressions", "minimal_cut"),
        default="auto",
        help="Ingestion mode (default: auto detects character_layers.psd -> expressions/neutral.png -> minimal_cut).",
    )
    parser.add_argument(
        "--min-height",
        type=int,
        default=2048,
        help="Minimum canvas height in pixels (default: 2048).",
    )
    args = parser.parse_args(argv)
    summary = run_pipeline(mode=args.mode, min_height=args.min_height)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
