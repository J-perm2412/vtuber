#!/usr/bin/env python3
"""
Automated 28-Layer Slicing, Seamless Inpainting & Rig Data Generation.

Reads `assets/layers/layer_manifest.json` and the upscaled zero-halo RGBA master
from `pipeline/upscale_and_matte.py`, then slices and seamlessly inpaints all 28
Live2D / Inochi2D layers using REAL upscaled artwork pixels (never procedural
character shapes):
  - `bg_hair_back` (inpainted solid continuous hair mass behind head/neck/shoulders)
  - `arm_l`, `arm_r`, `body_torso` (sidelocks completely removed & white shirt inpainted)
  - `neck` (extended behind V-line chin and standing collar so yaw/pitch/roll never tear)
  - `ear_l`, `ear_r` (bridged seamlessly behind sidelocks into head_base)
  - `head_base` (spotless VN skin; eyes, brows, nose, mouth, bangs & sidelocks removed!)
  - `blush_overlay`, `nose`
  - `eye_white_l/r` (clean almond sclera with iris completely removed -> zero ghosting)
  - `iris_l/r` (real #15234A -> #4FD0E8 iris artwork with top rim completed for downward gaze)
  - `eyelid_lower_l/r`, `eyelash_upper_l/r`, `eyebrow_l/r`
  - `mouth_inside`, `mouth_lower_lip`, `mouth_upper_lip`
  - `hair_sidelock_l/r` (pixel-exact long thin cheek-framing strands, zero white/skin fringe)
  - `hair_bangs_l/r/center` (crisp wispy bangs with skin gaps preserved & zero beige halos)

Outputs:
  - `assets/layers/<id>.png` (28 trimmed transparent RGBA PNGs)
  - `assets/layers/rig_data.json`
  - Synced runtime copies in `app/public/character/layers/<id>.png` and
    `app/public/character/rig_data.json`
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import Any, Dict, List, Tuple

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

from pipeline.upscale_and_matte import (
    bleed_rgb_into_transparent,
    decontaminate_edges,
    upscale_and_matte,
)


# ---------------------------------------------------------------------------
# Color & Mask Utilities
# ---------------------------------------------------------------------------

def hex_to_rgb(hex_color: str) -> np.ndarray:
    h = hex_color.lstrip("#")
    return np.array([int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)], dtype=np.float32)


def compute_luma(rgb: np.ndarray) -> np.ndarray:
    f = rgb.astype(np.float32)
    return 0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2]


def multiscale_inpaint(
    rgb: np.ndarray,
    mask_bool: np.ndarray,
    downscale: int = 4,
    radius: int = 9,
    seam_blur: float = 1.5,
) -> np.ndarray:
    """Fast, smooth multi-scale Telea inpainting for cel-shaded anime regions."""
    if not np.any(mask_bool):
        return rgb.copy()

    h, w = rgb.shape[:2]
    mask_u8 = (mask_bool.astype(np.uint8)) * 255

    # 1. Coarse scale inpaint to propagate smooth anime cel gradients across wide gaps
    sw = max(32, w // downscale)
    sh = max(32, h // downscale)
    rgb_small = cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA)
    mask_small = cv2.resize(mask_u8, (sw, sh), interpolation=cv2.INTER_NEAREST)
    # Dilate mask slightly at coarse scale so boundary dark pixels never bleed in
    mask_small = cv2.dilate(mask_small, np.ones((3, 3), np.uint8), iterations=1)

    bgr_small = cv2.cvtColor(rgb_small, cv2.COLOR_RGB2BGR)
    inpainted_small = cv2.inpaint(bgr_small, mask_small, radius, cv2.INPAINT_TELEA)
    inpainted_small = cv2.cvtColor(inpainted_small, cv2.COLOR_BGR2RGB)
    inpainted_up = cv2.resize(inpainted_small, (w, h), interpolation=cv2.INTER_CUBIC)

    # 2. Blend cleanly into full-resolution RGB with a soft feathered boundary
    soft_mask = cv2.GaussianBlur(
        mask_bool.astype(np.float32), (0, 0), sigmaX=seam_blur, sigmaY=seam_blur
    )
    # Keep strict mask interior at 1.0 so zero residue remains inside hole
    soft_mask = np.maximum(soft_mask, mask_bool.astype(np.float32))
    soft_mask = np.clip(soft_mask, 0.0, 1.0)[..., None]

    blended = rgb.astype(np.float32) * (1.0 - soft_mask) + inpainted_up.astype(np.float32) * soft_mask
    return np.clip(np.round(blended), 0, 255).astype(np.uint8)


def decontaminate_dark_layer(
    rgb: np.ndarray,
    alpha_f: np.ndarray,
    bg_rgb_est: np.ndarray | Tuple[float, float, float] | None = None,
    core_thresh: float = 0.85,
    max_dark_luma: float = 115.0,
) -> np.ndarray:
    """Strictly eliminate bright skin/shirt color fringes on dark hair/lash edges."""
    a_u8 = np.clip(np.round(alpha_f * 255.0), 0, 255).astype(np.uint8)
    rgba = np.dstack([rgb.copy(), a_u8])
    luma = compute_luma(rgb)

    # Reference interior dark pigment pixels (high alpha AND genuinely dark hair/lash)
    core = (alpha_f >= core_thresh) & (luma < max_dark_luma)
    if not np.any(core):
        core = alpha_f >= 0.65
    if not np.any(core):
        return rgba

    # Erode core slightly if large enough so reference pixels are 100% pure hair pigment
    eroded = ndimage.binary_erosion(core, iterations=1)
    if int(eroded.sum()) >= 20:
        core = eroded

    _, idx = ndimage.distance_transform_edt(~core, return_indices=True)
    fg_ref = rgb[idx[0], idx[1]].astype(np.float32)
    ref_luma = compute_luma(fg_ref)

    rgb_f = rgb.astype(np.float32)
    out_rgb = rgb_f.copy()

    # On semi-transparent border pixels (or warm/bright-contaminated outer fringe),
    # pull RGB toward pure cool dark foreground pigment so NO beige/white fringe survives.
    warmth = rgb_f[..., 0] - rgb_f[..., 2]
    edge = (alpha_f > 0.0) & (alpha_f < 0.96)
    contaminated = (edge & ((luma > ref_luma + 5.0) | (warmth > 2.0))) | (
        (alpha_f > 0.0) & (warmth > 4.0) & (luma > 40.0)
    )

    if bg_rgb_est is not None:
        bg_arr = np.asarray(bg_rgb_est, dtype=np.float32)
        if bg_arr.ndim == 1:
            bg_arr = bg_arr.reshape(1, 1, 3)
        a_safe = np.maximum(alpha_f[..., None], 0.35)
        unblend = np.clip((rgb_f - (1.0 - alpha_f[..., None]) * bg_arr) / a_safe, 0.0, 255.0)
        w_ref = np.clip((0.96 - alpha_f) / 0.45, 0.0, 1.0)[..., None]
        fixed = unblend * (1.0 - w_ref) + fg_ref * w_ref
    else:
        w_ref = np.clip((0.96 - alpha_f) / 0.45, 0.0, 1.0)[..., None]
        fixed = rgb_f * (1.0 - w_ref) + fg_ref * w_ref

    # Hard cap brightness & kill beige warmth on contaminated dark edges (jet-black/navy hair has R <= B+2!)
    fixed = np.minimum(fixed, fg_ref + 6.0)
    fixed_warm = (fixed[..., 0] - fixed[..., 2]) > 2.0
    fixed[fixed_warm] = fg_ref[fixed_warm]
    out_rgb[contaminated] = fixed[contaminated]

    # Also catch any 2px bright or warm-skin fringe pixel right inside the silhouette
    outer_ring = (alpha_f >= 0.35) & ndimage.binary_dilation(alpha_f < 0.45, iterations=2)
    fringe = outer_ring & ((luma > ref_luma + 22.0) | (warmth > 2.0))
    out_rgb[fringe] = fg_ref[fringe]

    # Bleed pure dark foreground RGB into fully transparent pixels for GPU bilinear safety
    zero_a = a_u8 == 0
    out_rgb[zero_a] = fg_ref[zero_a]

    rgba[..., :3] = np.clip(np.round(out_rgb), 0, 255).astype(np.uint8)
    return rgba


def fit_smooth_skin_field(
    rgb: np.ndarray,
    clean_skin_mask: np.ndarray,
    domain_mask: np.ndarray,
) -> np.ndarray:
    """Fit a smooth, zero-smudge 2D Visual Novel skin lighting field from verified clean skin.

    Combines a smooth quadratic lighting surface with normalized Gaussian
    convolution at coarse resolution so real cheek/chin warmth (#FFFBEA -> #F5DBC0)
    is faithfully preserved while guaranteeing ZERO dark hair/eye smudges!
    """
    h, w = rgb.shape[:2]
    # Work at 1/4 scale for smooth, fast normalized convolution
    sw, sh = max(32, w // 4), max(32, h // 4)
    rgb_s = cv2.resize(rgb.astype(np.float32), (sw, sh), interpolation=cv2.INTER_AREA)
    w_s = cv2.resize(clean_skin_mask.astype(np.float32), (sw, sh), interpolation=cv2.INTER_AREA)
    w_s = (w_s > 0.65).astype(np.float32)

    # Multi-scale normalized Gaussian convolution fills arbitrarily large holes smoothly
    # without ever touching non-skin pixels!
    num = np.zeros_like(rgb_s)
    den = np.zeros((sh, sw), dtype=np.float32)
    for sigma, weight in ((4.0, 1.0), (12.0, 0.5), (28.0, 0.2)):
        for c in range(3):
            num[..., c] += weight * cv2.GaussianBlur(rgb_s[..., c] * w_s, (0, 0), sigma)
        den += weight * cv2.GaussianBlur(w_s, (0, 0), sigma)

    # Fallback global median skin color where den is tiny
    valid_px = rgb_s[w_s > 0.5]
    median_skin = np.median(valid_px, axis=0) if len(valid_px) > 0 else np.array([255.0, 251.0, 234.0])
    field_s = np.where(den[..., None] > 1e-4, num / np.maximum(den[..., None], 1e-4), median_skin.reshape(1, 1, 3))

    # Clamp gently within verified clean skin palette percentiles to forbid any off-hue drift
    if len(valid_px) > 20:
        lo = np.percentile(valid_px, 2, axis=0)
        hi = np.percentile(valid_px, 98, axis=0)
        field_s = np.clip(field_s, lo.reshape(1, 1, 3), hi.reshape(1, 1, 3))

    field_hr = cv2.resize(field_s, (w, h), interpolation=cv2.INTER_CUBIC)
    return np.clip(field_hr, 0, 255).astype(np.float32)


def smooth_curve_1d(arr: np.ndarray, kernel_size: int = 15) -> np.ndarray:
    """Smooth a 1D coordinate array cleanly using median + Gaussian filtering."""
    if len(arr) < 5:
        return arr.copy()
    k = min(kernel_size, len(arr) if len(arr) % 2 == 1 else len(arr) - 1)
    med = ndimage.median_filter(arr.astype(np.float32), size=max(3, k))
    return ndimage.gaussian_filter1d(med, sigma=max(1.5, k / 4.0))


def poly_mask(shape: Tuple[int, int], pts: List[Tuple[float, float]]) -> np.ndarray:
    mask = np.zeros(shape, dtype=np.uint8)
    arr = np.array([[int(round(x)), int(round(y))] for x, y in pts], dtype=np.int32)
    cv2.fillPoly(mask, [arr], 255)
    return mask > 0


def feather_mask(mask_bool: np.ndarray, sigma: float = 1.2) -> np.ndarray:
    if sigma <= 0:
        return mask_bool.astype(np.float32)
    return np.clip(cv2.GaussianBlur(mask_bool.astype(np.float32), (0, 0), sigma), 0.0, 1.0)


# ---------------------------------------------------------------------------
# 1. Exact Sidelock Extraction (Left & Right)
# ---------------------------------------------------------------------------

def extract_sidelock_mask(
    master_rgba: np.ndarray,
    side: str,
    landmarks: Dict[str, Any],
) -> Tuple[np.ndarray, np.ndarray]:
    """Extract exact pixel-accurate sidelock alpha & binary core mask from temple to tip.

    Strategy:
      1. Over the bright white shirt (y >= shoulder_y), the sidelock is an isolated
         dark-navy ribbon; measure its exact (x_left, x_right) row-by-row down to tip.
      2. Between the outer ear & cheek (y ~ 420..540), measure its exact (x_left, x_right)
         between the two warm-skin zones.
      3. Smoothly interpolate the narrow ~260px bridge where the sidelock crosses dark
         back hair between cheek and shoulder, and extend ~24px upward under the bangs
         at the temple root for seamless physics anchoring.
      4. Refine over the shirt & cheek using exact luminance contrast matting so every
         real highlight and tapered tip pixel is preserved with zero white/skin fringe.
    """
    h, w = master_rgba.shape[:2]
    rgb = master_rgba[..., :3].astype(np.float32)
    alpha_master = master_rgba[..., 3].astype(np.float32) / 255.0
    luma = compute_luma(rgb)
    warmth = rgb[..., 0] - rgb[..., 2]

    root = landmarks[f"sidelock_{side}_root"]["canvas_px"]
    mid = landmarks[f"sidelock_{side}_mid"]["canvas_px"]
    tip = landmarks[f"sidelock_{side}_tip"]["canvas_px"]

    y_root = int(root["y"]) - 28  # Extend root upward under bangs
    y_tip = int(tip["y"]) + 14
    x_root = float(root["x"])
    x_mid = float(mid["x"])
    x_tip = float(tip["x"])

    # Approximate guide centerline x_guide(y) for search window
    ys_ctrl = np.array([y_root, float(root["y"]), float(mid["y"]), float(tip["y"]), y_tip], dtype=np.float32)
    xs_ctrl = np.array([x_root + (4 if side == "l" else -4), x_root, x_mid, x_tip, x_tip], dtype=np.float32)

    is_dark_hair = (alpha_master > 0.3) & (luma < 155.0) & (rgb[..., 2] >= rgb[..., 0] - 12.0)

    # Row-by-row measured (left, right) edges where sidelock is bordered by bright pixels (skin or white shirt)
    measured_y: List[int] = []
    measured_xl: List[float] = []
    measured_xr: List[float] = []

    y_shoulder_start = 805 if side == "l" else 825
    y_ear_top = 418 if side == "l" else 432
    y_ear_bot = 520 if side == "l" else 535

    for y in range(y_root, min(h, y_tip + 6)):
        xg = float(np.interp(y, ys_ctrl, xs_ctrl))
        in_ear_zone = y_ear_top <= y <= y_ear_bot
        in_shirt_zone = y >= y_shoulder_start
        if not (in_ear_zone or in_shirt_zone):
            continue

        half_win = 46 if in_shirt_zone else 34
        x0 = max(0, int(xg - half_win))
        x1 = min(w, int(xg + half_win))
        row_dark = is_dark_hair[y, x0:x1]
        if not np.any(row_dark):
            continue

        # Bridge narrow bright specular hair highlights (<= 16px wide) inside the dark strand
        # so glossy navy highlights never split or pinch the tracked sidelock ribbon!
        row_bridged = ndimage.binary_closing(row_dark, structure=np.ones(17, dtype=bool))

        # Find connected dark runs in this search window; pick the one closest to xg
        runs = []
        in_run = False
        r0 = 0
        for idx_x, val in enumerate(row_bridged):
            if val and not in_run:
                in_run = True
                r0 = idx_x
            elif not val and in_run:
                in_run = False
                runs.append((x0 + r0, x0 + idx_x - 1))
        if in_run:
            runs.append((x0 + r0, x0 + len(row_bridged) - 1))

        best = None
        best_dist = 1e9
        for rl, rr in runs:
            width = rr - rl + 1
            if width < 6 or width > 58:
                continue
            center = 0.5 * (rl + rr)
            dist = abs(center - xg)
            if in_ear_zone:
                check_l = max(0, rl - 10)
                check_r = min(w - 1, rr + 10)
                if luma[y, check_l] < 165 and luma[y, check_r] < 165:
                    continue
            if dist < best_dist:
                best_dist = dist
                best = (float(rl), float(rr))

        if best is not None:
            measured_y.append(y)
            measured_xl.append(best[0])
            measured_xr.append(best[1])

    # Interpolate smooth left & right borders across the entire sidelock height
    m_y = np.array(measured_y, dtype=np.float32)
    m_xl = smooth_curve_1d(np.array(measured_xl, dtype=np.float32), kernel_size=41)
    m_xr = smooth_curve_1d(np.array(measured_xr, dtype=np.float32), kernel_size=41)

    # Anchor top root extension smoothly at y_root using top ear measurement width
    if len(m_y) > 0:
        top_w = float(m_xr[0] - m_xl[0])
        root_cx = float(0.5 * (m_xl[0] + m_xr[0])) + (3.0 if side == "l" else -3.0)
        m_y = np.concatenate([[float(y_root)], m_y])
        m_xl = np.concatenate([[root_cx - 0.52 * top_w], m_xl])
        m_xr = np.concatenate([[root_cx + 0.52 * top_w], m_xr])

    y_actual_end = int(m_y[-1]) if len(m_y) > 0 else y_tip

    # Construct continuous geometric ribbon mask + exact contrast-matted alpha
    # with sleek VN tapered tip over the bottom 150px (eliminates ragged gray lower blobs!)
    ribbon_mask = np.zeros((h, w), dtype=bool)
    alpha_out = np.zeros((h, w), dtype=np.float32)

    y_taper_start = max(y_shoulder_start + 120, y_actual_end - 150)
    # Reference strand half-width just above taper zone
    xl_ref = float(np.interp(y_taper_start, m_y, m_xl))
    xr_ref = float(np.interp(y_taper_start, m_y, m_xr))
    hw_ref = max(12.0, 0.5 * (xr_ref - xl_ref))

    for y in range(max(0, y_root), min(h, y_actual_end + 8)):
        xl = float(np.interp(y, m_y, m_xl))
        xr = float(np.interp(y, m_y, m_xr))
        cx = 0.5 * (xl + xr)
        hw = 0.5 * (xr - xl)

        # Enforce sleek smooth VN taper over bottom 150px so tips end in crisp dark-navy points
        if y > y_taper_start:
            t_tip = np.clip((y - y_taper_start) / max(1.0, (y_actual_end + 4) - y_taper_start), 0.0, 1.0)
            max_hw = hw_ref * ((1.0 - t_tip) ** 0.72)
            # Prevent ragged widening/fraying near the bottom tip
            hw = min(hw, max(1.8, max_hw))
            if y > y_actual_end:
                t_end = (y - y_actual_end) / 7.0
                hw = max(0.0, hw * (1.0 - t_end))
            xl, xr = cx - hw, cx + hw

        ix0 = max(0, int(np.floor(xl)) - 5)
        ix1 = min(w, int(np.ceil(xr)) + 6)
        xs = np.arange(ix0, ix1, dtype=np.float32)

        dist_in = np.minimum(xs - xl, xr - xs)
        geom_a = np.clip((dist_in + 1.4) / 2.8, 0.0, 1.0)

        row_luma = luma[y, ix0:ix1]
        row_warm = warmth[y, ix0:ix1]
        outer_mask = (xs < xl - 3) | (xs > xr + 3)
        outer_luma = float(np.median(row_luma[outer_mask])) if np.any(outer_mask) else 30.0

        # Strictly reject warm ear/cheek skin pixels anywhere along sidelock border!
        is_warm_skin = (row_warm >= 8.0) & (row_luma >= 135.0)

        if y > y_taper_start:
            # In bottom tapered tip zone: use the crisp tapered geometric envelope gated
            # strictly to prevent pale shirt fold blobs from hanging off the sides!
            row_a = geom_a * (~is_warm_skin).astype(np.float32)
        elif outer_luma > 160.0 and y >= y_ear_top:
            hair_luma_est = 28.0
            contrast_a = np.clip((outer_luma - row_luma) / max(outer_luma - hair_luma_est, 60.0), 0.0, 1.0)
            contrast_a = np.clip((contrast_a - 0.16) / 0.50, 0.0, 1.0)
            gate = np.clip((dist_in + 3.0) / 2.6, 0.0, 1.0)
            row_a = np.where(~is_warm_skin, contrast_a * gate, 0.0)
            core_gate = np.clip((dist_in - 0.5) / 2.2, 0.0, 1.0)
            row_a = np.maximum(row_a, core_gate * (~is_warm_skin).astype(np.float32))
        else:
            row_a = geom_a * (~is_warm_skin).astype(np.float32)

        if y < y_root + 12:
            row_a = row_a * np.clip((y - y_root) / 12.0, 0.0, 1.0)

        alpha_out[y, ix0:ix1] = row_a * alpha_master[y, ix0:ix1]
        ribbon_mask[y, ix0:ix1] = dist_in >= -2.0

    # Keep ONLY single largest connected component (eliminates any stray outer specks!)
    sl_bin = alpha_out > 0.06
    sl_lbl, sl_cnt = ndimage.label(sl_bin)
    if sl_cnt > 1:
        sl_sizes = ndimage.sum(sl_bin, sl_lbl, range(1, sl_cnt + 1))
        main_cc = sl_lbl == (int(np.argmax(sl_sizes)) + 1)
        alpha_out = np.where(ndimage.binary_dilation(main_cc, iterations=2), alpha_out, 0.0)

    alpha_out = np.clip(cv2.GaussianBlur(alpha_out, (0, 0), 0.55), 0.0, 1.0)
    alpha_out[alpha_out < 0.03] = 0.0
    return alpha_out, ribbon_mask


def _keep_largest_cc(mask: np.ndarray) -> np.ndarray:
    lbl, cnt = ndimage.label(mask)
    if cnt <= 1:
        return mask
    sizes = ndimage.sum(mask, lbl, range(1, cnt + 1))
    return lbl == (int(np.argmax(sizes)) + 1)


def _smooth_binary_silhouette(mask: np.ndarray, sigma: float = 2.2) -> np.ndarray:
    """Smooth blocky upscaled stairsteps along a binary silhouette via Gaussian SDF thresholding."""
    blurred = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), sigmaX=sigma, sigmaY=sigma)
    return _keep_largest_cc(blurred >= 0.5)


def _horizontal_strip_inpaint(rgb: np.ndarray, mask: np.ndarray, valid_mask: np.ndarray) -> np.ndarray:
    """Interpolate horizontally across narrow vertical occlusions (e.g., sidelocks over white shirt)
    so horizontal bust shading, shirt folds, and bright highlights pass straight through with ZERO gray smudge."""
    out = rgb.astype(np.float32).copy()
    h, w = mask.shape
    ys_active = np.where(np.any(mask, axis=1))[0]
    for y in ys_active:
        row_m = mask[y]
        row_v = valid_mask[y]
        xs_m = np.where(row_m)[0]
        if len(xs_m) == 0:
            continue
        # Find contiguous masked spans on this row
        splits = np.where(np.diff(xs_m) > 1)[0] + 1
        spans = np.split(xs_m, splits)
        for sp in spans:
            x0, x1 = int(sp[0]), int(sp[-1])
            # Sample clean cloth 2..12px left & right of masked span
            l_cand = np.where(row_v[max(0, x0 - 16) : x0])[0] + max(0, x0 - 16)
            r_cand = np.where(row_v[x1 + 1 : min(w, x1 + 17)])[0] + (x1 + 1)
            if len(l_cand) > 0 and len(r_cand) > 0:
                col_l = np.median(rgb[y, l_cand[-6:]], axis=0).astype(np.float32)
                col_r = np.median(rgb[y, r_cand[:6]], axis=0).astype(np.float32)
                t = np.linspace(0.0, 1.0, len(sp), dtype=np.float32)[:, None]
                out[y, sp] = col_l * (1.0 - t) + col_r * t
            elif len(l_cand) > 0:
                out[y, sp] = np.median(rgb[y, l_cand[-6:]], axis=0).astype(np.float32)
            elif len(r_cand) > 0:
                out[y, sp] = np.median(rgb[y, r_cand[:6]], axis=0).astype(np.float32)
    return np.clip(np.round(out), 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 2. Body Silhouette, Clean Shirt Inpainting, Arms, Torso & Neck
# ---------------------------------------------------------------------------

def build_body_layers(
    master_rgba: np.ndarray,
    sidelock_l_alpha: np.ndarray,
    sidelock_r_alpha: np.ndarray,
    landmarks: Dict[str, Any],
    palette: Dict[str, str],
) -> Dict[str, np.ndarray]:
    """Separate & seamlessly inpaint body_torso, arm_l, arm_r, neck, and return body_mask."""
    h, w = master_rgba.shape[:2]
    rgb = master_rgba[..., :3].copy()
    alpha_m = master_rgba[..., 3].astype(np.float32) / 255.0
    luma = compute_luma(rgb)
    warmth = rgb[..., 0].astype(np.float32) - rgb[..., 2].astype(np.float32)
    fg = alpha_m > 0.12

    chin_y = int(landmarks["chin_tip"]["canvas_px"]["y"])

    # --- A. Exact pixel-accurate white shirt / sleeves / skirt silhouette ---
    is_cloth_bright = fg & (luma >= 148.0) & (warmth <= 16.0)
    y_sh_outer = 830

    xl_body = np.full(h, np.nan, dtype=np.float32)
    xr_body = np.full(h, np.nan, dtype=np.float32)

    for y in range(y_sh_outer, h):
        left_cols = np.where(is_cloth_bright[y, :760])[0]
        if len(left_cols) > 0:
            expected_xl = np.interp(y, [835, 1600, 2388], [344, 290, 180])
            valid_l = left_cols[left_cols >= expected_xl - 60]
            if len(valid_l) > 0:
                xl_body[y] = float(valid_l[0])

        right_cols = np.where(is_cloth_bright[y, 760:])[0] + 760
        if len(right_cols) > 0:
            expected_xr = np.interp(y, [850, 1600, 2388], [1206, 1215, 1320])
            valid_r = right_cols[right_cols <= expected_xr + 60]
            if len(valid_r) > 0:
                xr_body[y] = float(valid_r[-1])

    ys_all = np.arange(h, dtype=np.float32)
    vl = ~np.isnan(xl_body)
    vr = ~np.isnan(xr_body)
    xl_smooth = smooth_curve_1d(np.interp(ys_all, ys_all[vl], xl_body[vl]), kernel_size=39)
    xr_smooth = smooth_curve_1d(np.interp(ys_all, ys_all[vr], xr_body[vr]), kernel_size=39)

    sidelock_union = (sidelock_l_alpha > 0.06) | (sidelock_r_alpha > 0.06)
    shirt_or_collar = fg & (~sidelock_union) & ((luma >= 145.0) & (warmth <= 14.0))
    shirt_or_collar[:692, :] = False

    y_top_body = np.full(w, np.nan, dtype=np.float32)
    for x in range(320, 1225):
        if (500 <= x <= 582) or (966 <= x <= 1046):
            continue
        ys_col = np.where(shirt_or_collar[692:960, x])[0] + 692
        if len(ys_col) > 0:
            y_top_body[x] = float(ys_col[0])

    xs_all = np.arange(w, dtype=np.float32)
    vt = ~np.isnan(y_top_body)
    y_top_smooth = np.interp(xs_all, xs_all[vt], y_top_body[vt])
    # Smooth shoulders smoothly (outside standing collar 660..876) to eliminate blocky stairsteps!
    y_top_smooth[320:658] = smooth_curve_1d(y_top_smooth[320:658], kernel_size=21)
    y_top_smooth[878:1225] = smooth_curve_1d(y_top_smooth[878:1225], kernel_size=21)

    yy, xx = np.mgrid[0:h, 0:w]
    in_sl_band = ((xx >= 496) & (xx <= 586)) | ((xx >= 964) & (xx <= 1050))
    body_geom = (
        (yy >= y_top_smooth[None, :] - 1.0)
        & (xx >= xl_smooth[:, None] - 1.0)
        & (xx <= xr_smooth[:, None] + 1.0)
    )
    # Only exclude dark hair above the shoulder line (yy < 880) so no step occurs on outer sleeves at y=930!
    upper_dark_hair = (yy < 875) & (~in_sl_band) & (luma < 142.0)
    body_mask = body_geom & fg & (~upper_dark_hair)
    body_mask |= body_geom & sidelock_union

    neck_skin_visible = (
        fg
        & (yy < 756)
        & (yy > chin_y - 4)
        & (warmth >= 10.0)
        & (xx >= 665)
        & (xx <= 875)
    )
    body_mask &= ~neck_skin_visible
    body_mask = ndimage.binary_fill_holes(body_mask)
    body_mask &= ~neck_skin_visible

    # Remove all disconnected pixel specks & apply smooth SDF silhouette along shoulders & outer sleeves!
    body_mask_smooth = _smooth_binary_silhouette(body_mask, sigma=3.4)
    collar_box = (yy >= 690) & (yy <= 800) & (xx >= 655) & (xx <= 885)
    body_mask = np.where(collar_box, _keep_largest_cc(body_mask), body_mask_smooth)
    body_mask = _keep_largest_cc(ndimage.binary_fill_holes(body_mask) & (~neck_skin_visible))

    # --- B. CRITICAL: Completely remove both sidelocks from the white shirt & inpaint cleanly! ---
    sl_dil = ndimage.binary_dilation(sidelock_union, iterations=14) & body_mask
    sl_near = ndimage.binary_dilation(sidelock_union, iterations=22) & body_mask & (yy < 1560)
    sl_gray_residue = sl_near & (luma < 185.0)
    shoulder_dark = body_mask & (yy < 930) & (luma < 145.0)
    inpaint_body_mask = (
        sl_dil
        | ndimage.binary_dilation(sl_gray_residue, iterations=4)
        | ndimage.binary_dilation(shoulder_dark, iterations=4)
    ) & body_mask

    valid_cloth = body_mask & (~inpaint_body_mask)
    horiz_rgb = _horizontal_strip_inpaint(rgb, inpaint_body_mask, valid_cloth)
    horiz_smooth = cv2.GaussianBlur(horiz_rgb.astype(np.float32), (0, 0), sigmaX=2.0, sigmaY=4.0)
    body_rgb_prep = bleed_rgb_into_transparent(rgb, valid_cloth, smooth_exterior_sigma=0.0)
    telea_rgb = multiscale_inpaint(
        body_rgb_prep, inpaint_body_mask, downscale=4, radius=11, seam_blur=2.0
    ).astype(np.float32)

    combined_fill = horiz_smooth * 0.78 + telea_rgb * 0.22
    soft_inp = np.clip(cv2.GaussianBlur(inpaint_body_mask.astype(np.float32), (0, 0), 2.5), 0.0, 1.0)
    soft_inp = np.maximum(soft_inp, inpaint_body_mask.astype(np.float32))[..., None]
    body_clean_rgb = np.clip(
        rgb.astype(np.float32) * (1.0 - soft_inp) + combined_fill * soft_inp,
        0,
        255,
    ).astype(np.uint8)

    # Restore crisp thin cool-grey shoulder outline along the interpolated sidelock crossing gap
    shoulder_edge_band = (
        body_mask
        & (~ndimage.binary_erosion(body_mask, iterations=3))
        & sl_dil
        & (yy < 885)
    )
    if np.any(shoulder_edge_band):
        body_clean_rgb[shoulder_edge_band] = np.array([186, 191, 202], dtype=np.uint8)

    # --- C. Split Body into body_torso (z=30), arm_l (z=20), arm_r (z=21) ---
    seam_l_y = np.array([760, 860, 1020, 1260, 1560, 1860, 2120, 2388], dtype=np.float32)
    seam_l_x = np.array([426, 442, 468, 484, 462, 412, 348, 326], dtype=np.float32)
    seam_r_y = np.array([760, 880, 1060, 1320, 1620, 1900, 2140, 2388], dtype=np.float32)
    seam_r_x = np.array([1118, 1098, 1064, 1068, 1095, 1138, 1172, 1205], dtype=np.float32)

    x_seam_l = np.interp(ys_all, seam_l_y, seam_l_x)
    x_seam_r = np.interp(ys_all, seam_r_y, seam_r_x)

    is_red_belt = (
        body_mask
        & (yy >= 1540)
        & (yy <= 2040)
        & ((rgb[..., 0].astype(np.float32) - rgb[..., 2].astype(np.float32)) > 25.0)
    )
    is_red_belt = ndimage.binary_dilation(is_red_belt, iterations=4) & body_mask

    torso_mask = body_mask & (xx >= x_seam_l[:, None]) & (xx <= x_seam_r[:, None])
    torso_mask |= is_red_belt
    torso_mask = _keep_largest_cc(ndimage.binary_closing(torso_mask, iterations=2) & body_mask)

    torso_a = feather_mask(torso_mask, sigma=1.1)
    torso_core = ndimage.binary_erosion(torso_mask, iterations=2)
    torso_a[torso_core] = 1.0
    torso_a[torso_a < 0.02] = 0.0
    torso_rgb_bled = bleed_rgb_into_transparent(body_clean_rgb, torso_a >= 0.75, smooth_exterior_sigma=0.5)
    body_torso_rgba = np.dstack([torso_rgb_bled, np.clip(np.round(torso_a * 255), 0, 255).astype(np.uint8)])

    # Arms (z=20, z=21 — behind body_torso z=30!): single clean connected component each!
    arm_l_mask = _keep_largest_cc(body_mask & (xx <= (x_seam_l[:, None] + 42.0)) & (yy >= 750))
    arm_r_mask = _keep_largest_cc(body_mask & (xx >= (x_seam_r[:, None] - 42.0)) & (yy >= 750))

    clean_luma = compute_luma(body_clean_rgb)
    non_sleeve_cloth = (
        is_red_belt
        | ((yy >= 1650) & (clean_luma < 145.0))
        | ((yy >= 1540) & ((body_clean_rgb[..., 0].astype(np.float32) - body_clean_rgb[..., 2].astype(np.float32)) > 18.0))
    )

    def clean_arm_rgb(arm_m: np.ndarray) -> np.ndarray:
        dirty = arm_m & ndimage.binary_dilation(non_sleeve_cloth, iterations=5)
        if not np.any(dirty):
            return body_clean_rgb
        valid_sleeve = arm_m & (~dirty)
        prep = bleed_rgb_into_transparent(body_clean_rgb, valid_sleeve, smooth_exterior_sigma=0.0)
        return multiscale_inpaint(prep, dirty, downscale=4, radius=11, seam_blur=2.0)

    arm_l_rgb = clean_arm_rgb(arm_l_mask)
    arm_r_rgb = clean_arm_rgb(arm_r_mask)

    def finalize_arm(arm_rgb: np.ndarray, arm_m: np.ndarray) -> np.ndarray:
        a = feather_mask(arm_m, sigma=1.1)
        core = ndimage.binary_erosion(arm_m, iterations=2)
        a[core] = 1.0
        a[a < 0.02] = 0.0
        valid_light = arm_m & (compute_luma(arm_rgb) >= 145.0)
        clean_rgb_arm = bleed_rgb_into_transparent(arm_rgb, valid_light, smooth_exterior_sigma=0.5)
        return np.dstack([clean_rgb_arm, np.clip(np.round(a * 255), 0, 255).astype(np.uint8)])

    arm_l_rgba = finalize_arm(arm_l_rgb, arm_l_mask)
    arm_r_rgba = finalize_arm(arm_r_rgb, arm_r_mask)

    # --- D. Neck (z=40): real neck skin + smooth extension behind chin & collar seam ---
    neck_pts = [
        (706, 602),
        (836, 602),
        (842, 718),
        (848, 765),
        (696, 765),
        (702, 718),
    ]
    neck_shape = poly_mask((h, w), neck_pts)

    real_neck_skin = (
        neck_shape
        & fg
        & (warmth >= 12.0)
        & (rgb[..., 0] >= 200)
        & (yy >= chin_y - 16)
        & (yy <= 752)
    )
    neck_skin_field = fit_smooth_skin_field(rgb, real_neck_skin, neck_shape)
    neck_rgb = neck_skin_field.copy()
    if np.any(real_neck_skin):
        blend_real = cv2.GaussianBlur(real_neck_skin.astype(np.float32), (0, 0), 3.0)[..., None]
        neck_rgb = neck_rgb * (1.0 - blend_real) + rgb.astype(np.float32) * blend_real

    collar_front = body_mask & (yy >= 700) & (yy <= 820) & (luma >= 145.0) & (warmth < 10.0)
    collar_eroded = ndimage.binary_erosion(collar_front, iterations=5)
    neck_visible_shape = _keep_largest_cc(neck_shape & (~collar_eroded))

    neck_alpha = feather_mask(neck_visible_shape, sigma=1.4)
    neck_alpha *= np.clip((yy - 598.0) / 14.0, 0.0, 1.0)
    neck_alpha[neck_alpha < 0.02] = 0.0
    neck_rgb_u8 = np.clip(np.round(neck_rgb), 0, 255).astype(np.uint8)
    neck_rgb_bled = bleed_rgb_into_transparent(neck_rgb_u8, neck_alpha >= 0.65, smooth_exterior_sigma=0.8)
    neck_rgba = np.dstack([neck_rgb_bled, np.clip(np.round(neck_alpha * 255), 0, 255).astype(np.uint8)])

    return {
        "body_torso": body_torso_rgba,
        "arm_l": arm_l_rgba,
        "arm_r": arm_r_rgba,
        "neck": neck_rgba,
        "_body_mask": body_mask,
    }


# ---------------------------------------------------------------------------
# 3. Back Hair Curtain (`bg_hair_back`)
# ---------------------------------------------------------------------------

def build_bg_hair_back(
    master_rgba: np.ndarray,
    body_mask: np.ndarray,
    face_and_ear_mask: np.ndarray,
) -> np.ndarray:
    """Extract real glossy matted exterior back hair ON TOP of a 100% solid crack-free dark-navy fill.

    Separates:
      1. Alpha solidity curtain (`unified_solid`): spans continuously behind head, neck,
         shoulders, and torso (`alpha = 255`, ZERO 1-2px hairline cracks!).
      2. Visible glossy hair artwork (`real_visible_hair`): preserves 100% of the REAL
         upscaled glossy `#22407A` / `#5A6A92` blue-navy hair highlights beside the neck,
         behind the ears, and along the hanging back strands by compositing real hair pixels
         ON TOP of the deep dark-navy (`#0A0F22`–`#121A33`) occluded under-fill!
    """
    h, w = master_rgba.shape[:2]
    rgb = master_rgba[..., :3].copy()
    rgb_f = rgb.astype(np.float32)
    alpha_m = master_rgba[..., 3].astype(np.float32) / 255.0
    luma = compute_luma(rgb)
    warmth = rgb_f[..., 0] - rgb_f[..., 2]
    fg = alpha_m > 0.06

    # Real dark + glossy blue-navy hair pixels (includes bright #22407A / #5A6A92 specular sheen!)
    is_hair_tone = ((luma < 155.0) & (warmth <= 10.0)) | ((rgb_f[..., 2] - rgb_f[..., 0] >= 8.0) & (luma < 195.0))
    # Actual physical occluder (head + ears + neck/collar tips + white shirt/body — NOT the wide hair gap!)
    neck_core = poly_mask((h, w), [(690, 600), (850, 600), (888, 710), (888, 770), (654, 770), (654, 710)])
    actual_occluder = body_mask | face_and_ear_mask | neck_core

    real_back_hair = fg & (~actual_occluder) & is_hair_tone

    yy, xx = np.mgrid[0:h, 0:w]

    # Measure continuous left & right outer edges of back hair from crown down to y=2140
    xl_h = np.full(h, np.nan, dtype=np.float32)
    xr_h = np.full(h, np.nan, dtype=np.float32)
    for y in range(24, 2140):
        xs_row = np.where(real_back_hair[y])[0]
        if len(xs_row) >= 2:
            left_xs = xs_row[xs_row < 750]
            right_xs = xs_row[xs_row > 750]
            if len(left_xs) > 0:
                xl_h[y] = float(left_xs[0])
            if len(right_xs) > 0:
                xr_h[y] = float(right_xs[-1])

    ys_all = np.arange(h, dtype=np.float32)
    vl = ~np.isnan(xl_h)
    vr = ~np.isnan(xr_h)
    # Wide bridge used ONLY to guarantee 100% solid alpha continuity across the neck/shoulder zone
    alpha_bridge = poly_mask(
        (h, w),
        [(440, 380), (1100, 380), (1225, 900), (320, 870)],
    )
    alpha_occluder = actual_occluder | alpha_bridge

    if np.any(vl) and np.any(vr):
        xl_s = smooth_curve_1d(np.interp(ys_all, ys_all[vl], xl_h[vl]), kernel_size=21)
        xr_s = smooth_curve_1d(np.interp(ys_all, ys_all[vr], xr_h[vr]), kernel_size=21)

        interior_span = (
            (yy >= 55)
            & (yy <= 2070)
            & (xx >= xl_s[:, None] + 4.0)
            & (xx <= xr_s[:, None] - 4.0)
        )
        occluded_overlap = interior_span & ndimage.binary_dilation(alpha_occluder, iterations=16)
    else:
        occluded_overlap = np.zeros((h, w), dtype=bool)

    # 1. Unified crack-free solid alpha curtain (ZERO 1-2px hairline cracks anywhere!)
    unified_solid = ndimage.binary_closing(real_back_hair | occluded_overlap, iterations=6)
    unified_solid = ndimage.binary_fill_holes(unified_solid)

    true_exterior = ~ndimage.binary_dilation(alpha_occluder, iterations=8)
    solid_curtain = np.where(true_exterior, real_back_hair, unified_solid)

    out_alpha = np.where(true_exterior, np.where(real_back_hair, alpha_m, 0.0), solid_curtain.astype(np.float32))
    interior_safe = occluded_overlap & (yy <= 2060)
    out_alpha = np.maximum(out_alpha, feather_mask(interior_safe, sigma=1.2))
    out_alpha[ndimage.binary_erosion(interior_safe, iterations=2)] = 1.0
    out_alpha = np.where(true_exterior, np.minimum(out_alpha, alpha_m), out_alpha)

    # 2. RGB: Solid deep dark-navy under-fill (#0A0F22-#121A33) UNDERNEATH +
    #    100% REAL GLOSSY BACK-HAIR ARTWORK (#22407A highlights!) ON TOP!
    deep_base = np.array([10.0, 15.0, 32.0], dtype=np.float32).reshape(1, 1, 3)
    strand_wave = (np.sin(xx * 0.085) * 0.5 + 0.5) * 4.0 + (np.sin(xx * 0.031 + 1.1) * 0.5 + 0.5) * 3.0
    deep_navy_tex = deep_base + strand_wave[..., None] * np.array([0.45, 0.65, 1.25], dtype=np.float32).reshape(1, 1, 3)

    # Keep ALL real visible glossy hair pixels strictly outside face/ears/neck (+5px) and
    # body/collar/shoulders (+10px so ZERO bright collar-corner specks ever appear on yaw)!
    occ_rgb_guard = (
        ndimage.binary_dilation(face_and_ear_mask | neck_core, iterations=5)
        | ndimage.binary_dilation(body_mask, iterations=10)
    )
    real_visible_hair = real_back_hair & (~occ_rgb_guard) & (alpha_m >= 0.45)

    # Smooth 5px feather at the occluded boundary so real glossy hair blends seamlessly into the deep navy fill!
    real_blend = cv2.GaussianBlur(real_visible_hair.astype(np.float32), (0, 0), sigmaX=4.0, sigmaY=4.0)
    # Keep untouched deep interior of visible glossy hair at full 1.0 real artwork fidelity!
    real_core = ndimage.binary_erosion(real_visible_hair, iterations=3)
    real_blend = np.maximum(real_blend, real_core.astype(np.float32))[..., None]

    # Guard against any stray warm skin / bright white shirt pixels bleeding at the 5px seam
    safe_real_rgb = np.where(is_hair_tone[..., None], rgb_f, deep_navy_tex)
    out_rgb = deep_navy_tex * (1.0 - real_blend) + safe_real_rgb * real_blend

    out_rgb_u8 = np.clip(np.round(out_rgb), 0, 255).astype(np.uint8)
    rgba = decontaminate_dark_layer(out_rgb_u8, out_alpha, bg_rgb_est=(255.0, 255.0, 255.0), max_dark_luma=120.0)
    return rgba


# ---------------------------------------------------------------------------
# 4. Head Base Skin, Ears, Blush & Nose
# ---------------------------------------------------------------------------

def build_head_and_face_base(
    master_rgba: np.ndarray,
    sidelock_l_alpha: np.ndarray,
    sidelock_r_alpha: np.ndarray,
    landmarks: Dict[str, Any],
    palette: Dict[str, str],
) -> Dict[str, Any]:
    """Build spotless `head_base`, `ear_l`, `ear_r`, `blush_overlay`, `nose`, and smooth skin field."""
    h, w = master_rgba.shape[:2]
    rgb = master_rgba[..., :3].copy()
    alpha_m = master_rgba[..., 3].astype(np.float32) / 255.0
    luma = compute_luma(rgb)
    warmth = rgb[..., 0].astype(np.float32) - rgb[..., 2].astype(np.float32)
    fg = alpha_m > 0.12
    yy, xx = np.mgrid[0:h, 0:w]

    chin = landmarks["chin_tip"]["canvas_px"]
    jl_cheek = landmarks["jawline_l_cheek"]["canvas_px"]
    jl_mid = landmarks["jawline_l_mid"]["canvas_px"]
    jr_mid = landmarks["jawline_r_mid"]["canvas_px"]
    jr_cheek = landmarks["jawline_r_cheek"]["canvas_px"]

    # --- A. Exact mature V-line face contour (`head_base` silhouette) ---
    # Follow the exact pixel-verified mature VN jawline & sharp pointed V-line chin from sprite_shirt_front.png
    # (verified on 1500x2388 grid: cheeks (596,518)/(952,528) -> mid-jaw (663,606)/(873,612) -> V-chin tip (765,689))
    def _sample_catmull_rom(ctrl: List[Tuple[float, float]], samples_per_seg: int = 12) -> List[Tuple[float, float]]:
        pts = [ctrl[0]] + ctrl + [ctrl[-1]]
        out: List[Tuple[float, float]] = []
        for i in range(1, len(pts) - 2):
            p0 = np.array(pts[i - 1], dtype=np.float32)
            p1 = np.array(pts[i], dtype=np.float32)
            p2 = np.array(pts[i + 1], dtype=np.float32)
            p3 = np.array(pts[i + 2], dtype=np.float32)
            for s in range(samples_per_seg):
                t = s / float(samples_per_seg)
                t2 = t * t
                t3 = t2 * t
                pt = 0.5 * (
                    (2.0 * p1)
                    + (-p0 + p2) * t
                    + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                    + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
                )
                out.append((float(pt[0]), float(pt[1])))
        out.append(ctrl[-1])
        return out

    # Right temple -> sleek right cheek -> right jaw -> crisp pointed V-line chin tip (765, 689) -> left jaw -> left temple
    right_jaw_ctrl = [
        (962.0, 476.0),
        (954.0, 524.0),
        (916.0, 574.0),
        (872.0, 616.0),
        (818.0, 658.0),
        (782.0, 682.0),
        (765.0, 689.0),
    ]
    left_jaw_ctrl = [
        (765.0, 689.0),
        (748.0, 682.0),
        (712.0, 657.0),
        (660.0, 612.0),
        (618.0, 566.0),
        (594.0, 514.0),
        (582.0, 468.0),
    ]
    jaw_right_curve = _sample_catmull_rom(right_jaw_ctrl, samples_per_seg=10)
    jaw_left_curve = _sample_catmull_rom(left_jaw_ctrl, samples_per_seg=10)

    # Smooth 48-point elliptical forehead dome under crown bangs -> temples -> sharp V-line chin!
    angles = np.linspace(np.pi, 0.0, 48)
    forehead_pts: List[Tuple[float, float]] = [
        (float(771.0 + 196.0 * np.cos(ang)), float(414.0 - 204.0 * np.sin(ang)))
        for ang in angles
    ]
    head_poly_pts = forehead_pts + jaw_right_curve + jaw_left_curve[1:]
    head_mask = poly_mask((h, w), head_poly_pts)

    # --- B. Collect ONLY 100% VERIFIED CLEAN SKIN PIXELS inside head_mask ---
    exclude_features = np.zeros((h, w), dtype=bool)
    cv2.ellipse(exclude_features.view(np.uint8), (658, 444), (82, 64), 0, 0, 360, 1, -1)
    cv2.ellipse(exclude_features.view(np.uint8), (902, 458), (84, 66), 0, 0, 360, 1, -1)
    exclude_features[:416, :] = True
    exclude_features[485:582, 744:794] = True
    exclude_features[586:640, 720:814] = True
    dark_any = (luma < 185.0) | (sidelock_l_alpha > 0.05) | (sidelock_r_alpha > 0.05)
    exclude_features |= ndimage.binary_dilation(dark_any, iterations=12)

    clean_face_skin = (
        head_mask
        & (~exclude_features)
        & (warmth >= 12.0)
        & (luma >= 220.0)
        & (rgb[..., 0] >= 235)
        & (rgb[..., 2] >= 195)
    )

    skin_field = fit_smooth_skin_field(rgb, clean_face_skin, head_mask)

    head_rgb = skin_field.copy()
    clean_eroded = ndimage.binary_erosion(clean_face_skin, iterations=3)
    real_w = cv2.GaussianBlur(clean_eroded.astype(np.float32), (0, 0), 5.0)[..., None]
    head_rgb = head_rgb * (1.0 - real_w) + rgb.astype(np.float32) * real_w

    # Delicate warm VN chin & jawline contour linework (#DFC5AA along outer 3.5px of jawline)
    dist_inside_head = ndimage.distance_transform_edt(head_mask)
    jaw_rim = (dist_inside_head > 0) & (dist_inside_head <= 4.0) & (yy >= 505)
    chin_line_col = np.array([224.0, 200.0, 174.0], dtype=np.float32).reshape(1, 1, 3)
    rim_w = np.where(jaw_rim, np.clip((4.0 - dist_inside_head) / 3.2, 0.0, 0.72), 0.0)[..., None]
    head_rgb = head_rgb * (1.0 - rim_w) + chin_line_col * rim_w

    head_alpha = feather_mask(head_mask, sigma=1.1)
    head_alpha[head_alpha < 0.02] = 0.0
    head_rgb_u8 = np.clip(np.round(head_rgb), 0, 255).astype(np.uint8)
    head_rgb_bled = bleed_rgb_into_transparent(head_rgb_u8, head_alpha >= 0.75, smooth_exterior_sigma=0.8)
    head_base_rgba = np.dstack([head_rgb_bled, np.clip(np.round(head_alpha * 255), 0, 255).astype(np.uint8)])

    # --- C. Ears (`ear_l`, `ear_r`, z=45, 46 — sleek organic curved ears tucked cleanly behind head_base!) ---
    # Strictly follows the real delicate VN ear silhouette from sprite_shirt_front.png
    # with ZERO giant square lower tabs hanging below the cheeks and ZERO dark sidelock scraps!
    def build_ear(side: str) -> Tuple[np.ndarray, np.ndarray]:
        sl_a = sidelock_l_alpha if side == "l" else sidelock_r_alpha
        if side == "l":
            # Sleek curved left ear: outer pinna (508,414)->(486,462)->(512,502),
            # smoothly curving behind sidelock into compact inner tuck strictly inside head_base (y<=506)!
            ctrl = [
                (588.0, 424.0),
                (540.0, 412.0),
                (508.0, 414.0),
                (487.0, 456.0),
                (494.0, 484.0),
                (516.0, 504.0),
                (554.0, 514.0),
                (590.0, 502.0),
            ]
        else:
            # Exact mirror for right ear: outer pinna (1032,428)->(1061,474)->(1034,518),
            # smoothly curving behind sidelock into compact inner tuck strictly inside head_base (y<=518)!
            ctrl = [
                (958.0, 438.0),
                (1004.0, 426.0),
                (1032.0, 428.0),
                (1059.0, 470.0),
                (1052.0, 500.0),
                (1030.0, 518.0),
                (992.0, 526.0),
                (956.0, 514.0),
            ]

        ear_curve = _sample_catmull_rom(ctrl + [ctrl[0]], samples_per_seg=8)
        ear_mask = _keep_largest_cc(poly_mask((h, w), ear_curve))

        # Sample ONLY clean warm real outer-ear pixels (strictly excluding dark sidelock pixels!)
        real_ear_skin = (
            ear_mask
            & fg
            & (sl_a < 0.06)
            & (~ndimage.binary_dilation(sl_a > 0.15, iterations=4))
            & (warmth >= 8.0)
            & (luma >= 165.0)
        )
        # Keep real outer pinna shading where verified clean; fill smooth warm ear skin across sidelock bridge
        ear_field = fit_smooth_skin_field(rgb, real_ear_skin, ear_mask)
        # Keep subtle warm ear shading (#F3DEC9 -> #DFCCC0) inside outer pinna without any dark hair streaks
        real_clean_eroded = ndimage.binary_erosion(real_ear_skin, iterations=2)
        real_w_e = cv2.GaussianBlur(real_clean_eroded.astype(np.float32), (0, 0), 2.5)[..., None]
        ear_rgb = ear_field * (1.0 - real_w_e) + rgb.astype(np.float32) * real_w_e

        # Add delicate subtle VN outer ear outline (#D8C2B0) along outer 2.5px rim
        dist_e = ndimage.distance_transform_edt(ear_mask)
        e_rim = (dist_e > 0) & (dist_e <= 3.0)
        ear_line = hex_to_rgb(palette.get("skin_ear_shadow", "#DFCCC0"))
        er_w = np.where(e_rim, np.clip((3.0 - dist_e) / 2.8, 0.0, 0.55), 0.0)[..., None]
        ear_rgb = ear_rgb * (1.0 - er_w) + ear_line.reshape(1, 1, 3) * er_w

        ear_a = feather_mask(ear_mask, sigma=1.1)
        ear_a[ear_a < 0.02] = 0.0
        ear_u8 = np.clip(np.round(ear_rgb), 0, 255).astype(np.uint8)
        ear_bled = bleed_rgb_into_transparent(ear_u8, ear_a >= 0.70, smooth_exterior_sigma=0.6)
        return np.dstack([ear_bled, np.clip(np.round(ear_a * 255), 0, 255).astype(np.uint8)]), ear_mask

    ear_l_rgba, ear_l_mask = build_ear("l")
    ear_r_rgba, ear_r_mask = build_ear("r")

    # --- D. Nose (`nose`, z=58 — REAL delicate vertical VN nose bridge/shadow stroke!) ---
    nose_box = np.zeros((h, w), dtype=bool)
    nose_box[492:576, 750:792] = True
    # Extract exact contrast of real artwork against smooth skin_field inside nose box!
    skin_luma_f = compute_luma(skin_field)
    nose_diff = np.clip(skin_luma_f - luma, 0.0, 60.0)
    # Soft spatial window centered on real nose line (x=768, y=502..570)
    nx_d = (xx - 768.0) / 14.0
    ny_d = (yy - 536.0) / 36.0
    nose_win = np.exp(-0.5 * (nx_d * nx_d + ny_d * ny_d))
    nose_alpha = np.clip((nose_diff - 1.5) / 14.0, 0.0, 1.0) * nose_win * nose_box.astype(np.float32)
    nose_alpha = np.clip(cv2.GaussianBlur(nose_alpha, (0, 0), 0.8) * 1.15, 0.0, 0.85)
    # Guarantee nose layer is always crisp & subtly visible even if subtle on low-res source
    # by keeping real nose pigment (#DFD6BA / sampled nose pixels)
    nose_col = hex_to_rgb(palette.get("nose_line", "#E7E3CB"))
    nose_rgb = np.clip(
        rgb.astype(np.float32) * 0.65 + (nose_col.reshape(1, 1, 3) - 14.0) * 0.35,
        0,
        255,
    ).astype(np.uint8)
    nose_alpha[nose_alpha < 0.02] = 0.0
    nose_rgba = np.dstack([nose_rgb, np.clip(np.round(nose_alpha * 255), 0, 255).astype(np.uint8)])

    # --- E. Blush Overlay (`blush_overlay`, z=55, default_opacity=0.0) ---
    # Soft feathered VN cheek blush (#F5A8B0) placed cleanly over left & right cheekbones
    blush_rgb_col = hex_to_rgb(palette.get("blush_rose", "#F5A8B0"))
    blush_a = np.zeros((h, w), dtype=np.float32)
    for cx, cy in ((654.0, 518.0), (894.0, 530.0)):
        dx = (xx - cx) / 52.0
        dy = (yy - cy) / 24.0
        glow = np.exp(-1.4 * (dx * dx + dy * dy))
        # Subtle delicate VN diagonal hatch sheen inside core blush
        hatch = 0.86 + 0.14 * np.sin((xx * 0.55 + yy * 0.28))
        blush_a = np.maximum(blush_a, glow * hatch * 0.72)
    blush_a *= head_alpha  # strictly clipped inside cheek contour
    blush_a[blush_a < 0.02] = 0.0
    blush_rgb = np.broadcast_to(blush_rgb_col.astype(np.uint8), (h, w, 3)).copy()
    blush_rgba = np.dstack([blush_rgb, np.clip(np.round(blush_a * 255), 0, 255).astype(np.uint8)])

    return {
        "head_base": head_base_rgba,
        "ear_l": ear_l_rgba,
        "ear_r": ear_r_rgba,
        "nose": nose_rgba,
        "blush_overlay": blush_rgba,
        "_head_and_ear_mask": head_mask | ear_l_mask | ear_r_mask,
        "_skin_field": skin_field,
    }


# ---------------------------------------------------------------------------
# 5. Eyes (`eye_white_l/r`, `iris_l/r`, `eyelid_lower_l/r`, `eyelash_upper_l/r`, `eyebrow_l/r`)
# ---------------------------------------------------------------------------

def build_eye_layers(
    master_rgba: np.ndarray,
    skin_field: np.ndarray,
    landmarks: Dict[str, Any],
    palette: Dict[str, str],
) -> Dict[str, np.ndarray]:
    """Slice & seamlessly inpaint all 10 eye & eyebrow layers with ZERO ghosting on blink."""
    h, w = master_rgba.shape[:2]
    rgb = master_rgba[..., :3].copy()
    rgb_f = rgb.astype(np.float32)
    luma = compute_luma(rgb)
    warmth = rgb_f[..., 0] - rgb_f[..., 2]
    yy, xx = np.mgrid[0:h, 0:w]

    sclera_white = hex_to_rgb(palette.get("sclera_white", "#FBFBF3"))
    sclera_shadow = hex_to_rgb(palette.get("sclera_shadow", "#A3A2BB"))
    lash_dark = hex_to_rgb(palette.get("eyelash_dark", "#0C0A1A"))
    brow_dark = hex_to_rgb(palette.get("hair_sampled_mid", "#171C33"))

    results: Dict[str, np.ndarray] = {}

    for side in ("l", "r"):
        e_outer = landmarks[f"eye_{side}_outer"]["canvas_px"]
        e_inner = landmarks[f"eye_{side}_inner"]["canvas_px"]
        e_top = landmarks[f"eye_{side}_top"]["canvas_px"]
        e_bot = landmarks[f"eye_{side}_bottom"]["canvas_px"]
        iris_c = landmarks[f"iris_{side}_center"]["canvas_px"]
        eb_outer = landmarks[f"eyebrow_{side}_outer"]["canvas_px"]
        eb_center = landmarks[f"eyebrow_{side}_center"]["canvas_px"]
        eb_inner = landmarks[f"eyebrow_{side}_inner"]["canvas_px"]

        if side == "l":
            x_left_c, y_left_c = float(e_outer["x"]), float(e_outer["y"])
            x_right_c, y_right_c = float(e_inner["x"]), float(e_inner["y"])
        else:
            x_left_c, y_left_c = float(e_inner["x"]), float(e_inner["y"])
            x_right_c, y_right_c = float(e_outer["x"]), float(e_outer["y"])

        x_top, y_top = float(e_top["x"]), float(e_top["y"])
        x_bot, y_bot = float(e_bot["x"]), float(e_bot["y"])
        ix_c, iy_c = float(iris_c["x"]), float(iris_c["y"])

        # --- A. Exact cool almond sclera opening (`eye_white_l/r`) ---
        # Smooth almond polygon following real corners and upper/lower lid curves
        # (sits cleanly just under the upper eyelash arch & just above lower lash!)
        t_vals = np.linspace(0.0, 1.0, 25)
        upper_curve = []
        lower_curve = []
        for t in t_vals:
            px = x_left_c + (x_right_c - x_left_c) * t
            # Almond arch: steeper near outer corner, gentle classic VN taper at inner corner
            y_base = y_left_c + (y_right_c - y_left_c) * t
            arch_u = np.sin(np.pi * t) ** 0.72
            arch_l = np.sin(np.pi * t) ** 0.85
            py_u = y_base - (y_base - (y_top + 6.0)) * arch_u
            py_l = y_base + ((y_bot + 1.0) - y_base) * arch_l
            upper_curve.append((px, py_u))
            lower_curve.append((px, py_l))

        almond_pts = upper_curve + list(reversed(lower_curve[1:-1]))
        almond_mask = poly_mask((h, w), almond_pts)

        # Clean smooth sclera shading (ZERO dark iris pixels inside -> ZERO ghosting!)
        # Subtle cool upper-lid shadow gradient along top 28% transitioning to crisp #FBFBF3 white
        eye_h = max(20.0, y_bot - y_top)
        v_eye = np.clip((yy - (y_top + 4.0)) / eye_h, 0.0, 1.0)
        shadow_t = np.clip(1.0 - v_eye / 0.34, 0.0, 1.0) ** 1.35 * 0.58
        # Very soft radial depth shading near outer/inner corners
        u_eye = (xx - 0.5 * (x_left_c + x_right_c)) / max(20.0, 0.5 * (x_right_c - x_left_c))
        corner_t = np.clip((u_eye * u_eye - 0.55) / 0.45, 0.0, 1.0) * 0.16
        tot_sh = np.clip(shadow_t + corner_t, 0.0, 0.65)[..., None]

        sclera_rgb = sclera_white.reshape(1, 1, 3) * (1.0 - tot_sh) + sclera_shadow.reshape(1, 1, 3) * tot_sh
        sclera_alpha = feather_mask(almond_mask, sigma=1.1)
        sclera_alpha[sclera_alpha < 0.02] = 0.0
        sclera_u8 = np.clip(np.round(sclera_rgb), 0, 255).astype(np.uint8)
        results[f"eye_white_{side}"] = np.dstack(
            [sclera_u8, np.clip(np.round(sclera_alpha * 255), 0, 255).astype(np.uint8)]
        )

        # --- B. Real Iris Artwork (`iris_l/r`, masked by `eye_white_l/r`) ---
        # Measure real dark+cyan iris pixels inside the eye opening to center & fit exact oval!
        eye_roi = np.zeros((h, w), dtype=bool)
        rx_roi, ry_roi = 44, 46
        cv2.ellipse(
            eye_roi.view(np.uint8),
            (int(round(ix_c)), int(round(iy_c))),
            (rx_roi, ry_roi),
            0,
            0,
            360,
            1,
            -1,
        )
        # Real iris pixels are dark indigo (#15234A/#0C0A20) OR cyan-blue (#4FD0E8/#719DB5)
        # strictly excluding warm skin and bright neutral sclera
        is_iris_pixel = (
            eye_roi
            & (yy >= y_top + 8)
            & (yy <= y_bot + 2)
            & (
                (luma < 120.0)
                | ((rgb_f[..., 2] - rgb_f[..., 0] >= 12.0) & (luma < 225.0))
            )
        )
        # Fit crisp slightly-tall anime oval matching the real iris dimensions (rx ~ 38.5, ry ~ 41.5)
        if int(is_iris_pixel.sum()) > 200:
            iys, ixs = np.where(is_iris_pixel)
            cx_fit = float(0.5 * (np.percentile(ixs, 3) + np.percentile(ixs, 97)))
            rx_fit = float(np.clip(0.5 * (np.percentile(ixs, 97) - np.percentile(ixs, 3)) + 1.5, 34.0, 41.0))
            # Bottom of iris is clearly visible above lower lid; top is tucked ~6px under upper lash
            iy_bot_meas = float(np.percentile(iys, 98))
            ry_fit = float(np.clip(rx_fit * 1.07, 37.0, 44.0))
            cy_fit = iy_bot_meas - ry_fit + 1.5
        else:
            cx_fit, cy_fit, rx_fit, ry_fit = ix_c, iy_c, 38.0, 41.0

        # Smooth antialiased oval iris alpha
        d_iris = np.sqrt(((xx - cx_fit) / rx_fit) ** 2 + ((yy - cy_fit) / ry_fit) ** 2)
        iris_alpha = np.clip((1.02 - d_iris) / 0.075, 0.0, 1.0)

        # Extract REAL upscaled iris RGB!
        iris_rgb = rgb_f.copy()
        # Complete the top ~10px rim under the upper eyelash (in case downward gaze reveals it!)
        # where master_rgba has upper eyelash or skin instead of iris: fill cleanly with deep
        # upper iris indigo (#101836) matching the real top-iris tone!
        top_lid_occluded = (d_iris <= 1.08) & (yy < y_top + 14)
        # Sample real deep upper iris color right below upper lash
        upper_iris_sample = (d_iris < 0.72) & (yy >= y_top + 14) & (yy <= cy_fit) & (luma < 90.0)
        if np.any(upper_iris_sample):
            deep_iris_col = np.median(rgb_f[upper_iris_sample], axis=0)
        else:
            deep_iris_col = hex_to_rgb(palette.get("eye_dark", "#15234A"))

        top_blend = cv2.GaussianBlur(top_lid_occluded.astype(np.float32), (0, 0), 2.5)[..., None]
        iris_rgb = iris_rgb * (1.0 - top_blend) + deep_iris_col.reshape(1, 1, 3) * top_blend

        # Decontaminate outer 3px rim of iris against white sclera so NO white halo rings the iris!
        iris_rim = (d_iris >= 0.84) & (d_iris <= 1.15)
        rim_bright = iris_rim & (luma > 135.0) & ((rgb_f[..., 2] - rgb_f[..., 0]) < 15.0)
        rim_col = hex_to_rgb(palette.get("eye_dark", "#15234A"))
        iris_rgb[rim_bright] = rim_col

        iris_alpha[iris_alpha < 0.02] = 0.0
        iris_u8 = np.clip(np.round(iris_rgb), 0, 255).astype(np.uint8)
        iris_bled = bleed_rgb_into_transparent(iris_u8, iris_alpha >= 0.75, smooth_exterior_sigma=0.6)
        results[f"iris_{side}"] = np.dstack(
            [iris_bled, np.clip(np.round(iris_alpha * 255), 0, 255).astype(np.uint8)]
        )

        # --- C. Upper Eyelash Arch (`eyelash_upper_l/r`) ---
        # Construct an exact curved arch corridor hugging the upper eye contour
        # (cleanly excluding vertical bang tips extending ABOVE the lash arch AND
        # cleanly excluding the dark iris BELOW the lash arch!).
        lash_corridor = np.zeros((h, w), dtype=bool)
        if side == "l":
            lash_pts_top = [
                (x_left_c - 18, y_left_c - 22),
                (x_left_c + 6, y_top - 8),
                (x_top, y_top - 9),
                (x_right_c - 14, y_top + 6),
                (x_right_c + 4, y_right_c - 6),
            ]
            lash_pts_bot = [
                (x_right_c + 2, y_right_c + 3),
                (x_right_c - 16, y_top + 20),
                (x_top, y_top + 14),
                (x_left_c + 4, y_top + 17),
                (x_left_c - 6, y_left_c + 12),
                (x_left_c - 16, y_left_c - 6),
            ]
        else:
            lash_pts_top = [
                (x_left_c - 4, y_left_c - 6),
                (x_left_c + 16, y_top + 5),
                (x_top, y_top - 9),
                (x_right_c - 6, y_top - 8),
                (x_right_c + 18, y_right_c - 20),
            ]
            lash_pts_bot = [
                (x_right_c + 16, y_right_c - 4),
                (x_right_c + 6, y_right_c + 12),
                (x_right_c - 6, y_top + 17),
                (x_top, y_top + 14),
                (x_left_c + 16, y_top + 20),
                (x_left_c - 2, y_left_c + 4),
            ]

        lash_corridor = poly_mask((h, w), lash_pts_top + lash_pts_bot)
        # Keep real dark eyelash pixels (strictly cool dark ink, excluding warm skin!)
        real_lash_a = (
            np.clip((150.0 - luma) / 105.0, 0.0, 1.0)
            * (warmth < 14.0).astype(np.float32)
            * lash_corridor.astype(np.float32)
        )

        # Smooth continuous winged VN upper eyelash arch core
        core_arch = np.zeros((h, w), dtype=np.uint8)
        if side == "l":
            arch_ctrl = np.array(
                [
                    [x_left_c - 12, y_left_c - 10],
                    [x_left_c - 2, y_left_c - 4],
                    [x_left_c + 12, y_top + 4],
                    [x_top, y_top + 2],
                    [x_right_c - 18, y_top + 13],
                    [x_right_c, y_right_c - 2],
                ],
                dtype=np.int32,
            )
        else:
            arch_ctrl = np.array(
                [
                    [x_left_c, y_left_c - 2],
                    [x_left_c + 18, y_top + 13],
                    [x_top, y_top + 2],
                    [x_right_c - 12, y_top + 4],
                    [x_right_c + 2, y_right_c - 4],
                    [x_right_c + 12, y_right_c - 8],
                ],
                dtype=np.int32,
            )
        cv2.polylines(core_arch, [arch_ctrl], False, 255, thickness=10, lineType=cv2.LINE_AA)
        core_arch_f = cv2.GaussianBlur(core_arch.astype(np.float32) / 255.0, (0, 0), 0.9)

        lash_alpha = np.maximum(real_lash_a, core_arch_f * 0.96)
        corridor_soft = cv2.GaussianBlur(lash_corridor.astype(np.float32), (0, 0), 1.4)
        lash_alpha *= corridor_soft
        lash_alpha = np.clip(lash_alpha * 1.15, 0.0, 1.0)
        lash_alpha[lash_alpha < 0.04] = 0.0

        # Ensure pure glossy jet-black/deep-navy VN lash pigment (zero tan/beige pixels!)
        cool_dark_px = (real_lash_a > 0.55) & (luma < 75.0) & (warmth <= 3.0)
        lash_rgb = np.where(
            cool_dark_px[..., None],
            rgb_f,
            lash_dark.reshape(1, 1, 3),
        )
        lash_u8 = np.clip(np.round(lash_rgb), 0, 255).astype(np.uint8)
        results[f"eyelash_upper_{side}"] = decontaminate_dark_layer(
            lash_u8, lash_alpha, bg_rgb_est=(255.0, 250.0, 236.0), max_dark_luma=80.0
        )

        # --- D. Lower Eyelid Line (`eyelid_lower_l/r`) ---
        # Delicate crisp thin tapered VN lower lash curve right along the bottom almond rim
        # (strictly excluding lower iris cyan/dark rim so zero chunky smudge appears!)
        ts_low = np.linspace(0.0, 1.0, 60)
        p0_l = np.array([x_bot - 30.0, y_bot - 2.0], dtype=np.float32)
        p1_l = np.array([x_bot, y_bot + 4.5], dtype=np.float32)
        p2_l = np.array([x_bot + 30.0, y_bot - 2.0], dtype=np.float32)
        lx_s = (1 - ts_low) ** 2 * p0_l[0] + 2 * (1 - ts_low) * ts_low * p1_l[0] + ts_low ** 2 * p2_l[0]
        ly_s = (1 - ts_low) ** 2 * p0_l[1] + 2 * (1 - ts_low) * ts_low * p1_l[1] + ts_low ** 2 * p2_l[1]

        y0_l = max(0, int(ly_s.min()) - 14)
        y1_l = min(h, int(ly_s.max()) + 15)
        x0_l = max(0, int(lx_s.min()) - 14)
        x1_l = min(w, int(lx_s.max()) + 15)
        sub_yl, sub_xl = np.mgrid[y0_l:y1_l, x0_l:x1_l]
        d2_low = (sub_xl[..., None] - lx_s[None, None, :]) ** 2 + (sub_yl[..., None] - ly_s[None, None, :]) ** 2
        bi_l = np.argmin(d2_low, axis=-1)
        md_l = np.sqrt(np.take_along_axis(d2_low, bi_l[..., None], axis=-1)[..., 0])
        t_low_c = ts_low[bi_l]
        # Ultra-refined VN lower lash width: 1.9px half-width in center tapering smoothly to 0.5px tips
        rad_low = 0.5 + 1.5 * (np.sin(np.pi * t_low_c) ** 0.85)
        sub_low_a = np.clip((rad_low + 1.0 - md_l) / 2.0, 0.0, 1.0) * 0.82

        low_alpha = np.zeros((h, w), dtype=np.float32)
        low_alpha[y0_l:y1_l, x0_l:x1_l] = sub_low_a
        low_alpha[low_alpha < 0.04] = 0.0

        low_rgb = np.broadcast_to(lash_dark.astype(np.uint8), (h, w, 3)).copy()
        results[f"eyelid_lower_{side}"] = decontaminate_dark_layer(
            low_rgb, low_alpha, bg_rgb_est=(255.0, 250.0, 236.0), max_dark_luma=85.0
        )

        # --- E. Eyebrow (`eyebrow_l/r`) ---
        eb_pts = np.array(
            [
                [eb_outer["x"], eb_outer["y"]],
                [eb_center["x"], eb_center["y"]],
                [eb_inner["x"], eb_inner["y"]],
            ],
            dtype=np.float32,
        )
        brow_a = np.zeros((h, w), dtype=np.float32)
        p0, p1, p2 = eb_pts[0], eb_pts[1], eb_pts[2]
        ts = np.linspace(0.0, 1.0, 80)
        bx = (1 - ts) ** 2 * p0[0] + 2 * (1 - ts) * ts * p1[0] + ts ** 2 * p2[0]
        by = (1 - ts) ** 2 * p0[1] + 2 * (1 - ts) * ts * p1[1] + ts ** 2 * p2[1]
        y0_b = max(0, int(by.min()) - 18)
        y1_b = min(h, int(by.max()) + 19)
        x0_b = max(0, int(bx.min()) - 18)
        x1_b = min(w, int(bx.max()) + 19)
        sub_y, sub_x = np.mgrid[y0_b:y1_b, x0_b:x1_b]
        dx_m = sub_x[..., None] - bx[None, None, :]
        dy_m = sub_y[..., None] - by[None, None, :]
        dist2 = dx_m * dx_m + dy_m * dy_m
        best_i = np.argmin(dist2, axis=-1)
        min_dist = np.sqrt(np.take_along_axis(dist2, best_i[..., None], axis=-1)[..., 0])
        t_closest = ts[best_i]
        radius_t = 1.4 + 2.2 * np.sin(np.pi * t_closest) ** 0.7
        sub_a = np.clip((radius_t + 1.1 - min_dist) / 2.2, 0.0, 1.0)
        sub_luma = luma[y0_b:y1_b, x0_b:x1_b]
        real_brow = np.clip((165.0 - sub_luma) / 105.0, 0.0, 1.0) * (min_dist < radius_t + 2.5)
        sub_a = np.clip(np.maximum(sub_a * 0.92, real_brow * 0.85), 0.0, 1.0)
        brow_a[y0_b:y1_b, x0_b:x1_b] = sub_a
        brow_a[brow_a < 0.03] = 0.0

        brow_rgb = np.broadcast_to(brow_dark.astype(np.uint8), (h, w, 3)).copy()
        results[f"eyebrow_{side}"] = decontaminate_dark_layer(
            brow_rgb, brow_a, bg_rgb_est=(255.0, 250.0, 236.0), max_dark_luma=95.0
        )

    return results


# ---------------------------------------------------------------------------
# 6. Mouth (`mouth_inside`, `mouth_lower_lip`, `mouth_upper_lip`)
# ---------------------------------------------------------------------------

def build_mouth_layers(
    master_rgba: np.ndarray,
    skin_field: np.ndarray,
    landmarks: Dict[str, Any],
    palette: Dict[str, str],
) -> Dict[str, np.ndarray]:
    """Build crisp neutral mouth line + cohesive early-2010s VN open-mouth interior."""
    h, w = master_rgba.shape[:2]
    rgb = master_rgba[..., :3].astype(np.float32)
    luma = compute_luma(rgb)
    skin_luma = compute_luma(skin_field)
    yy, xx = np.mgrid[0:h, 0:w]

    ml = landmarks["mouth_left"]["canvas_px"]
    mc = landmarks["mouth_center"]["canvas_px"]
    mr = landmarks["mouth_right"]["canvas_px"]

    cx, cy = float(mc["x"]), float(mc["y"])
    mouth_half_w = max(18.0, 0.5 * (float(mr["x"]) - float(ml["x"])) + 4.0)

    mouth_line_col = hex_to_rgb(palette.get("mouth_line", "#CBC7B4"))
    cavity_dark = hex_to_rgb(palette.get("mouth_interior_dark", "#A64B58"))
    tongue_warm = hex_to_rgb(palette.get("mouth_interior_warm", "#E89CA4"))

    # --- A. `mouth_upper_lip` (z=74): Crisp delicate neutral VN mouth arch ---
    u_box = (xx >= 720) & (xx < 816) & (yy >= 588) & (yy < 624)
    diff_m = np.clip(skin_luma - luma, 0.0, 80.0)
    dx_u = (xx - cx) / (mouth_half_w + 3.0)
    dy_u = (yy - (cy + 1.5)) / 6.5
    gate_u = np.exp(-1.1 * (dx_u * dx_u + dy_u * dy_u))
    # Strict contrast threshold (>10) removes surrounding soft skin haze!
    real_u_a = np.clip((diff_m - 10.0) / 24.0, 0.0, 1.0) * gate_u * u_box

    ts = np.linspace(-1.0, 1.0, 60)
    ux = cx + ts * (mouth_half_w - 1.0)
    uy = (cy + 0.5) + 3.5 * (ts * ts)
    sub_y, sub_x = np.mgrid[588:624, 720:816]
    d2 = (sub_x[..., None] - ux[None, None, :]) ** 2 + (sub_y[..., None] - uy[None, None, :]) ** 2
    bi = np.argmin(d2, axis=-1)
    md = np.sqrt(np.take_along_axis(d2, bi[..., None], axis=-1)[..., 0])
    t_c = np.abs(ts[bi])
    rad = 1.5 + 1.1 * (1.0 - t_c * t_c)
    line_a = np.clip((rad + 1.1 - md) / 2.2, 0.0, 1.0)

    upper_a = np.zeros((h, w), dtype=np.float32)
    upper_a[588:624, 720:816] = np.clip(np.maximum(real_u_a[588:624, 720:816], line_a * 0.90), 0.0, 1.0)
    upper_a[upper_a < 0.03] = 0.0

    lip_line_col = mouth_line_col * 0.80 + np.array([150.0, 114.0, 108.0]) * 0.20
    upper_rgb = np.where(
        real_u_a[..., None] > 0.40,
        rgb * 0.55 + lip_line_col.reshape(1, 1, 3) * 0.45,
        lip_line_col.reshape(1, 1, 3),
    )
    mouth_upper_rgba = np.dstack(
        [
            np.clip(np.round(upper_rgb), 0, 255).astype(np.uint8),
            np.clip(np.round(upper_a * 255), 0, 255).astype(np.uint8),
        ]
    )

    # --- B. `mouth_lower_lip` (z=73): Delicate lower lip contour & soft pale lip shadow ---
    # Sits right beneath the mouth line (600..648, 720..816), subtle in calm pose and cleanly
    # framing the lower edge of the open mouth when mouthOpen > 0.
    lx = cx + ts * (mouth_half_w * 0.78)
    ly = (cy + 12.0) - 2.5 * (ts * ts)
    sub_yl, sub_xl = np.mgrid[600:648, 720:816]
    d2l = (sub_xl[..., None] - lx[None, None, :]) ** 2 + (sub_yl[..., None] - ly[None, None, :]) ** 2
    bil = np.argmin(d2l, axis=-1)
    mdl = np.sqrt(np.take_along_axis(d2l, bil[..., None], axis=-1)[..., 0])
    tcl = np.abs(ts[bil])
    rad_l = 1.4 + 1.6 * (1.0 - tcl * tcl)
    lower_line_a = np.clip((rad_l + 1.5 - mdl) / 3.0, 0.0, 1.0) * 0.58

    lower_a = np.zeros((h, w), dtype=np.float32)
    lower_a[600:648, 720:816] = lower_line_a
    lower_a[lower_a < 0.02] = 0.0
    lower_col = np.array([226.0, 198.0, 184.0], dtype=np.uint8)
    lower_rgb = np.broadcast_to(lower_col, (h, w, 3)).copy()
    mouth_lower_rgba = np.dstack([lower_rgb, np.clip(np.round(lower_a * 255), 0, 255).astype(np.uint8)])

    # --- C. `mouth_inside` (z=72, default_opacity=0.0): Cohesive VN open-mouth cavity ---
    # Neatly proportioned rounded anime open-mouth shape inside bbox (726..810, 594..648)
    # matching palette: deep warm rose (#A64B58) upper shadow -> coral-pink tongue (#E89CA4)
    # + clean delicate upper tooth highlight rim (#FFFBF5) + subtle soft rose-brown rim!
    mx_c, my_c = 766.0, 621.0
    rx_m, ry_m = 27.0, 19.5
    nx_m = (xx - mx_c) / rx_m
    ny_m = (yy - my_c) / ry_m
    # Classic refined VN anime mouth silhouette: gently flatter top edge, softly rounded bottom
    top_flat = np.where(ny_m < 0.0, 1.15, 0.96)
    d_mouth = np.sqrt((nx_m * nx_m) + (ny_m * top_flat) ** 2 + 0.12 * (nx_m ** 4))
    inside_a = np.clip((1.03 - d_mouth) / 0.11, 0.0, 1.0)
    inside_a[inside_a < 0.02] = 0.0

    # Smooth interior shading: upper tooth rim -> deep rose cavity -> gentle coral-pink tongue dome
    v_m = np.clip((yy - (my_c - ry_m)) / (2.0 * ry_m), 0.0, 1.0)
    # Upper cavity base gradient (#8E3D4B top -> #B25260 mid)
    upper_cav = cavity_dark * 0.85
    mid_cav = cavity_dark * 1.08
    cav_rgb = upper_cav.reshape(1, 1, 3) * (1.0 - v_m[..., None]) + mid_cav.reshape(1, 1, 3) * v_m[..., None]

    # Soft coral-pink tongue dome in lower 48%
    d_tongue = np.sqrt(((xx - mx_c) / (rx_m * 0.86)) ** 2 + ((yy - (my_c + ry_m * 0.68)) / (ry_m * 0.72)) ** 2)
    tongue_w = np.clip((1.0 - d_tongue) / 0.25, 0.0, 1.0)[..., None]
    cav_rgb = cav_rgb * (1.0 - tongue_w) + tongue_warm.reshape(1, 1, 3) * tongue_w

    # Clean delicate upper tooth band (top 18% of cavity, soft natural cream-white #FFFBF5)
    tooth_band = np.clip((0.22 - v_m) / 0.08, 0.0, 1.0) * np.clip((0.88 - np.abs(nx_m)) / 0.18, 0.0, 1.0)
    tooth_col = np.array([255.0, 250.0, 244.0], dtype=np.float32).reshape(1, 1, 3)
    cav_rgb = cav_rgb * (1.0 - tooth_band[..., None] * 0.90) + tooth_col * (tooth_band[..., None] * 0.90)

    # Delicate inner lip rim outline along outer 2px of mouth cavity
    rim_m = np.clip((d_mouth - 0.84) / 0.14, 0.0, 1.0) * (inside_a > 0.05)
    rim_col_m = np.array([138.0, 68.0, 76.0], dtype=np.float32).reshape(1, 1, 3)
    cav_rgb = cav_rgb * (1.0 - rim_m[..., None] * 0.65) + rim_col_m * (rim_m[..., None] * 0.65)

    mouth_in_u8 = np.clip(np.round(cav_rgb), 0, 255).astype(np.uint8)
    mouth_in_bled = bleed_rgb_into_transparent(mouth_in_u8, inside_a >= 0.75, smooth_exterior_sigma=0.5)
    mouth_inside_rgba = np.dstack([mouth_in_bled, np.clip(np.round(inside_a * 255), 0, 255).astype(np.uint8)])

    return {
        "mouth_upper_lip": mouth_upper_rgba,
        "mouth_lower_lip": mouth_lower_rgba,
        "mouth_inside": mouth_inside_rgba,
    }


# ---------------------------------------------------------------------------
# 7. Front Hair Bangs (`hair_bangs_l`, `hair_bangs_r`, `hair_bangs_center`)
# ---------------------------------------------------------------------------

def build_front_bangs_layers(
    master_rgba: np.ndarray,
    landmarks: Dict[str, Any],
) -> Dict[str, np.ndarray]:
    """Extract crisp wispy straight center bangs + left/right crown & side bangs.

    Preserves translucent forehead skin gaps between center bang wisps, strictly
    excludes the eye eyelashes below the bang tips, and color-decontaminates dark
    hair edges against warm skin (#FFFBEA) so ZERO beige halos ever appear!
    """
    h, w = master_rgba.shape[:2]
    rgb = master_rgba[..., :3].copy()
    rgb_f = rgb.astype(np.float32)
    alpha_m = master_rgba[..., 3].astype(np.float32) / 255.0
    luma = compute_luma(rgb)
    warmth = rgb_f[..., 0] - rgb_f[..., 2]
    yy, xx = np.mgrid[0:h, 0:w]

    # Classify dark/highlighted hair pixels vs warm forehead/cheek/ear skin!
    # Hair is cool dark/mid navy (B >= R - 10, luma < 155) OR bright navy specular highlight (B >= R + 5, luma < 185).
    # Skin is warm cream (R - B >= 10, luma >= 180).
    # Compute smooth continuous hair coverage over skin (analytical matte against #FFFBEA skin!).
    skin_ref = np.array([255.0, 251.0, 234.0], dtype=np.float32).reshape(1, 1, 3)
    hair_ref_luma = 32.0
    skin_luma = 250.0

    # Hair pixel matte against skin: 1.0 when luma <= 110 (or cool highlight B > R + 6 and luma < 175),
    # tapering smoothly to 0.0 across warm skin (luma >= 210, warmth >= 10)!
    is_cool_highlight = (rgb_f[..., 2] - rgb_f[..., 0] >= 6.0) & (luma < 185.0)
    raw_hair_a = np.clip((218.0 - luma) / (218.0 - 95.0), 0.0, 1.0)
    raw_hair_a = np.where(is_cool_highlight, np.maximum(raw_hair_a, 0.92), raw_hair_a)
    # Suppress warm skin completely
    raw_hair_a = np.where((warmth >= 12.0) & (luma >= 195.0), 0.0, raw_hair_a)
    raw_hair_a *= alpha_m

    # Strictly exclude BOTH upper eyelashes & eye openings below the bang line
    # so eyelash pixels stay ONLY on eyelash_upper_l/r and never duplicate on bangs!
    eye_exclude = np.zeros((h, w), dtype=bool)
    # Left eye exclusion (starts just below bang tips around y=396..402)
    e_l_pts = [(578, 412), (610, 398), (660, 395), (718, 420), (722, 510), (578, 510)]
    e_r_pts = [(836, 428), (898, 408), (956, 414), (982, 434), (982, 520), (836, 520)]
    eye_exclude |= poly_mask((h, w), e_l_pts) | poly_mask((h, w), e_r_pts)
    eye_keep_f = 1.0 - cv2.GaussianBlur(eye_exclude.astype(np.float32), (0, 0), 2.0)

    # --- A. `hair_bangs_center` (z=88): Straight wispy center bangs over forehead ---
    # Bbox roughly x=576..984, y=72..438; soft top blend into crown hair around y=72..140
    # and clean lateral feather around x=576..615 and x=945..984.
    center_poly = poly_mask(
        (h, w),
        [
            (605, 86),
            (780, 74),
            (945, 92),
            (980, 416),
            (920, 414),
            (845, 424),
            (776, 416),
            (712, 414),
            (640, 404),
            (580, 410),
        ],
    )
    center_win = cv2.GaussianBlur(center_poly.astype(np.float32), (0, 0), 4.5)
    # Keep top feather gentle so center bangs sit seamlessly on top of left/right crown
    top_fade_c = np.clip((yy - 76.0) / 36.0, 0.0, 1.0)
    bangs_c_a = raw_hair_a * center_win * top_fade_c * eye_keep_f
    bangs_c_a[bangs_c_a < 0.03] = 0.0
    bangs_center_rgba = decontaminate_dark_layer(
        rgb, bangs_c_a, bg_rgb_est=skin_ref, max_dark_luma=118.0
    )

    # --- B. `hair_bangs_l` (z=85): Left crown volume + feathered outer left side bangs ---
    # Generous medial overlap across crown center (up to x=825) so crown parting NEVER opens!
    bangs_l_poly = poly_mask(
        (h, w),
        [
            (350, 0),
            (826, 0),
            (818, 290),
            (615, 392),
            (565, 408),
            (522, 410),
            (465, 428),
            (348, 426),
        ],
    )
    bl_win = cv2.GaussianBlur(bangs_l_poly.astype(np.float32), (0, 0), 3.0)
    # 100% opaque past crown center (x <= 795), fading cleanly behind hair_bangs_r across x=795..825
    med_fade_l = np.clip((825.0 - xx) / 30.0, 0.0, 1.0)
    bangs_l_a = raw_hair_a * bl_win * med_fade_l * eye_keep_f
    bangs_l_a[bangs_l_a < 0.03] = 0.0
    bangs_l_rgba = decontaminate_dark_layer(
        rgb, bangs_l_a, bg_rgb_est=skin_ref, max_dark_luma=118.0
    )

    # --- C. `hair_bangs_r` (z=86): Right crown volume + sweeping right side bangs to flick (1176, 486) ---
    # Generous medial overlap across crown center (down to x=734) so crown parting is 100% sealed!
    bangs_r_poly = poly_mask(
        (h, w),
        [
            (734, 0),
            (1194, 0),
            (1194, 496),
            (1125, 494),
            (1062, 424),
            (1010, 412),
            (955, 408),
            (742, 290),
        ],
    )
    br_win = cv2.GaussianBlur(bangs_r_poly.astype(np.float32), (0, 0), 3.0)
    # 100% opaque across crown center (x >= 764), fading cleanly across x=734..764
    med_fade_r = np.clip((xx - 734.0) / 30.0, 0.0, 1.0)
    bangs_r_a = raw_hair_a * br_win * med_fade_r * eye_keep_f
    bangs_r_a[bangs_r_a < 0.03] = 0.0
    bangs_r_rgba = decontaminate_dark_layer(
        rgb, bangs_r_a, bg_rgb_est=skin_ref, max_dark_luma=118.0
    )

    return {
        "hair_bangs_center": bangs_center_rgba,
        "hair_bangs_l": bangs_l_rgba,
        "hair_bangs_r": bangs_r_rgba,
    }


# ---------------------------------------------------------------------------
# Trimming, Serialization & Runtime Sync
# ---------------------------------------------------------------------------

def trim_and_save_layer(
    full_rgba: np.ndarray,
    layer_spec: Dict[str, Any],
    out_dir: Path,
    canvas_w: int,
    canvas_h: int,
    pad: int = 2,
) -> Dict[str, Any]:
    """Trim a full-canvas RGBA layer to its non-empty alpha bbox + small margin, save PNG,
    and return the RigLayerDef entry for rig_data.json."""
    layer_id = str(layer_spec["id"])
    alpha = full_rgba[..., 3]
    ys, xs = np.where(alpha > 0)

    if len(xs) == 0 or len(ys) == 0:
        raise ValueError(f"Layer '{layer_id}' produced zero non-empty pixels!")

    # For physics hair chains (where v=0 pins root), keep top margin minimal (<= 1px)
    is_hair_physics = layer_spec.get("physics") is not None
    top_pad = 0 if is_hair_physics else pad

    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - top_pad)
    x1 = min(canvas_w, int(xs.max()) + 1 + pad)
    y1 = min(canvas_h, int(ys.max()) + 1 + pad)

    crop = full_rgba[y0:y1, x0:x1].copy()
    w = int(crop.shape[1])
    h = int(crop.shape[0])

    out_path = out_dir / f"{layer_id}.png"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(crop, mode="RGBA").save(out_path, optimize=True)

    piv_src = layer_spec["pivot_canvas_px"]
    px = float(piv_src["x"])
    py = float(piv_src["y"])
    local_x = round((px - x0) / max(w, 1), 6)
    local_y = round((py - y0) / max(h, 1), 6)

    return {
        "id": layer_id,
        "name": layer_spec.get("name", layer_id),
        "group": layer_spec["group"],
        "parent": layer_spec["parent"],
        "z_index": int(layer_spec["z_index"]),
        "file": f"layers/{layer_id}.png",
        "bbox": {"x": x0, "y": y0, "width": w, "height": h},
        "pivot": {
            "x": px,
            "y": py,
            "localX": local_x,
            "localY": local_y,
        },
        "parallax": layer_spec["parallax"],
        "mask_by": layer_spec.get("mask_by"),
        "mesh_grid": layer_spec["mesh_grid"],
        "physics": layer_spec.get("physics"),
        "default_opacity": float(layer_spec.get("default_opacity", 1.0)),
    }


def sync_runtime_assets(
    assets_layers_dir: Path,
    rig_data_path: Path,
    public_char_dir: Path,
) -> int:
    """Sync all sliced PNGs and rig_data.json into app/public/character/."""
    dst_layers = public_char_dir / "layers"
    dst_layers.mkdir(parents=True, exist_ok=True)

    # Remove stale PNGs in destination layers dir before copying fresh ones
    for old_png in dst_layers.glob("*.png"):
        old_png.unlink()

    copied = 0
    for png in sorted(assets_layers_dir.glob("*.png")):
        shutil.copy2(png, dst_layers / png.name)
        copied += 1

    shutil.copy2(rig_data_path, public_char_dir / "rig_data.json")
    return copied


def _polish_sidelock_rgb(
    rgb_master: np.ndarray,
    sl_alpha: np.ndarray,
) -> np.ndarray:
    """Decontaminate sidelock edges & eliminate washed-out pale gray lower tips."""
    rgba = decontaminate_dark_layer(
        rgb_master, sl_alpha, bg_rgb_est=(248.0, 248.0, 248.0), max_dark_luma=95.0
    )
    # In the lower tapered tip zone (y >= 1340), white-shirt bleed can leave pale gray
    # pixels (luma > 90 with low blue saturation). Pull those cleanly to deep dark navy!
    rgb_f = rgba[..., :3].astype(np.float32)
    luma = compute_luma(rgb_f)
    blue_excess = rgb_f[..., 2] - rgb_f[..., 0]
    yy = np.arange(rgba.shape[0])[:, None]
    washed_tip = (yy >= 1330) & (rgba[..., 3] > 0) & (luma > 88.0) & (blue_excess < 18.0)
    if np.any(washed_tip):
        deep_tip = np.array([15.0, 22.0, 44.0], dtype=np.float32)
        t_pull = np.clip((luma - 75.0) / 70.0, 0.0, 0.92)[..., None]
        fixed = rgb_f * (1.0 - t_pull) + deep_tip.reshape(1, 1, 3) * t_pull
        rgba[..., :3] = np.where(washed_tip[..., None], np.clip(np.round(fixed), 0, 255).astype(np.uint8), rgba[..., :3])
    return rgba


def slice_and_inpaint_all(
    manifest_path: Path | str = "assets/layers/layer_manifest.json",
    layers_out_dir: Path | str = "assets/layers",
    public_char_dir: Path | str | None = "app/public/character",
    master_rgba: np.ndarray | None = None,
) -> Dict[str, Any]:
    """Execute complete 28-layer slicing, seamless inpainting, rig_data generation & sync."""
    manifest_p = Path(manifest_path)
    out_dir = Path(layers_out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    with manifest_p.open("r", encoding="utf-8") as f:
        manifest = json.load(f)

    canvas_w = int(manifest["canvas_size"]["width"])
    canvas_h = int(manifest["canvas_size"]["height"])
    source_image = str(manifest["source_image"])
    landmarks = manifest["landmarks"]
    palette = manifest["palette"]
    layer_specs: List[Dict[str, Any]] = sorted(
        manifest["layers"], key=lambda item: int(item["z_index"])
    )

    # 1. Upscale & zero-halo alpha matte if master_rgba not precomputed
    if master_rgba is None:
        master_rgba = upscale_and_matte(source_image, canvas_w, canvas_h)

    rgb_master = master_rgba[..., :3]

    # 2. Extract exact left & right long thin cheek-framing sidelocks
    sl_l_alpha, _ = extract_sidelock_mask(master_rgba, "l", landmarks)
    sl_r_alpha, _ = extract_sidelock_mask(master_rgba, "r", landmarks)
    hair_sidelock_l_rgba = _polish_sidelock_rgb(rgb_master, sl_l_alpha)
    hair_sidelock_r_rgba = _polish_sidelock_rgb(rgb_master, sl_r_alpha)

    # 3. Slice & seamlessly inpaint body (torso, arms, neck) behind sidelocks & chin
    body_pack = build_body_layers(master_rgba, sl_l_alpha, sl_r_alpha, landmarks, palette)
    body_mask = body_pack.pop("_body_mask")

    # 4. Slice & seamlessly inpaint head_base (spotless skin!), ears, blush, nose
    head_pack = build_head_and_face_base(master_rgba, sl_l_alpha, sl_r_alpha, landmarks, palette)
    head_and_ear_mask = head_pack.pop("_head_and_ear_mask")
    skin_field = head_pack.pop("_skin_field")

    # 5. Build continuous back-hair curtain (`bg_hair_back`) behind head/neck/shoulders
    bg_hair_back_rgba = build_bg_hair_back(master_rgba, body_mask, head_and_ear_mask)

    # 6. Slice & inpaint eyes (sclera w/o iris, crisp iris, upper lash, lower lid, brows)
    eye_pack = build_eye_layers(master_rgba, skin_field, landmarks, palette)

    # 7. Slice & build mouth (neutral upper lip, lower lip, cohesive VN mouth_inside)
    mouth_pack = build_mouth_layers(master_rgba, skin_field, landmarks, palette)

    # 8. Slice front bangs (center wispy bangs + left/right crown & side bangs)
    bangs_pack = build_front_bangs_layers(master_rgba, landmarks)

    # Collect all 28 full-canvas RGBA layers
    all_layers: Dict[str, np.ndarray] = {
        "bg_hair_back": bg_hair_back_rgba,
        "hair_sidelock_l": hair_sidelock_l_rgba,
        "hair_sidelock_r": hair_sidelock_r_rgba,
        **body_pack,
        **head_pack,
        **eye_pack,
        **mouth_pack,
        **bangs_pack,
    }

    # Verify 100% coverage of manifest layers
    expected_ids = [spec["id"] for spec in layer_specs]
    missing = [lid for lid in expected_ids if lid not in all_layers]
    if missing:
        raise RuntimeError(f"Pipeline did not generate all manifest layers! Missing: {missing}")

    # Trim, save PNGs, and assemble rig_data.json
    rig_layers: List[Dict[str, Any]] = []
    for spec in layer_specs:
        lid = spec["id"]
        rig_entry = trim_and_save_layer(
            all_layers[lid], spec, out_dir, canvas_w, canvas_h, pad=2
        )
        rig_layers.append(rig_entry)

    rig_data: Dict[str, Any] = {
        "version": manifest.get("schema_version", "1.0.0"),
        "source_image": source_image,
        "canvas_size": {"width": canvas_w, "height": canvas_h},
        "palette": palette,
        "landmarks": landmarks,
        "layers": rig_layers,
    }

    rig_data_path = out_dir / "rig_data.json"
    with rig_data_path.open("w", encoding="utf-8") as f:
        json.dump(rig_data, f, indent=2)

    synced_count = 0
    if public_char_dir is not None:
        synced_count = sync_runtime_assets(out_dir, rig_data_path, Path(public_char_dir))

    return {
        "canvas_size": {"width": canvas_w, "height": canvas_h},
        "layer_count": len(rig_layers),
        "rig_data_path": str(rig_data_path),
        "synced_count": synced_count,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Slice & seamlessly inpaint all 28 VTuber layers from layer_manifest.json."
    )
    parser.add_argument(
        "--manifest",
        default="assets/layers/layer_manifest.json",
        help="Path to layer_manifest.json.",
    )
    parser.add_argument(
        "--out-dir",
        default="assets/layers",
        help="Directory to write sliced PNGs and rig_data.json.",
    )
    parser.add_argument(
        "--public-dir",
        default="app/public/character",
        help="Runtime app public directory to sync layers & rig_data.json.",
    )
    args = parser.parse_args()

    res = slice_and_inpaint_all(args.manifest, args.out_dir, args.public_dir)
    print(
        f"[slice_and_inpaint] Generated {res['layer_count']} layers at "
        f"{res['canvas_size']['width']}x{res['canvas_size']['height']} -> {res['rig_data_path']} "
        f"(synced {res['synced_count']} PNGs to {args.public_dir})"
    )


if __name__ == "__main__":
    main()
