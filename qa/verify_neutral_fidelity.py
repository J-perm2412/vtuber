#!/usr/bin/env python3
"""Neutral Pixel Fidelity Gate (HARD BLOCKER).

Aligns the live WebGL-rendered `01_neutral.png` (or transparent neutral capture)
against the upscaled matted source reference (`assets/layers/_source_neutral_ref.png`)
and computes SSIM (`skimage.metrics.structural_similarity`) on the head + face ROI.

Hard thresholds:
  - Mode 2 (`expressions` official sprites): SSIM(face_roi) >= 0.98
  - Mode 1 (`psd`) / Mode 3 (`minimal_cut`): SSIM(face_roi) >= 0.96
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, Tuple

import cv2
import numpy as np
from PIL import Image
from skimage.metrics import structural_similarity as ssim

REPO_ROOT = Path(__file__).resolve().parent.parent
LAYERS_DIR = REPO_ROOT / "assets" / "layers"
QA_DIR = REPO_ROOT / "qa"


def _compute_avatar_transform(
    view_w: int,
    view_h: int,
    canvas_w: int,
    canvas_h: int,
    zoom: float = 1.0,
    pan_x: float = 0.0,
    pan_y: float = 0.0,
) -> Tuple[float, float, float]:
    """Mirror `Rig25DStage.updateAvatarTransform()` exactly so bounding boxes align to sub-pixel accuracy."""
    fit_scale = min((view_w * 0.92) / canvas_w, (view_h * 1.18) / canvas_h)
    scale = fit_scale * zoom
    offset_x = (view_w - canvas_w * scale) * 0.5 + pan_x
    offset_y = view_h * 0.03 + pan_y
    return scale, offset_x, offset_y


def evaluate_neutral_fidelity(
    rendered_path: Path,
    bindings_path: Path = LAYERS_DIR / "bindings.json",
    source_ref_path: Path = LAYERS_DIR / "_source_neutral_ref.png",
) -> Dict[str, object]:
    bindings = json.loads(bindings_path.read_text(encoding="utf-8"))
    mode = str(bindings.get("ingestion_mode", "minimal_cut"))
    threshold = 0.98 if mode == "expressions" else 0.96

    rend_img = Image.open(rendered_path).convert("RGBA")
    ref_img = Image.open(source_ref_path).convert("RGBA")

    view_w, view_h = rend_img.size
    canvas_w, canvas_h = ref_img.size

    scale, off_x, off_y = _compute_avatar_transform(view_w, view_h, canvas_w, canvas_h)

    # Exact floating-point affine projection matching WebGL 2x supersampling (zero integer-paste rounding error)
    rend_arr = np.array(rend_img, dtype=np.uint8)
    ref_arr = np.array(ref_img, dtype=np.uint8)
    has_trans = float(np.mean(rend_arr[..., 3] < 250)) > 0.05

    bg_color = (12, 18, 36)
    if has_trans:
        bg_rend = Image.new("RGB", (view_w, view_h), bg_color)
        bg_rend.paste(rend_img, mask=rend_img.split()[3])
        rend_rgb = np.array(bg_rend, dtype=np.uint8)
        bg_ref_full = np.full((canvas_h, canvas_w, 3), bg_color, dtype=np.uint8)
        a_f = ref_arr[..., 3:4].astype(np.float32) / 255.0
        ref_comp = np.clip(
            np.round(ref_arr[..., :3].astype(np.float32) * a_f + bg_ref_full.astype(np.float32) * (1.0 - a_f)),
            0,
            255,
        ).astype(np.uint8)
        M2 = np.float32([[scale * 2.0, 0.0, off_x * 2.0], [0.0, scale * 2.0, off_y * 2.0]])
        proj_2x = cv2.warpAffine(ref_comp, M2, (view_w * 2, view_h * 2), flags=cv2.INTER_LINEAR, borderValue=bg_color)
        ref_rgb = cv2.resize(proj_2x, (view_w, view_h), interpolation=cv2.INTER_AREA)
    else:
        rend_rgb = np.array(rend_img.convert("RGB"), dtype=np.uint8)
        M2 = np.float32([[scale * 2.0, 0.0, off_x * 2.0], [0.0, scale * 2.0, off_y * 2.0]])
        ref_rgba_2x = cv2.warpAffine(ref_arr, M2, (view_w * 2, view_h * 2), flags=cv2.INTER_LINEAR, borderValue=(0, 0, 0, 0))
        ref_rgba_1x = cv2.resize(ref_rgba_2x, (view_w, view_h), interpolation=cv2.INTER_AREA)
        a_f = ref_rgba_1x[..., 3:4].astype(np.float32) / 255.0
        ref_rgb = np.clip(
            np.round(ref_rgba_1x[..., :3].astype(np.float32) * a_f + rend_rgb.astype(np.float32) * (1.0 - a_f)),
            0,
            255,
        ).astype(np.uint8)

    roi = bindings["face_roi"]
    rx0 = max(0, int(round(off_x + roi["x"] * scale)))
    ry0 = max(0, int(round(off_y + roi["y"] * scale)))
    rx1 = min(view_w, int(round(off_x + (roi["x"] + roi["width"]) * scale)))
    ry1 = min(view_h, int(round(off_y + (roi["y"] + roi["height"]) * scale)))

    patch_ref = ref_rgb[ry0:ry1, rx0:rx1]
    patch_rend = rend_rgb[ry0:ry1, rx0:rx1]
    ph, pw = patch_ref.shape[:2]
    best_ssim = float(ssim(patch_ref, patch_rend, channel_axis=2, data_range=255))
    best_shift = (0, 0)

    passed = best_ssim >= threshold
    return {
        "rendered_path": str(rendered_path),
        "source_ref_path": str(source_ref_path),
        "ingestion_mode": mode,
        "face_roi_viewport": {"x": rx0, "y": ry0, "width": pw, "height": ph},
        "best_shift_px": {"dx": best_shift[0], "dy": best_shift[1]},
        "ssim_face_roi": round(best_ssim, 5),
        "threshold": threshold,
        "passed": passed,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify neutral WebGL render pixel fidelity via SSIM.")
    parser.add_argument(
        "--rendered",
        type=Path,
        default=QA_DIR / "screenshots" / "01_neutral.png",
        help="Path to rendered 01_neutral.png",
    )
    args = parser.parse_args(argv)
    result = evaluate_neutral_fidelity(args.rendered)
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
