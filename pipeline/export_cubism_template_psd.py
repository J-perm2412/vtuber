#!/usr/bin/env python3
"""Live2D Cubism Editor "Apply Template"-ready PSD Exporter for Touma Kazusa.

Builds `assets/exports/character_live2d_ready.psd` (1356x2160 RGBA) with an
8-group, 25-layer hierarchy designed specifically for Live2D Cubism Editor
(`File -> Apply Template` -> `Export as moc3 file`):

    1. Hair_Back     : HairBack
    2. Body          : BodyTorso, Neck, ChinShadow
    3. Head_Base     : Ear_L, Ear_R, FaceBase
    4. Mouth         : MouthInside, MouthLower, MouthUpper
    5. Eye_L         : EyeWhite_L, Iris_L, EyeLidLower_L, EyeLashUpper_L
    6. Eye_R         : EyeWhite_R, Iris_R, EyeLidLower_R, EyeLashUpper_R
    7. Head_Features : Blush (opacity 0%), Nose, EyeBrow_L, EyeBrow_R
    8. Hair_Front    : HairSide_L, HairSide_R, HairFront

Every visible pixel is sliced directly from the real official RGBA artwork
(`assets/layers/*.png`, `assets/layers/_source_neutral_ref.png`, and
`assets/ref/expressions/*.png`), with `cv2.inpaint(..., cv2.INPAINT_TELEA)`
used strictly to reconstruct occluded skin behind overhanging bangs, facial
features, and sidelocks. Zero synthetic drawing is performed.
"""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image
from psd_tools import PSDImage
from psd_tools.constants import BlendMode, Compression

from pipeline.upscale_and_matte import bleed_alpha_edges, load_and_prepare_source


CUBISM_GROUP_ORDER: List[str] = [
    "Hair_Back",
    "Body",
    "Head_Base",
    "Mouth",
    "Eye_L",
    "Eye_R",
    "Head_Features",
    "Hair_Front",
]

CUBISM_EXPECTED_LAYERS: Dict[str, List[str]] = {
    "Hair_Back": ["HairBack"],
    "Body": ["BodyTorso", "Neck", "ChinShadow"],
    "Head_Base": ["Ear_L", "Ear_R", "FaceBase"],
    "Mouth": ["MouthInside", "MouthLower", "MouthUpper"],
    "Eye_L": ["EyeWhite_L", "Iris_L", "EyeLidLower_L", "EyeLashUpper_L"],
    "Eye_R": ["EyeWhite_R", "Iris_R", "EyeLidLower_R", "EyeLashUpper_R"],
    "Head_Features": ["Blush", "Nose", "EyeBrow_L", "EyeBrow_R"],
    "Hair_Front": ["HairSide_L", "HairSide_R", "HairFront"],
}


@dataclass
class CubismLayerSpec:
    """Cropped RGBA layer positioned on the full PSD canvas."""

    name: str
    group: str
    rgba: np.ndarray  # Cropped HxWx4 uint8
    left: int
    top: int
    opacity: int = 255
    visible: bool = True


def _trim_rgba(rgba: np.ndarray, pad: int = 2) -> Tuple[np.ndarray, int, int]:
    """Trim a full-canvas RGBA array to its tight non-empty bounding box."""
    h, w = rgba.shape[:2]
    ys, xs = np.where(rgba[..., 3] > 2)
    if len(xs) == 0:
        return rgba[:4, :4].copy(), 0, 0
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(w, int(xs.max()) + 1 + pad)
    y1 = min(h, int(ys.max()) + 1 + pad)
    return rgba[y0:y1, x0:x1].copy(), x0, y0


def _load_existing_layer(
    layers_dir: Path,
    bindings_by_id: Dict[str, Dict[str, Any]],
    part_id: str,
    target_name: str,
    group: str,
    opacity: int = 255,
) -> CubismLayerSpec:
    """Load a pre-sliced RGBA layer from `assets/layers/` using its exact bbox."""
    part = bindings_by_id[part_id]
    png_path = layers_dir / Path(str(part.get("file", f"layers/{part_id}.png"))).name
    if not png_path.is_file():
        raise FileNotFoundError(f"Missing required base layer PNG: {png_path}")
    img = Image.open(png_path).convert("RGBA")
    arr = np.array(img, dtype=np.uint8)
    bbox = part["bbox"]
    return CubismLayerSpec(
        name=target_name,
        group=group,
        rgba=arr,
        left=int(bbox["x"]),
        top=int(bbox["y"]),
        opacity=opacity,
        visible=True,
    )


def _paste_layer_full_canvas(
    spec: CubismLayerSpec, canvas_w: int, canvas_h: int
) -> np.ndarray:
    """Place a cropped CubismLayerSpec onto a full-size RGBA canvas."""
    canvas = np.zeros((canvas_h, canvas_w, 4), dtype=np.uint8)
    lh, lw = spec.rgba.shape[:2]
    x0 = max(0, spec.left)
    y0 = max(0, spec.top)
    x1 = min(canvas_w, spec.left + lw)
    y1 = min(canvas_h, spec.top + lh)
    if x1 > x0 and y1 > y0:
        canvas[y0:y1, x0:x1] = spec.rgba[
            y0 - spec.top : y1 - spec.top, x0 - spec.left : x1 - spec.left
        ]
    return canvas


def _load_expression_aligned(
    expr_path: Path, canvas_w: int, canvas_h: int
) -> np.ndarray:
    """Upscale an expression RGBA sprite cleanly to match the exact canvas size."""
    rgba, _ = load_and_prepare_source(expr_path, min_height=canvas_h)
    if rgba.shape[1] != canvas_w or rgba.shape[0] != canvas_h:
        rgba = cv2.resize(rgba, (canvas_w, canvas_h), interpolation=cv2.INTER_LANCZOS4)
    return rgba


def _decontaminate_dark_edges(
    rgba: np.ndarray, solid_alpha_thresh: int = 225, iterations: int = 4
) -> np.ndarray:
    """Replace bright skin-blended RGB on semi-transparent dark-hair/lash edges
    with pure interior pigment from adjacent solid pixels (zero bright halo)."""
    out = rgba.copy()
    alpha = out[..., 3]
    solid = alpha >= solid_alpha_thresh
    if not np.any(solid):
        return out

    rgb = out[..., :3].copy()
    known = solid.copy()
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    for _ in range(iterations):
        dilated_known = cv2.dilate(known.astype(np.uint8), kernel) > 0
        ring = dilated_known & (~known) & (alpha > 0)
        if not np.any(ring):
            break
        # Propagate pure dark interior pigment into the semi-transparent edge ring
        sum_k = cv2.boxFilter(
            known.astype(np.float32), -1, (3, 3), normalize=False, borderType=cv2.BORDER_REPLICATE
        )
        valid = ring & (sum_k > 0.5)
        if not np.any(valid):
            break
        for c in range(3):
            chan_sum = cv2.boxFilter(
                (rgb[..., c].astype(np.float32) * known.astype(np.float32)),
                -1,
                (3, 3),
                normalize=False,
                borderType=cv2.BORDER_REPLICATE,
            )
            rgb[..., c][valid] = np.clip(chan_sum[valid] / sum_k[valid], 0, 255).astype(np.uint8)
        known[valid] = True

    out[..., :3] = rgb
    return out


def _extract_ear(
    neutral_ref: np.ndarray,
    side_hair_full: np.ndarray,
    roi: Tuple[int, int, int, int],
    name: str,
) -> CubismLayerSpec:
    """Slice a clean earlobe from `_source_neutral_ref.png` and Telea-inpaint the
    narrow strip occluded by the cheek-framing sidelock so the ear stays solid
    when SideHair sways in Live2D Cubism."""
    x0, y0, x1, y1 = roi
    h, w = neutral_ref.shape[:2]
    patch = neutral_ref[y0:y1, x0:x1].copy()
    sh_patch = side_hair_full[y0:y1, x0:x1, 3] > 32

    rgb = patch[..., :3]
    alpha = patch[..., 3]
    r = rgb[..., 0].astype(np.int16)
    g = rgb[..., 1].astype(np.int16)
    b = rgb[..., 2].astype(np.int16)
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Warm ear skin & ear interior contour lines (exclude cool dark navy hair)
    is_ear_skin = (alpha > 40) & (r > 155) & (r > b + 6) & (lum > 145) & (~sh_patch)
    # Include delicate dark-brown ear interior linework surrounded by ear skin
    skin_dil = cv2.dilate(is_ear_skin.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
    is_ear_line = (alpha > 40) & (r > b + 2) & (lum > 75) & skin_dil & (~sh_patch)
    visible_ear = (is_ear_skin | is_ear_line).astype(np.uint8) * 255

    # Close horizontally across the narrow vertical sidelock strip (~38px wide)
    k_horiz = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (45, 11))
    closed = cv2.morphologyEx(visible_ear, cv2.MORPH_CLOSE, k_horiz)
    # Remove tiny noise speckles and keep the main ear silhouette
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(closed, connectivity=8)
    ear_mask = np.zeros_like(closed)
    if num_labels > 1:
        # Keep components with area >= 120 px (handles split outer pinna + inner lobe)
        areas = stats[1:, cv2.CC_STAT_AREA]
        best_idx = int(np.argmax(areas)) + 1
        ear_mask[labels == best_idx] = 255

    # Telea-inpaint only the sidelock-occluded strip inside the ear silhouette.
    # Fill exterior dark hair pixels with median real ear skin first so Telea
    # ONLY propagates authentic ear skin and NEVER bleeds dark navy hair inward.
    inpaint_zone = (ear_mask > 0) & ((visible_ear == 0) | sh_patch)
    inpaint_u8 = cv2.dilate(
        inpaint_zone.astype(np.uint8) * 255,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)),
    )
    inpaint_u8[ear_mask == 0] = 0

    rgb_work = rgb.copy()
    if np.any(is_ear_skin):
        ear_skin_med = np.median(rgb[is_ear_skin], axis=0).astype(np.uint8)
        rgb_work[(visible_ear == 0) | sh_patch] = ear_skin_med

    bgr = cv2.cvtColor(rgb_work, cv2.COLOR_RGB2BGR)
    if np.any(inpaint_u8 > 0):
        bgr_inpainted = cv2.inpaint(bgr, inpaint_u8, inpaintRadius=14, flags=cv2.INPAINT_TELEA)
        rgb_clean = cv2.cvtColor(bgr_inpainted, cv2.COLOR_BGR2RGB)
    else:
        rgb_clean = rgb_work

    soft_alpha = cv2.GaussianBlur(ear_mask.astype(np.float32), (0, 0), 0.9)
    out_patch = np.zeros_like(patch)
    out_patch[..., :3] = rgb_clean
    out_patch[..., 3] = np.clip(soft_alpha, 0, 255).astype(np.uint8)

    full = np.zeros((h, w, 4), dtype=np.uint8)
    full[y0:y1, x0:x1] = out_patch
    trimmed, left, top = _trim_rgba(full, pad=2)
    return CubismLayerSpec(name=name, group="Head_Base", rgba=trimmed, left=left, top=top)


def _extract_eye_lashes_and_lids(
    neutral_ref: np.ndarray,
    sclera_full: np.ndarray,
    iris_full: np.ndarray,
    side: str,
) -> Tuple[CubismLayerSpec, CubismLayerSpec, np.ndarray, np.ndarray]:
    """Extract real upper eyelash arch (`EyeLashUpper_L/R`) and delicate lower
    eyelid line (`EyeLidLower_L/R`) from `_source_neutral_ref.png`.

    Returns `(upper_spec, lower_spec, upper_mask_full, lower_mask_full)`.
    """
    h, w = neutral_ref.shape[:2]
    scl_a = sclera_full[..., 3] > 20
    ys_s, xs_s = np.where(scl_a)
    sx0, sx1 = int(xs_s.min()), int(xs_s.max())
    sy0, sy1 = int(ys_s.min()), int(ys_s.max())
    cy = int(round(0.5 * (sy0 + sy1)))

    # Tight search ROIs derived directly from the real sclera aperture bounds
    ux0, ux1 = max(0, sx0 - 16), min(w, sx1 + 16)
    uy0, uy1 = max(0, sy0 - 24), min(h, cy + 18)

    lx0, lx1 = max(0, sx0 - 8), min(w, sx1 + 8)
    ly0, ly1 = max(0, cy + 6), min(h, sy1 + 18)

    # Local skin reference (bright warm cream skin around Kazusa's eye)
    skin_ref = np.array([255.0, 250.0, 234.0], dtype=np.float32)

    # --- 1. Upper Eyelash Arch ---
    up_patch = neutral_ref[uy0:uy1, ux0:ux1]
    up_rgb = up_patch[..., :3].astype(np.float32)
    r, g, b = up_rgb[..., 0], up_rgb[..., 1], up_rgb[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Sclera & iris interior to exclude (eroded slightly so the lash rim stays crisp)
    scl_up = sclera_full[uy0:uy1, ux0:ux1, 3] > 180
    scl_inner = cv2.erode(scl_up.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))) > 0
    iris_up = iris_full[uy0:uy1, ux0:ux1, 3] > 90

    # Restrict upper lash to a curved band hugging the top contour of the sclera
    scl_band = cv2.dilate(
        (sclera_full[uy0:uy1, ux0:ux1, 3] > 15).astype(np.uint8),
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (29, 25)),
    ) > 0

    # Upper eyelash is dark warm-brown/espresso (not cool bright blue iris, not cream skin)
    # Exclude pure cool navy bangs far above the sclera arch (`b > r + 14` outside immediate rim)
    scl_close_rim = cv2.dilate(
        (sclera_full[uy0:uy1, ux0:ux1, 3] > 15).astype(np.uint8),
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 13)),
    ) > 0
    is_cool_bang = (b > r + 10.0) & (~scl_close_rim)
    darkness = np.clip(235.0 - lum, 0.0, 255.0)
    lash_alpha_f = np.clip((darkness - 35.0) / 115.0, 0.0, 1.0)
    lash_alpha_f[~scl_band] = 0.0
    lash_alpha_f[scl_inner | iris_up | is_cool_bang] = 0.0

    # Keep only the main upper eyelash arch component(s) touching the upper sclera rim
    lash_bin = (lash_alpha_f > 0.12).astype(np.uint8)
    num_l, labels_l, stats_l, _ = cv2.connectedComponentsWithStats(lash_bin, connectivity=8)
    keep_up = np.zeros_like(lash_bin)
    candidates: List[Tuple[int, int]] = []
    for lbl in range(1, num_l):
        area = int(stats_l[lbl, cv2.CC_STAT_AREA])
        if area >= 25:
            comp = labels_l == lbl
            # Must touch immediate upper sclera rim (within 7px of sclera)
            if np.any(comp & scl_close_rim):
                candidates.append((area, lbl))
    if candidates:
        candidates.sort(reverse=True)
        max_area = candidates[0][0]
        for area, lbl in candidates:
            if area >= max(60, int(max_area * 0.25)):
                keep_up[labels_l == lbl] = 1
    keep_up_soft = cv2.GaussianBlur(keep_up.astype(np.float32), (0, 0), 0.7)
    lash_alpha_u8 = np.clip(lash_alpha_f * np.clip(keep_up_soft * 1.4, 0.0, 1.0) * 255.0, 0, 255).astype(np.uint8)

    up_rgba = np.zeros_like(up_patch)
    up_rgba[..., :3] = up_patch[..., :3]
    up_rgba[..., 3] = lash_alpha_u8
    up_rgba = _decontaminate_dark_edges(up_rgba, solid_alpha_thresh=180, iterations=4)

    up_full = np.zeros((h, w, 4), dtype=np.uint8)
    up_full[uy0:uy1, ux0:ux1] = up_rgba
    up_trim, up_l, up_t = _trim_rgba(up_full, pad=2)
    upper_spec = CubismLayerSpec(
        name=f"EyeLashUpper_{side}",
        group=f"Eye_{side}",
        rgba=up_trim,
        left=up_l,
        top=up_t,
    )

    # --- 2. Lower Eyelid Line ---
    lo_patch = neutral_ref[ly0:ly1, lx0:lx1]
    lo_rgb = lo_patch[..., :3].astype(np.float32)
    lr, lg, lb = lo_rgb[..., 0], lo_rgb[..., 1], lo_rgb[..., 2]
    skin_diff = np.linalg.norm(skin_ref[None, None, :] - lo_rgb, axis=2)

    scl_lo = sclera_full[ly0:ly1, lx0:lx1, 3] > 60
    iris_lo = iris_full[ly0:ly1, lx0:lx1, 3] > 30
    scl_lo_band = cv2.dilate(
        (sclera_full[ly0:ly1, lx0:lx1, 3] > 15).astype(np.uint8),
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 21)),
    ) > 0

    # Warm brown/tan lower eye line (exclude cool blue iris or sclera white)
    is_blue_iris = (lb > lr + 6.0)
    lo_alpha_f = np.clip((skin_diff - 18.0) / 72.0, 0.0, 1.0)
    lo_alpha_f[~scl_lo_band] = 0.0
    lo_alpha_f[scl_lo | iris_lo | is_blue_iris] = 0.0

    # Keep coherent lower lid strokes
    lo_bin = (lo_alpha_f > 0.10).astype(np.uint8)
    num_lo, labels_lo, stats_lo, _ = cv2.connectedComponentsWithStats(lo_bin, connectivity=8)
    keep_lo = np.zeros_like(lo_bin)
    for lbl in range(1, num_lo):
        if stats_lo[lbl, cv2.CC_STAT_AREA] >= 18:
            keep_lo[labels_lo == lbl] = 1
    keep_lo_soft = cv2.GaussianBlur(keep_lo.astype(np.float32), (0, 0), 0.7)
    lo_alpha_u8 = np.clip(lo_alpha_f * np.clip(keep_lo_soft * 1.4, 0.0, 1.0) * 255.0, 0, 255).astype(np.uint8)

    lo_rgba = np.zeros_like(lo_patch)
    lo_rgba[..., :3] = lo_patch[..., :3]
    lo_rgba[..., 3] = lo_alpha_u8
    lo_rgba = _decontaminate_dark_edges(lo_rgba, solid_alpha_thresh=150, iterations=3)

    lo_full = np.zeros((h, w, 4), dtype=np.uint8)
    lo_full[ly0:ly1, lx0:lx1] = lo_rgba
    lo_trim, lo_l, lo_t = _trim_rgba(lo_full, pad=2)
    lower_spec = CubismLayerSpec(
        name=f"EyeLidLower_{side}",
        group=f"Eye_{side}",
        rgba=lo_trim,
        left=lo_l,
        top=lo_t,
    )

    return upper_spec, lower_spec, (up_full[..., 3] > 12), (lo_full[..., 3] > 12)


def _extract_eyebrow(
    neutral_ref: np.ndarray,
    blink_ref: np.ndarray,
    roi: Tuple[int, int, int, int],
    upper_lash_mask: np.ndarray,
    side: str,
) -> Tuple[CubismLayerSpec, np.ndarray]:
    """Extract clean real eyebrow stroke (`EyeBrow_L` / `EyeBrow_R`) from
    `neutral.png` (warm brown strokes separated from cool dark-navy bangs)."""
    h, w = neutral_ref.shape[:2]
    x0, y0, x1, y1 = roi
    patch = neutral_ref[y0:y1, x0:x1]
    rgb = patch[..., :3].astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Exclude upper eyelash below the brow
    lash_dil = cv2.dilate(
        upper_lash_mask[y0:y1, x0:x1].astype(np.uint8),
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 7)),
    ) > 0

    # Cool dark-navy bangs have B >= R + 2 and low luminance; dilate horizontally
    # so the warm-gray anti-aliased vertical edges of straight bangs are excluded!
    is_cool_bang_core = ((b > r + 2.0) & (lum < 155.0)) | (lum < 75.0)
    is_cool_bang = cv2.dilate(
        is_cool_bang_core.astype(np.uint8),
        cv2.getStructuringElement(cv2.MORPH_RECT, (9, 5)),
    ) > 0

    skin_ref = np.array([255.0, 248.0, 226.0], dtype=np.float32)
    skin_diff = np.linalg.norm(skin_ref[None, None, :] - rgb, axis=2)

    # Eyebrow strokes are warm brown (R > B + 4) clearly darker than cream skin
    brow_alpha_f = np.clip((skin_diff - 26.0) / 80.0, 0.0, 1.0)
    brow_alpha_f[is_cool_bang | lash_dil | (r <= b + 2.0) | (lum > 210.0)] = 0.0

    # Keep coherent brow stroke components (prefer horizontal-ish strokes over vertical slivers)
    brow_bin = (brow_alpha_f > 0.16).astype(np.uint8)
    num_l, labels_l, stats_l, _ = cv2.connectedComponentsWithStats(brow_bin, connectivity=8)
    keep = np.zeros_like(brow_bin)
    for lbl in range(1, num_l):
        area = int(stats_l[lbl, cv2.CC_STAT_AREA])
        bw = int(stats_l[lbl, cv2.CC_STAT_WIDTH])
        bh = int(stats_l[lbl, cv2.CC_STAT_HEIGHT])
        if area >= 14 and bw >= bh * 0.75:
            keep[labels_l == lbl] = 1

    # Supplement from blink_ref (where Kazusa's eyebrows are super clean and unobstructed)
    if keep.sum() < 80:
        b_patch = blink_ref[y0:y1, x0:x1]
        b_rgb = b_patch[..., :3].astype(np.float32)
        br, bg_, bb = b_rgb[..., 0], b_rgb[..., 1], b_rgb[..., 2]
        blum = 0.299 * br + 0.587 * bg_ + 0.114 * bb
        b_cool_core = ((bb > br + 2.0) & (blum < 155.0)) | (blum < 75.0)
        b_cool = cv2.dilate(
            b_cool_core.astype(np.uint8),
            cv2.getStructuringElement(cv2.MORPH_RECT, (9, 5)),
        ) > 0
        b_diff = np.linalg.norm(skin_ref[None, None, :] - b_rgb, axis=2)
        brow_alpha_f = np.clip((b_diff - 26.0) / 80.0, 0.0, 1.0)
        brow_alpha_f[b_cool | lash_dil | (br <= bb + 2.0) | (blum > 210.0)] = 0.0
        b_bin = (brow_alpha_f > 0.16).astype(np.uint8)
        num_b, labels_b, stats_b, _ = cv2.connectedComponentsWithStats(b_bin, connectivity=8)
        keep = np.zeros_like(b_bin)
        for lbl in range(1, num_b):
            area = int(stats_b[lbl, cv2.CC_STAT_AREA])
            bw = int(stats_b[lbl, cv2.CC_STAT_WIDTH])
            bh = int(stats_b[lbl, cv2.CC_STAT_HEIGHT])
            if area >= 14 and bw >= bh * 0.75:
                keep[labels_b == lbl] = 1
        patch = b_patch

    keep_soft = cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 0.7)
    alpha_u8 = np.clip(brow_alpha_f * np.clip(keep_soft * 1.4, 0.0, 1.0) * 255.0, 0, 255).astype(np.uint8)

    out_rgba = np.zeros_like(patch)
    out_rgba[..., :3] = patch[..., :3]
    out_rgba[..., 3] = alpha_u8
    out_rgba = _decontaminate_dark_edges(out_rgba, solid_alpha_thresh=140, iterations=3)

    full = np.zeros((h, w, 4), dtype=np.uint8)
    full[y0:y1, x0:x1] = out_rgba
    trimmed, left, top = _trim_rgba(full, pad=2)
    return (
        CubismLayerSpec(
            name=f"EyeBrow_{side}",
            group="Head_Features",
            rgba=trimmed,
            left=left,
            top=top,
        ),
        full[..., 3] > 10,
    )


def _extract_nose(
    neutral_ref: np.ndarray, nose_pt: Tuple[int, int]
) -> Tuple[CubismLayerSpec, np.ndarray]:
    """Extract the delicate real nose shadow/line from `_source_neutral_ref.png`."""
    h, w = neutral_ref.shape[:2]
    nx, ny = nose_pt
    x0, x1 = max(0, nx - 18), min(w, nx + 18)
    y0, y1 = max(0, ny - 26), min(h, ny + 58)

    patch = neutral_ref[y0:y1, x0:x1]
    rgb = patch[..., :3].astype(np.float32)

    # Sample local cheek skin median from the left/right edges of the nose ROI
    border = np.concatenate([rgb[:, :5, :].reshape(-1, 3), rgb[:, -5:, :].reshape(-1, 3)], axis=0)
    skin_med = np.median(border, axis=0)
    diff = np.linalg.norm(skin_med[None, None, :] - rgb, axis=2)

    alpha_f = np.clip((diff - 10.0) / 48.0, 0.0, 1.0)
    # Soft spatial fade near ROI border so no hard crop edge ever appears
    yy, xx = np.mgrid[y0:y1, x0:x1]
    rx = np.abs(xx - nx) / max(1.0, (x1 - x0) * 0.48)
    ry = np.abs(yy - (ny + 16)) / max(1.0, (y1 - y0) * 0.48)
    spatial = np.clip(1.0 - np.maximum(rx, ry) ** 4, 0.0, 1.0)
    alpha_u8 = np.clip(alpha_f * spatial * 255.0, 0, 255).astype(np.uint8)

    out_rgba = np.zeros_like(patch)
    out_rgba[..., :3] = patch[..., :3]
    out_rgba[..., 3] = alpha_u8

    full = np.zeros((h, w, 4), dtype=np.uint8)
    full[y0:y1, x0:x1] = out_rgba
    trimmed, left, top = _trim_rgba(full, pad=2)
    return (
        CubismLayerSpec(name="Nose", group="Head_Features", rgba=trimmed, left=left, top=top),
        full[..., 3] > 12,
    )


def _extract_mouth_layers(
    neutral_ref: np.ndarray,
    mouth_open_ref: np.ndarray,
    mouth_pt: Tuple[int, int],
) -> Tuple[CubismLayerSpec, CubismLayerSpec, CubismLayerSpec, np.ndarray]:
    """Extract `MouthInside`, `MouthLower`, and `MouthUpper` from real pixels.

    Live2D Cubism standard layering:
    - `MouthInside`: real pink open-mouth cavity from `mouth_open.png`.
    - `MouthLower`: real lower lip / chin skin skirt from `neutral.png`
      (covers the bottom half of `MouthInside` at neutral closed mouth).
    - `MouthUpper`: real neutral closed mouth line + upper lip skin skirt from
      `neutral.png` (covers the top half of `MouthInside` at neutral closed mouth).
    """
    h, w = neutral_ref.shape[:2]
    mx, my = mouth_pt
    x0, x1 = max(0, mx - 46), min(w, mx + 46)
    y0, y1 = max(0, my - 12), min(h, my + 62)

    neu_patch = neutral_ref[y0:y1, x0:x1]
    opn_patch = mouth_open_ref[y0:y1, x0:x1]
    neu_rgb = neu_patch[..., :3].astype(np.float32)
    opn_rgb = opn_patch[..., :3].astype(np.float32)

    # Local skin tone from upper/side border of neutral mouth ROI
    skin_samples = np.concatenate(
        [neu_rgb[:6, :, :].reshape(-1, 3), neu_rgb[:, :6, :].reshape(-1, 3), neu_rgb[:, -6:, :].reshape(-1, 3)],
        axis=0,
    )
    skin_med = np.median(skin_samples, axis=0)

    # 1. MouthInside: open pink cavity from mouth_open.png
    opn_diff = np.linalg.norm(skin_med[None, None, :] - opn_rgb, axis=2)
    cavity_bin = (opn_diff > 20.0).astype(np.uint8)
    # Fill any specular highlight inside the cavity and keep largest connected component
    cavity_bin = cv2.morphologyEx(
        cavity_bin, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    )
    num_c, labels_c, stats_c, _ = cv2.connectedComponentsWithStats(cavity_bin, connectivity=8)
    cavity_mask = np.zeros_like(cavity_bin)
    if num_c > 1:
        best_c = int(np.argmax(stats_c[1:, cv2.CC_STAT_AREA])) + 1
        cavity_mask[labels_c == best_c] = 255
    # Fill interior holes
    contours, _ = cv2.findContours(cavity_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if contours:
        cv2.drawContours(cavity_mask, contours, -1, 255, thickness=cv2.FILLED)

    cavity_soft = cv2.GaussianBlur(cavity_mask.astype(np.float32), (0, 0), 1.0)
    inside_rgba = np.zeros_like(opn_patch)
    inside_rgba[..., :3] = opn_patch[..., :3]
    inside_rgba[..., 3] = np.clip(cavity_soft, 0, 255).astype(np.uint8)

    inside_full = np.zeros((h, w, 4), dtype=np.uint8)
    inside_full[y0:y1, x0:x1] = inside_rgba
    in_trim, in_l, in_t = _trim_rgba(inside_full, pad=2)
    mouth_inside = CubismLayerSpec(
        name="MouthInside", group="Mouth", rgba=in_trim, left=in_l, top=in_t
    )

    # Locate the vertical center of the neutral closed mouth line
    neu_diff = np.linalg.norm(skin_med[None, None, :] - neu_rgb, axis=2)
    neu_line_mask = neu_diff > 18.0
    ys_m, xs_m = np.where(neu_line_mask)
    if len(ys_m) > 0:
        line_y = int(round(float(np.median(ys_m))))
        line_x = int(round(float(np.median(xs_m))))
    else:
        line_y = (y1 - y0) // 2
        line_x = (x1 - x0) // 2

    # Build smooth elliptical skin skirts for MouthUpper and MouthLower from real neutral.png pixels
    # so they seamlessly cover MouthInside at neutral and part cleanly when rigged in Cubism.
    ph, pw = neu_patch.shape[:2]
    yy, xx = np.mgrid[0:ph, 0:pw]
    rx = (xx - line_x) / 30.0
    # Upper skirt covers from above the mouth down to line_y + 6 (includes the real neutral mouth line)
    ry_up = (yy - (line_y - 4.0)) / 18.0
    ell_up = np.clip(1.0 - (rx**2 + ry_up**2), 0.0, 1.0)
    alpha_up = np.clip(ell_up * 3.2, 0.0, 1.0)
    # Crisp split at bottom of upper lip (just below the neutral closed mouth line)
    split_y = line_y + 4
    alpha_up[yy > split_y + 1] = 0.0
    alpha_up = cv2.GaussianBlur(alpha_up.astype(np.float32), (0, 0), 1.0)

    up_rgba = np.zeros_like(neu_patch)
    up_rgba[..., :3] = neu_patch[..., :3]
    up_rgba[..., 3] = np.clip(alpha_up * 255.0, 0, 255).astype(np.uint8)
    up_full = np.zeros((h, w, 4), dtype=np.uint8)
    up_full[y0:y1, x0:x1] = up_rgba
    up_trim, up_l, up_t = _trim_rgba(up_full, pad=2)
    mouth_upper = CubismLayerSpec(
        name="MouthUpper", group="Mouth", rgba=up_trim, left=up_l, top=up_t
    )

    # Lower skirt covers from split_y + 2 downward past the bottom of MouthInside
    ry_lo = (yy - (line_y + 16.0)) / 22.0
    ell_lo = np.clip(1.0 - (rx**2 + ry_lo**2), 0.0, 1.0)
    alpha_lo = np.clip(ell_lo * 3.2, 0.0, 1.0)
    alpha_lo[yy < split_y + 2] = 0.0
    alpha_lo = cv2.GaussianBlur(alpha_lo.astype(np.float32), (0, 0), 1.0)

    lo_rgba = np.zeros_like(neu_patch)
    lo_rgba[..., :3] = neu_patch[..., :3]
    lo_rgba[..., 3] = np.clip(alpha_lo * 255.0, 0, 255).astype(np.uint8)
    lo_full = np.zeros((h, w, 4), dtype=np.uint8)
    lo_full[y0:y1, x0:x1] = lo_rgba
    lo_trim, lo_l, lo_t = _trim_rgba(lo_full, pad=2)
    mouth_lower = CubismLayerSpec(
        name="MouthLower", group="Mouth", rgba=lo_trim, left=lo_l, top=lo_t
    )

    # Mask of the neutral mouth stroke for Telea inpainting on FaceBase
    mouth_stroke_full = np.zeros((h, w), dtype=bool)
    mouth_stroke_full[y0:y1, x0:x1] = neu_line_mask

    return mouth_inside, mouth_lower, mouth_upper, mouth_stroke_full


def _extract_hair_front_and_face_base(
    head_unified_full: np.ndarray,
    ear_l_full: np.ndarray,
    ear_r_full: np.ndarray,
    sclera_l_full: np.ndarray,
    sclera_r_full: np.ndarray,
    lash_u_l_mask: np.ndarray,
    lash_u_r_mask: np.ndarray,
    lid_l_mask: np.ndarray,
    lid_r_mask: np.ndarray,
    brow_l_mask: np.ndarray,
    brow_r_mask: np.ndarray,
    nose_mask: np.ndarray,
    mouth_stroke_mask: np.ndarray,
    landmarks: Dict[str, Dict[str, int]],
) -> Tuple[CubismLayerSpec, CubismLayerSpec]:
    """Separate `HeadUnified.png` into:
    - `HairFront`: real dark-navy straight bangs + crown cap with decontaminated
      dark-hair edges (zero skin/white fringe).
    - `FaceBase`: complete clean face oval + forehead + V-line chin with eyes,
      eyebrows, nose, mouth, and overhanging front bangs Telea-inpainted to
      smooth authentic Kazusa skin (zero ghosting).
    """
    h, w = head_unified_full.shape[:2]
    rgb = head_unified_full[..., :3]
    alpha = head_unified_full[..., 3]
    head_valid = alpha > 16

    r = rgb[..., 0].astype(np.float32)
    g = rgb[..., 1].astype(np.float32)
    b = rgb[..., 2].astype(np.float32)
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # 1. Identify eye & feature exclusion zones so HairFront NEVER steals iris/eyelash/eyebrow pixels
    eye_region = (
        (sclera_l_full[..., 3] > 8)
        | (sclera_r_full[..., 3] > 8)
        | lash_u_l_mask
        | lash_u_r_mask
        | lid_l_mask
        | lid_r_mask
    )
    eye_region_dil = cv2.dilate(
        eye_region.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    ) > 0

    ear_region = (ear_l_full[..., 3] > 16) | (ear_r_full[..., 3] > 16)

    # 2. Identify FaceBase silhouette (lower face skin + eyes/mouth/nose + smooth forehead behind bangs)
    # Warm skin pixels inside HeadUnified (excluding outer ears)
    is_skin = head_valid & (r > 185) & (g > 155) & (r > b + 6) & (lum > 175) & (~ear_region)
    # Seed the face body with skin + eyes + nose + mouth
    face_seed = (is_skin | eye_region | nose_mask | mouth_stroke_mask).astype(np.uint8)
    # Close small gaps between forehead skin strips and lower face
    face_closed = cv2.morphologyEx(
        face_seed, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))
    )
    num_f, labels_f, stats_f, _ = cv2.connectedComponentsWithStats(face_closed, connectivity=8)
    face_body = np.zeros((h, w), dtype=np.uint8)
    if num_f > 1:
        best_f = int(np.argmax(stats_f[1:, cv2.CC_STAT_AREA])) + 1
        face_body[labels_f == best_f] = 255

    # Fill any interior holes inside face_body
    cnts, _ = cv2.findContours(face_body, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if cnts:
        cv2.drawContours(face_body, cnts, -1, 255, thickness=cv2.FILLED)

    # Extend forehead smoothly upward behind the straight bangs (clipped to HeadUnified alpha)
    hx = int(landmarks["head_center"]["x"])
    chin_y = int(landmarks["chin"]["y"])
    # Measure face width at temple level (y ~ 365..410)
    temple_xs = np.where(face_body[365:415, :] > 0)[1]
    if len(temple_xs) > 0:
        fx_l = int(np.percentile(temple_xs, 2))
        fx_r = int(np.percentile(temple_xs, 98))
    else:
        fx_l, fx_r = hx - 190, hx + 190
    forehead_ellipse = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(
        forehead_ellipse,
        center=((fx_l + fx_r) // 2, 355),
        axes=(max(10, (fx_r - fx_l) // 2 - 4), 155),
        angle=0,
        startAngle=180,
        endAngle=360,
        color=255,
        thickness=cv2.FILLED,
    )
    forehead_ellipse[~head_valid] = 0
    face_mask = np.maximum(face_body, forehead_ellipse)
    # Close any narrow horizontal notches where dark outer eyelashes met temple hair
    face_mask = cv2.morphologyEx(
        face_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31))
    )
    cnts_fm, _ = cv2.findContours(face_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if cnts_fm:
        cv2.drawContours(face_mask, cnts_fm, -1, 255, thickness=cv2.FILLED)
    # Keep ears cleanly outside FaceBase (so Ear_L/Ear_R sit behind jaw cleanly)
    face_mask[ear_region & (face_body == 0)] = 0
    face_mask[~head_valid] = 0

    # 3. Extract HairFront (crown + straight bangs + side temple fringe) from HeadUnified
    yy, xx = np.mgrid[0:h, 0:w]
    # Above y=205, everything in HeadUnified is crown hair
    above_forehead = yy < 205
    # Cool dark-navy hair pixels (Kazusa's hair has B >= R - 6 and lum < 175)
    is_dark_hair = (lum < 155.0) & (b >= r - 10.0)
    is_mid_hair = (lum < 185.0) & (b > r + 4.0)
    hair_core = head_valid & (above_forehead | is_dark_hair | is_mid_hair)
    # Exclude eye interior, eyelashes, eyebrows, mouth, nose, ears, and lower cheek/chin below bangs
    hair_core[eye_region_dil] = False
    hair_core[brow_l_mask | brow_r_mask | nose_mask | mouth_stroke_mask | ear_region] = False
    # Never let HairFront grab chin/jaw outline pixels below y=420 inside the face oval
    below_bangs_face = (yy > 410) & (xx > fx_l - 8) & (xx < fx_r + 8)
    hair_core[below_bangs_face] = False

    # Keep only hair connected to the crown (eliminates any stray dark speckles on the face)
    hair_u8 = hair_core.astype(np.uint8)
    num_h, labels_h, stats_h, _ = cv2.connectedComponentsWithStats(hair_u8, connectivity=8)
    hair_clean = np.zeros((h, w), dtype=np.uint8)
    for lbl in range(1, num_h):
        if stats_h[lbl, cv2.CC_STAT_AREA] >= 80 and stats_h[lbl, cv2.CC_STAT_TOP] < 380:
            hair_clean[labels_h == lbl] = 1

    # Compute smooth anti-aliased alpha along the bangs-vs-skin boundary
    # Dilate hair_clean by 2px to capture the anti-aliased transition pixels
    hair_zone = cv2.dilate(
        hair_clean, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    ) > 0
    # Outside the face (against transparent background), keep HeadUnified's original alpha!
    # Inside the face (against bright cream skin), derive smooth alpha from luminance!
    hair_alpha = np.zeros((h, w), dtype=np.uint8)
    outside_face = hair_clean.astype(bool) & (face_mask == 0)
    hair_alpha[outside_face] = alpha[outside_face]

    inside_face_hair = hair_zone & (face_mask > 0) & (~eye_region_dil) & (~below_bangs_face)
    bang_matte = np.clip((228.0 - lum) / (228.0 - 82.0), 0.0, 1.0)
    # Solid interior bangs stay at full 255
    bang_matte[hair_clean.astype(bool) & (lum < 120.0)] = 1.0
    hair_alpha[inside_face_hair] = np.minimum(
        alpha[inside_face_hair],
        np.clip(bang_matte[inside_face_hair] * 255.0, 0, 255).astype(np.uint8),
    )

    hair_full = np.zeros((h, w, 4), dtype=np.uint8)
    hair_full[..., :3] = rgb
    hair_full[..., 3] = hair_alpha
    # Decontaminate semi-transparent bangs edges so ZERO bright skin fringe remains!
    hair_full = _decontaminate_dark_edges(hair_full, solid_alpha_thresh=215, iterations=5)
    hair_full = bleed_alpha_edges(hair_full, iterations=2)

    hf_trim, hf_l, hf_t = _trim_rgba(hair_full, pad=2)
    hair_front_spec = CubismLayerSpec(
        name="HairFront", group="Hair_Front", rgba=hf_trim, left=hf_l, top=hf_t
    )

    # 4. Build clean Telea-inpainted FaceBase (zero eyes, brows, nose, mouth, or bangs ghosting!)
    inpaint_mask = np.zeros((h, w), dtype=np.uint8)
    # Overhanging bangs & all dark/non-skin pixels on forehead/temples/eyes (y < 460)
    bangs_and_dark_upper = (face_mask > 0) & (
        (hair_alpha > 4) | ((yy < 455) & (lum < 220.0))
    )
    inpaint_mask[
        cv2.dilate(
            bangs_and_dark_upper.astype(np.uint8),
            cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)),
        ) > 0
    ] = 255

    # Eyes (sclera + iris + upper lashes + lower lids + upper eyelid crease)
    eyes_union = eye_region.copy()
    for sc in (sclera_l_full, sclera_r_full):
        ys_e, xs_e = np.where(sc[..., 3] > 20)
        if len(xs_e) > 0:
            ey0, ey1 = max(0, int(ys_e.min()) - 30), min(h, int(ys_e.max()) + 18)
            ex0, ex1 = max(0, int(xs_e.min()) - 22), min(w, int(xs_e.max()) + 22)
            eyes_union[ey0:ey1, ex0:ex1] = True
    inpaint_mask[
        cv2.dilate(eyes_union.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))) > 0
    ] = 255

    # Eyebrows, nose, and mouth
    features_union = brow_l_mask | brow_r_mask | nose_mask | mouth_stroke_mask
    inpaint_mask[
        cv2.dilate(features_union.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))) > 0
    ] = 255

    # Protect the crisp V-line chin & lower jaw outline from being blurred by inpainting
    jaw_border = cv2.subtract(
        face_mask,
        cv2.erode(face_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))),
    )
    inpaint_mask[(jaw_border > 0) & (yy > 455)] = 0
    inpaint_mask[face_mask == 0] = 0

    # Restrict Telea inpainting to the face bounding box for speed and crispness
    fy_all, fx_all = np.where(face_mask > 0)
    fy0, fy1 = max(0, int(fy_all.min()) - 4), min(h, int(fy_all.max()) + 5)
    fx0, fx1 = max(0, int(fx_all.min()) - 4), min(w, int(fx_all.max()) + 5)

    # CRITICAL: Fill exterior non-face pixels (surrounding dark hair) with median real
    # Kazusa cheek skin BEFORE running Telea so Telea NEVER samples dark hair pixels!
    cheek_sample_mask = is_skin & (yy >= 455) & (yy <= 545) & (inpaint_mask == 0)
    if np.any(cheek_sample_mask):
        cheek_skin_med = np.median(rgb[cheek_sample_mask], axis=0).astype(np.uint8)
    else:
        cheek_skin_med = np.array([255, 250, 234], dtype=np.uint8)

    face_rgb_work = rgb[fy0:fy1, fx0:fx1].copy()
    face_mask_crop = face_mask[fy0:fy1, fx0:fx1] > 0
    face_rgb_work[~face_mask_crop] = cheek_skin_med

    face_bgr = cv2.cvtColor(face_rgb_work, cv2.COLOR_RGB2BGR)
    inp_crop = inpaint_mask[fy0:fy1, fx0:fx1]
    inpainted_bgr = cv2.inpaint(face_bgr, inp_crop, inpaintRadius=18, flags=cv2.INPAINT_TELEA)
    face_rgb_clean = cv2.cvtColor(inpainted_bgr, cv2.COLOR_BGR2RGB)

    # Preserve exact original HeadUnified anti-aliased alpha along the lower chin/jawline,
    # and smooth feathered alpha along the top forehead contour behind bangs.
    face_alpha = np.zeros((h, w), dtype=np.uint8)
    lower_face_zone = (face_mask > 0) & (yy >= 380)
    face_alpha[lower_face_zone] = alpha[lower_face_zone]
    upper_face_soft = cv2.GaussianBlur(face_mask.astype(np.float32), (0, 0), 1.0)
    upper_face_zone = (face_mask > 0) & (yy < 380)
    face_alpha[upper_face_zone] = np.minimum(
        alpha[upper_face_zone], np.clip(upper_face_soft[upper_face_zone], 0, 255).astype(np.uint8)
    )

    face_full = np.zeros((h, w, 4), dtype=np.uint8)
    face_full[fy0:fy1, fx0:fx1, :3] = face_rgb_clean
    face_full[..., 3] = face_alpha

    fb_trim, fb_l, fb_t = _trim_rgba(face_full, pad=2)
    face_base_spec = CubismLayerSpec(
        name="FaceBase", group="Head_Base", rgba=fb_trim, left=fb_l, top=fb_t
    )

    return hair_front_spec, face_base_spec


def verify_cubism_psd_readback(
    psd_path: Path | str,
    expected_size: Tuple[int, int],
) -> Dict[str, Any]:
    """Re-open the exported Cubism Template PSD via `psd-tools` and assert all
    8 groups and all 25 RGBA layers exist and have non-empty alpha."""
    reopened = PSDImage.open(str(psd_path))
    if reopened.size != expected_size:
        raise AssertionError(f"PSD size mismatch: expected {expected_size}, got {reopened.size}")

    found_groups: List[str] = []
    found_layers: List[str] = []
    found_by_group: Dict[str, List[str]] = {}

    for top_layer in reopened:
        if top_layer.is_group():
            found_groups.append(top_layer.name)
            children: List[str] = []
            for child in top_layer:
                children.append(child.name)
                found_layers.append(child.name)
                arr = child.numpy()
                if arr is None or arr.size == 0 or arr.shape[2] < 4:
                    raise AssertionError(f"PSD layer '{child.name}' has invalid RGBA array.")
                if float(arr[..., 3].max()) <= 0.0:
                    raise AssertionError(f"PSD layer '{child.name}' has completely empty alpha.")
            found_by_group[top_layer.name] = children

    missing_groups = [g for g in CUBISM_GROUP_ORDER if g not in found_groups]
    if missing_groups:
        raise AssertionError(f"Cubism PSD missing groups: {missing_groups}")

    expected_all = [name for g in CUBISM_GROUP_ORDER for name in CUBISM_EXPECTED_LAYERS[g]]
    missing_layers = [l for l in expected_all if l not in found_layers]
    if missing_layers:
        raise AssertionError(f"Cubism PSD missing layers: {missing_layers}")

    return {
        "reopened_size": list(reopened.size),
        "found_groups": found_groups,
        "found_layer_count": len(found_layers),
        "non_empty_layers": len(found_layers),
        "layers_by_group": found_by_group,
    }


def export_cubism_template_psd(
    layers_dir: Path | str,
    expr_dir: Path | str,
    output_path: Path | str,
    verify: bool = True,
) -> Dict[str, Any]:
    """Export the 8-group, 25-layer Live2D Cubism Editor Template-ready PSD."""
    layers_p = Path(layers_dir)
    expr_p = Path(expr_dir)
    out_p = Path(output_path)

    bindings_path = layers_p / "bindings.json"
    if not bindings_path.is_file():
        raise FileNotFoundError(f"Missing bindings.json in {layers_p}")
    bindings = json.loads(bindings_path.read_text(encoding="utf-8"))
    bindings_by_id = {p["id"]: p for p in bindings["parts"]}

    canvas_w = int(bindings["canvas_size"]["width"])
    canvas_h = int(bindings["canvas_size"]["height"])
    landmarks = bindings["landmarks"]

    neutral_path = layers_p / "_source_neutral_ref.png"
    if not neutral_path.is_file():
        raise FileNotFoundError(f"Missing _source_neutral_ref.png in {layers_p}")
    neutral_ref = np.array(Image.open(neutral_path).convert("RGBA"), dtype=np.uint8)

    mouth_open_ref = _load_expression_aligned(expr_p / "mouth_open.png", canvas_w, canvas_h)
    blink_ref = _load_expression_aligned(expr_p / "blink.png", canvas_w, canvas_h)

    # 1. Load pre-sliced clean runtime layers from assets/layers/
    hair_back = _load_existing_layer(layers_p, bindings_by_id, "BackHair", "HairBack", "Hair_Back")
    body_torso = _load_existing_layer(layers_p, bindings_by_id, "BodyTorso", "BodyTorso", "Body")
    neck = _load_existing_layer(layers_p, bindings_by_id, "Neck", "Neck", "Body")
    chin_shadow = _load_existing_layer(
        layers_p, bindings_by_id, "ChinShadow", "ChinShadow", "Body", opacity=180
    )

    eye_white_l = _load_existing_layer(
        layers_p, bindings_by_id, "EyeGazePatchL", "EyeWhite_L", "Eye_L"
    )
    iris_l = _load_existing_layer(layers_p, bindings_by_id, "IrisL", "Iris_L", "Eye_L")
    eye_white_r = _load_existing_layer(
        layers_p, bindings_by_id, "EyeGazePatchR", "EyeWhite_R", "Eye_R"
    )
    iris_r = _load_existing_layer(layers_p, bindings_by_id, "IrisR", "Iris_R", "Eye_R")

    # Blush opacity 0% by default in PSD so user can toggle it in Cubism Editor
    blush = _load_existing_layer(
        layers_p, bindings_by_id, "BlushOverlay", "Blush", "Head_Features", opacity=0
    )
    hair_side_l = _load_existing_layer(
        layers_p, bindings_by_id, "SideHairL", "HairSide_L", "Hair_Front"
    )
    hair_side_r = _load_existing_layer(
        layers_p, bindings_by_id, "SideHairR", "HairSide_R", "Hair_Front"
    )
    head_unified_spec = _load_existing_layer(
        layers_p, bindings_by_id, "HeadUnified", "HeadUnified", "Head_Base"
    )

    # Full-canvas projections for spatial alignment
    head_unified_full = _paste_layer_full_canvas(head_unified_spec, canvas_w, canvas_h)
    side_hair_l_full = _paste_layer_full_canvas(hair_side_l, canvas_w, canvas_h)
    side_hair_r_full = _paste_layer_full_canvas(hair_side_r, canvas_w, canvas_h)
    sclera_l_full = _paste_layer_full_canvas(eye_white_l, canvas_w, canvas_h)
    sclera_r_full = _paste_layer_full_canvas(eye_white_r, canvas_w, canvas_h)
    iris_l_full = _paste_layer_full_canvas(iris_l, canvas_w, canvas_h)
    iris_r_full = _paste_layer_full_canvas(iris_r, canvas_w, canvas_h)

    # 2. Extract Ears (real earlobes + Telea-inpainted narrow sidelock strip)
    ear_l = _extract_ear(neutral_ref, side_hair_l_full, (432, 362, 536, 504), "Ear_L")
    ear_r = _extract_ear(neutral_ref, side_hair_r_full, (864, 376, 964, 518), "Ear_R")
    ear_l_full = _paste_layer_full_canvas(ear_l, canvas_w, canvas_h)
    ear_r_full = _paste_layer_full_canvas(ear_r, canvas_w, canvas_h)

    # 3. Extract EyeLashUpper & EyeLidLower (L / R)
    lash_u_l, lid_lo_l, lash_u_l_mask, lid_lo_l_mask = _extract_eye_lashes_and_lids(
        neutral_ref, sclera_l_full, iris_l_full, "L"
    )
    lash_u_r, lid_lo_r, lash_u_r_mask, lid_lo_r_mask = _extract_eye_lashes_and_lids(
        neutral_ref, sclera_r_full, iris_r_full, "R"
    )

    # 4. Extract Eyebrows (L / R)
    brow_l, brow_l_mask = _extract_eyebrow(
        neutral_ref, blink_ref, (545, 330, 672, 382), lash_u_l_mask, "L"
    )
    brow_r, brow_r_mask = _extract_eyebrow(
        neutral_ref, blink_ref, (730, 332, 858, 384), lash_u_r_mask, "R"
    )

    # 5. Extract Nose
    nose_pt = (int(landmarks["nose"]["x"]), int(landmarks["nose"]["y"]))
    nose, nose_mask = _extract_nose(neutral_ref, nose_pt)

    # 6. Extract Mouth (MouthInside, MouthLower, MouthUpper)
    mouth_pt = (int(landmarks["mouth"]["x"]), int(landmarks["mouth"]["y"]))
    mouth_inside, mouth_lower, mouth_upper, mouth_stroke_mask = _extract_mouth_layers(
        neutral_ref, mouth_open_ref, mouth_pt
    )

    # 7. Extract HairFront & clean Telea-inpainted FaceBase from HeadUnified
    hair_front, face_base = _extract_hair_front_and_face_base(
        head_unified_full=head_unified_full,
        ear_l_full=ear_l_full,
        ear_r_full=ear_r_full,
        sclera_l_full=sclera_l_full,
        sclera_r_full=sclera_r_full,
        lash_u_l_mask=lash_u_l_mask,
        lash_u_r_mask=lash_u_r_mask,
        lid_l_mask=lid_lo_l_mask,
        lid_r_mask=lid_lo_r_mask,
        brow_l_mask=brow_l_mask,
        brow_r_mask=brow_r_mask,
        nose_mask=nose_mask,
        mouth_stroke_mask=mouth_stroke_mask,
        landmarks=landmarks,
    )

    # 8. Assemble PSD in exact bottom-to-top Live2D Cubism Template group order
    layers_by_group: Dict[str, List[CubismLayerSpec]] = {
        "Hair_Back": [hair_back],
        "Body": [body_torso, neck, chin_shadow],
        "Head_Base": [ear_l, ear_r, face_base],
        "Mouth": [mouth_inside, mouth_lower, mouth_upper],
        "Eye_L": [eye_white_l, iris_l, lid_lo_l, lash_u_l],
        "Eye_R": [eye_white_r, iris_r, lid_lo_r, lash_u_r],
        "Head_Features": [blush, nose, brow_l, brow_r],
        "Hair_Front": [hair_side_l, hair_side_r, hair_front],
    }

    psd = PSDImage.new("RGBA", (canvas_w, canvas_h), color=(0, 0, 0, 0))
    total_layers = 0
    for gname in CUBISM_GROUP_ORDER:
        group = psd.create_group(
            name=gname,
            opacity=255,
            blend_mode=BlendMode.PASS_THROUGH,
            open_folder=True,
        )
        for spec in layers_by_group[gname]:
            pil_img = Image.fromarray(spec.rgba, mode="RGBA")
            pl = group.create_pixel_layer(
                pil_img,
                name=spec.name,
                top=spec.top,
                left=spec.left,
                compression=Compression.RLE,
                opacity=spec.opacity,
                blend_mode=BlendMode.NORMAL,
            )
            pl.visible = spec.visible
            total_layers += 1

    out_p.parent.mkdir(parents=True, exist_ok=True)
    psd.save(str(out_p))

    summary: Dict[str, Any] = {
        "output_path": str(out_p),
        "template_format": "live2d_cubism_template",
        "canvas_size": {"width": canvas_w, "height": canvas_h},
        "groups": list(CUBISM_GROUP_ORDER),
        "layer_count": total_layers,
        "file_size_bytes": out_p.stat().st_size,
    }

    if verify:
        summary["verified"] = verify_cubism_psd_readback(out_p, (canvas_w, canvas_h))

    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Export Live2D Cubism Editor Template-ready PSD for Touma Kazusa."
    )
    parser.add_argument("--layers-dir", default="assets/layers")
    parser.add_argument("--expr-dir", default="assets/ref/expressions")
    parser.add_argument("--output", default="assets/exports/character_live2d_ready.psd")
    args = parser.parse_args()

    result = export_cubism_template_psd(args.layers_dir, args.expr_dir, args.output, verify=True)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
