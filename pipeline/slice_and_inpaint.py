"""Multi-source lossless 2.5D layer ingestion, minimal-cut slicing, and bindings export.

Supports three cleanly routed ingestion modes:
  1. `psd`         — External artist/AI PSD (`assets/ref/character_layers.psd`) via `psd-tools`.
  2. `expressions` — Official multi-expression RGBA sprites (`assets/ref/expressions/neutral.png`
                     plus optional `blink.png`, `mouth_open.png`, `smile.png`, `sad.png`,
                     `blush.png`, `surprised.png`). Extracts true artist-drawn expression
                     patches via aligned `absdiff` + soft feathered masks while preserving
                     100% untouched original `neutral.png` pixels.
  3. `minimal_cut` — Zero-destruction fallback on `assets/ref/sprite_shirt_front.png`.
                     Strictly bans all synthetic face/sclera/eyelash/mouth drawing and
                     produces 8–10 cohesive parts with untouched `HeadUnified` pixels.
"""

from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image

from pipeline.upscale_and_matte import (
    WEIGHTS_DIR,
    bleed_alpha_edges,
    compute_target_size,
    has_real_alpha,
    load_and_prepare_source,
    upscale_rgba_clean,
)

logger = logging.getLogger(__name__)

REPO_ROOT = Path(__file__).resolve().parent.parent
REF_DIR = REPO_ROOT / "assets" / "ref"
LAYERS_DIR = REPO_ROOT / "assets" / "layers"
PUBLIC_CHAR_DIR = REPO_ROOT / "app" / "public" / "character"

# Standard Live2D Part ID mapping aliases for Mode 1 (external PSD)
PSD_NAME_ALIASES: List[Tuple[str, Tuple[str, ...], str, str, int, float, str]] = [
    # (canonical_id, keywords, group, deformer_parent, z_index, depth_z, role)
    ("BackHair", ("back_hair", "backhair", "hair_back", "bg_hair", "rear_hair"), "Hair", "BodyWarp", 10, -0.45, "back_hair"),
    ("BodyTorso", ("body", "torso", "cloth", "shirt", "blazer", "dress", "arm"), "Body", "BodyWarp", 20, 0.0, "body_torso"),
    ("ChinShadow", ("chin_shadow", "chinshadow", "neck_shadow"), "Body", "NeckRotation", 32, 0.06, "chin_shadow"),
    ("Neck", ("neck", "throat"), "Body", "NeckRotation", 28, 0.04, "neck"),
    ("HeadUnified", ("head", "face", "skin", "front_hair", "fronthair", "bangs"), "Head", "HeadXYWarp", 40, 0.12, "head_unified"),
    ("FrontHair", ("front_hair", "fronthair", "bangs", "forelock"), "Hair", "HeadXYWarp", 44, 0.28, "front_hair"),
    ("SideHairL", ("side_hair_l", "sidehairl", "sidelock_l", "hair_side_l", "left_side_hair"), "Hair", "HeadXYWarp", 45, 0.24, "side_hair_l"),
    ("SideHairR", ("side_hair_r", "sidehairr", "sidelock_r", "hair_side_r", "right_side_hair"), "Hair", "HeadXYWarp", 46, 0.24, "side_hair_r"),
    ("IrisL", ("iris_l", "irisl", "pupil_l", "eye_ball_l", "left_iris"), "Eyes", "HeadXYWarp", 52, 0.34, "iris_l"),
    ("IrisR", ("iris_r", "irisr", "pupil_r", "eye_ball_r", "right_iris"), "Eyes", "HeadXYWarp", 53, 0.34, "iris_r"),
    ("BlinkOverlayL", ("blink_l", "left_eye", "eye_l", "eyelid_l"), "Eyes", "HeadXYWarp", 60, 0.36, "blink_l"),
    ("BlinkOverlayR", ("blink_r", "right_eye", "eye_r", "eyelid_r"), "Eyes", "HeadXYWarp", 61, 0.36, "blink_r"),
    ("MouthOverlay", ("mouth", "lip", "oral"), "Mouth", "HeadXYWarp", 65, 0.40, "mouth_overlay"),
]


def _trim_rgba(rgba: np.ndarray, pad: int = 2) -> Tuple[np.ndarray, Dict[str, int]]:
    """Trim an RGBA canvas-sized layer to its non-empty alpha bounding box."""
    h, w = rgba.shape[:2]
    ys, xs = np.where(rgba[..., 3] > 2)
    if len(xs) == 0:
        # Return a tiny 4x4 transparent patch at center so layer never crashes downstream
        cx, cy = w // 2, h // 2
        return np.zeros((4, 4, 4), dtype=np.uint8), {"x": cx, "y": cy, "width": 4, "height": 4}
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(w, int(xs.max()) + 1 + pad)
    y1 = min(h, int(ys.max()) + 1 + pad)
    cropped = bleed_alpha_edges(rgba[y0:y1, x0:x1], iterations=3)
    return cropped, {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0}


def _save_part_png(part_id: str, canvas_rgba: np.ndarray, out_dir: Path) -> Dict[str, int]:
    trimmed, bbox = _trim_rgba(canvas_rgba, pad=2)
    out_path = out_dir / f"{part_id}.png"
    Image.fromarray(trimmed, mode="RGBA").save(out_path)
    return bbox


def _catmull_rom_closed(pts: List[Tuple[float, float]], subdivisions: int = 12) -> np.ndarray:
    """Subdivide a closed polygon using a centripetal Catmull-Rom spline (alpha=0.5)."""
    n = len(pts)
    if n < 3:
        return np.array(pts, dtype=np.float32)

    p = np.array(pts, dtype=np.float32)
    out: List[np.ndarray] = []
    alpha = 0.5

    for i in range(n):
        p0 = p[(i - 1) % n]
        p1 = p[i]
        p2 = p[(i + 1) % n]
        p3 = p[(i + 2) % n]

        def _tj(ti: float, pa: np.ndarray, pb: np.ndarray) -> float:
            dist = float(np.hypot(pb[0] - pa[0], pb[1] - pa[1]))
            return ti + max(dist, 1e-3) ** alpha

        t0 = 0.0
        t1 = _tj(t0, p0, p1)
        t2 = _tj(t1, p1, p2)
        t3 = _tj(t2, p2, p3)

        ts = np.linspace(t1, t2, subdivisions, endpoint=False)
        for t in ts:
            a1 = (t1 - t) / max(t1 - t0, 1e-5) * p0 + (t - t0) / max(t1 - t0, 1e-5) * p1
            a2 = (t2 - t) / max(t2 - t1, 1e-5) * p1 + (t - t1) / max(t2 - t1, 1e-5) * p2
            a3 = (t3 - t) / max(t3 - t2, 1e-5) * p2 + (t - t2) / max(t3 - t2, 1e-5) * p3
            b1 = (t2 - t) / max(t2 - t0, 1e-5) * a1 + (t - t0) / max(t2 - t0, 1e-5) * a2
            b2 = (t3 - t) / max(t3 - t1, 1e-5) * a2 + (t - t1) / max(t3 - t1, 1e-5) * a3
            c = (t2 - t) / max(t2 - t1, 1e-5) * b1 + (t - t1) / max(t2 - t1, 1e-5) * b2
            out.append(c)

    return np.array(out, dtype=np.float32)


def _smooth_polygon_mask(h: int, w: int, pts: List[Tuple[float, float]], subdivisions: int = 12) -> np.ndarray:
    """Rasterize a smooth centripetal Catmull-Rom closed contour with anti-aliasing."""
    mask = np.zeros((h, w), dtype=np.uint8)
    dense = _catmull_rom_closed(pts, subdivisions=subdivisions)
    dense[:, 0] = np.clip(dense[:, 0], 0.0, float(w - 1))
    dense[:, 1] = np.clip(dense[:, 1], 0.0, float(h - 1))
    arr = np.round(dense).astype(np.int32)
    cv2.fillPoly(mask, [arr], 255, lineType=cv2.LINE_AA)
    return mask


def _feather_mask(mask_u8: np.ndarray, sigma: float) -> np.ndarray:
    if sigma <= 0:
        return mask_u8.astype(np.float32) / 255.0
    k = max(3, int(round(sigma * 4)) | 1)
    return np.clip(cv2.GaussianBlur(mask_u8.astype(np.float32) / 255.0, (k, k), sigma), 0.0, 1.0)


def _inpaint_behind_strip(
    rgba: np.ndarray,
    strip_mask_u8: np.ndarray,
    valid_cloth_mask: np.ndarray,
) -> np.ndarray:
    """Cleanly inpaint clothing/skin behind a thin sidelock strip using local Telea + horizontal blend."""
    out = rgba.copy()
    inpaint_mask = ((strip_mask_u8 > 20) & (rgba[..., 3] > 20)).astype(np.uint8) * 255
    if not np.any(inpaint_mask):
        return out

    # Dilate slightly so dark hair fringe pixels are fully replaced
    dilated = cv2.dilate(inpaint_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    dilated = np.where(valid_cloth_mask, dilated, 0).astype(np.uint8)
    if not np.any(dilated):
        return out

    bgr = cv2.cvtColor(out[..., :3], cv2.COLOR_RGB2BGR)
    repaired_bgr = cv2.inpaint(bgr, dilated, inpaintRadius=7, flags=cv2.INPAINT_TELEA)
    repaired_rgb = cv2.cvtColor(repaired_bgr, cv2.COLOR_BGR2RGB)

    # Blend seamlessly with a 2px feather
    blend_f = _feather_mask(dilated, sigma=1.4)[..., None]
    out[..., :3] = np.clip(
        np.round(out[..., :3].astype(np.float32) * (1.0 - blend_f) + repaired_rgb.astype(np.float32) * blend_f),
        0,
        255,
    ).astype(np.uint8)
    return out


def _extract_absdiff_patch(
    expr_rgba: np.ndarray,
    neutral_rgba: np.ndarray,
    roi: Tuple[int, int, int, int],
    diff_threshold: int = 12,
    dilate_px: int = 5,
    feather_sigma: float = 2.4,
) -> np.ndarray:
    """Extract a true artist-drawn expression patch via aligned absdiff + soft feathered mask."""
    h, w = neutral_rgba.shape[:2]
    x0, y0, x1, y1 = roi
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(w, x1), min(h, y1)

    diff = np.abs(
        expr_rgba[y0:y1, x0:x1].astype(np.int16) - neutral_rgba[y0:y1, x0:x1].astype(np.int16)
    ).max(axis=2)
    raw_mask = (diff > diff_threshold).astype(np.uint8) * 255
    if not np.any(raw_mask):
        return np.zeros((h, w, 4), dtype=np.uint8)

    # Close tiny gaps inside strokes and dilate gently for clean feathered overlap
    close_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    closed = cv2.morphologyEx(raw_mask, cv2.MORPH_CLOSE, close_k)
    dil_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (dilate_px * 2 + 1, dilate_px * 2 + 1))
    dilated = cv2.dilate(closed, dil_k)
    soft_f = _feather_mask(dilated, sigma=feather_sigma)

    # Keep interior of changed pixels at 100% opacity so original open eyes never bleed through
    core_f = _feather_mask(cv2.dilate(closed, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))), sigma=1.0)
    mask_f = np.maximum(soft_f, core_f)

    # Clip softly at ROI borders so there is never a hard rectangular cut
    border_fade = np.ones((y1 - y0, x1 - x0), dtype=np.float32)
    margin = max(4, int(feather_sigma * 3))
    for i in range(min(margin, border_fade.shape[0] // 2)):
        t = (i + 1) / float(margin + 1)
        border_fade[i, :] *= t
        border_fade[-1 - i, :] *= t
    for j in range(min(margin, border_fade.shape[1] // 2)):
        t = (j + 1) / float(margin + 1)
        border_fade[:, j] *= t
        border_fade[:, -1 - j] *= t
    mask_f *= border_fade

    patch = np.zeros((h, w, 4), dtype=np.uint8)
    patch[y0:y1, x0:x1, :3] = expr_rgba[y0:y1, x0:x1, :3]
    src_a = expr_rgba[y0:y1, x0:x1, 3].astype(np.float32) / 255.0
    patch[y0:y1, x0:x1, 3] = np.clip(np.round(mask_f * src_a * 255.0), 0, 255).astype(np.uint8)
    return patch


def _extract_iris_and_sclera_patch(
    neutral_rgba: np.ndarray,
    eye_roi: Tuple[int, int, int, int],
) -> Tuple[np.ndarray, np.ndarray, Tuple[int, int]]:
    """Extract crisp centered iris pixels + full-aperture Telea-inpainted sclera backing."""
    h, w = neutral_rgba.shape[:2]
    x0, y0, x1, y1 = eye_roi
    sub = neutral_rgba[y0:y1, x0:x1]
    r, g, b, a = sub[..., 0].astype(int), sub[..., 1].astype(int), sub[..., 2].astype(int), sub[..., 3]
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    sh, sw = sub.shape[:2]

    # 1. Isolate crisp iris strictly below the upper eyelash arch (prevents lash merge!)
    iris_band = np.zeros((sh, sw), dtype=bool)
    iris_band[int(sh * 0.45) : int(sh * 0.86), int(sw * 0.16) : int(sw * 0.84)] = True

    # Cool blue/cyan iris body + dark pupil inside iris_band
    is_cool_iris = (a > 200) & iris_band & (luma < 190) & ((b - r) >= -8)
    num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(is_cool_iris.astype(np.uint8), connectivity=8)

    iris_mask = np.zeros((sh, sw), dtype=np.uint8)
    lcx, lcy = sw // 2, int(round(sh * 0.65))
    cx, cy = x0 + lcx, y0 + lcy
    if num_labels > 1:
        best_lbl = 1
        best_score = -1.0
        for lbl in range(1, num_labels):
            area = float(stats[lbl, cv2.CC_STAT_AREA])
            dx = centroids[lbl][0] - sw * 0.5
            dy = centroids[lbl][1] - sh * 0.65
            dist = float(np.hypot(dx, dy)) + 1.0
            score = area / (dist ** 0.7)
            if score > best_score:
                best_score = score
                best_lbl = lbl
        iris_mask[labels == best_lbl] = 255
        # Close bright specular catchlight holes inside the iris cleanly
        close_r = max(9, int(round(min(sw, sh) * 0.12)) | 1)
        iris_mask = cv2.morphologyEx(
            iris_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (close_r, close_r))
        )
        # Keep only a tight oval around the iris centroid to eliminate any stray lash tail
        iy, ix = np.where(iris_mask > 0)
        if len(ix):
            lcx = int(round(ix.mean()))
            lcy = int(round(iy.mean()))
            cx, cy = x0 + lcx, y0 + lcy
            max_rx = max(6, int(round(sw * 0.23)))
            max_ry = max(6, int(round(sh * 0.22)))
            oval_guard = np.zeros((sh, sw), dtype=np.uint8)
            cv2.ellipse(oval_guard, (lcx, lcy), (max_rx, max_ry), 0, 0, 360, 255, -1)
            iris_mask = cv2.bitwise_and(iris_mask, oval_guard)
            # Trim any bright sclera sliver attached to the outer rim while preserving interior catchlights
            is_bright_sclera = (luma > 225) & (np.abs(r - b) < 24)
            iris_eroded = cv2.erode(iris_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
            iris_rim = (iris_mask > 0) & (iris_eroded == 0)
            iris_mask = np.where(iris_rim & is_bright_sclera, 0, iris_mask).astype(np.uint8)

    # Build crisp, centered iris RGBA layer with clean catchlights & zero lash/skin bleed
    iris_layer = np.zeros((h, w, 4), dtype=np.uint8)
    iris_soft = _feather_mask(iris_mask, sigma=1.1)
    iris_layer[y0:y1, x0:x1, :3] = sub[..., :3]
    iris_layer[y0:y1, x0:x1, 3] = np.clip(np.round(iris_soft * 255.0), 0, 255).astype(np.uint8)

    # 2. Expanded full sclera aperture inside the real eyelids so IrisL/R can glance far
    #    horizontally and vertically without clipping prematurely
    sclera_band = np.zeros((sh, sw), dtype=bool)
    sclera_band[int(sh * 0.36) : int(sh * 0.89), int(sw * 0.04) : int(sw * 0.96)] = True

    almond_mask = np.zeros((sh, sw), dtype=np.uint8)
    cv2.ellipse(
        almond_mask,
        (lcx, lcy),
        (int(round(sw * 0.46)), int(round(sh * 0.24))),
        0,
        0,
        360,
        255,
        -1,
    )
    # Exclude dark upper eyelash pixels outside the iris so lashes stay crisp on HeadUnified
    is_dark_lash = (luma < 75) & (iris_mask == 0)
    sclera_mask = (
        (a > 200)
        & sclera_band
        & (almond_mask > 0)
        & (~is_dark_lash)
        & (luma >= 155)
        & (np.abs(r - b) < 34)
    ).astype(np.uint8) * 255

    eye_aperture = cv2.bitwise_or(sclera_mask, iris_mask)
    eye_aperture = cv2.morphologyEx(
        eye_aperture, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))
    )
    # Remove any dark upper-lash pixels that got bridged by MORPH_CLOSE
    eye_aperture = np.where(is_dark_lash, 0, eye_aperture).astype(np.uint8)

    # Clean Telea inpaint of the iris hole + any dark iris-rim halo strictly using pure real sclera
    bgr = cv2.cvtColor(sub[..., :3], cv2.COLOR_RGB2BGR)
    iris_dil = cv2.dilate(iris_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
    dark_rim = ((eye_aperture > 0) & (luma < 195)).astype(np.uint8) * 255
    inpaint_hole = cv2.bitwise_and(cv2.bitwise_or(iris_dil, dark_rim), eye_aperture)
    pure_sclera = (eye_aperture > 0) & (inpaint_hole == 0) & (luma >= 200)
    if np.any(pure_sclera):
        sclera_med_bgr = np.median(bgr[pure_sclera], axis=0).astype(np.uint8)
        clean_bgr = bgr.copy()
        clean_bgr[(eye_aperture == 0) | (luma < 195)] = sclera_med_bgr
    else:
        clean_bgr = bgr
    repaired_bgr = cv2.inpaint(clean_bgr, inpaint_hole, inpaintRadius=11, flags=cv2.INPAINT_TELEA)
    repaired_rgb = cv2.cvtColor(repaired_bgr, cv2.COLOR_BGR2RGB)

    gaze_patch = np.zeros((h, w, 4), dtype=np.uint8)
    ap_soft = _feather_mask(eye_aperture, sigma=1.3)
    gaze_patch[y0:y1, x0:x1, :3] = repaired_rgb
    gaze_patch[y0:y1, x0:x1, 3] = np.clip(np.round(ap_soft * 255.0), 0, 255).astype(np.uint8)

    return iris_layer, gaze_patch, (cx, cy)


def _extract_skin_blink_patch_minimal(
    neutral_rgba: np.ndarray,
    eye_roi: Tuple[int, int, int, int],
) -> np.ndarray:
    """Minimal-cut fallback blink patch: Telea-inpaints eye from real surrounding skin + real lowered upper lash."""
    h, w = neutral_rgba.shape[:2]
    x0, y0, x1, y1 = eye_roi
    sub = neutral_rgba[y0:y1, x0:x1]
    sh, sw = sub.shape[:2]
    r, g, b, a = sub[..., 0].astype(int), sub[..., 1].astype(int), sub[..., 2].astype(int), sub[..., 3]
    luma = 0.299 * r + 0.587 * g + 0.114 * b

    # Identify non-skin eye region (dark lashes + iris + bright sclera)
    is_skin = (a > 200) & (r > 215) & (g > 185) & (b > 150) & ((r - b) > 12)
    eye_hole = ((a > 200) & (~is_skin)).astype(np.uint8) * 255
    eye_hole = cv2.dilate(eye_hole, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))

    bgr = cv2.cvtColor(sub[..., :3], cv2.COLOR_RGB2BGR)
    skin_fill = cv2.cvtColor(cv2.inpaint(bgr, eye_hole, inpaintRadius=11, flags=cv2.INPAINT_TELEA), cv2.COLOR_BGR2RGB)

    # Extract the real upper eyelash pixels from the upper 35% of the eye and shift them down cleanly
    upper_lash = np.zeros((sh, sw), dtype=np.uint8)
    upper_lash[: int(sh * 0.42), :] = ((a[: int(sh * 0.42), :] > 200) & (luma[: int(sh * 0.42), :] < 70)).astype(np.uint8) * 255
    shift_y = int(round(sh * 0.36))
    shifted_lash = np.zeros_like(upper_lash)
    shifted_rgb = np.zeros_like(skin_fill)
    if shift_y < sh:
        shifted_lash[shift_y:, :] = upper_lash[: sh - shift_y, :]
        shifted_rgb[shift_y:, :] = sub[: sh - shift_y, :, :3]

    lash_f = _feather_mask(shifted_lash, sigma=0.9)[..., None]
    composed = np.clip(
        np.round(skin_fill.astype(np.float32) * (1.0 - lash_f) + shifted_rgb.astype(np.float32) * lash_f),
        0,
        255,
    ).astype(np.uint8)

    # Feathered ellipse mask covering the eye socket
    ellipse_m = np.zeros((sh, sw), dtype=np.uint8)
    cv2.ellipse(ellipse_m, (sw // 2, sh // 2), (int(sw * 0.44), int(sh * 0.42)), 0, 0, 360, 255, -1)
    mask_f = _feather_mask(ellipse_m, sigma=2.5)

    patch = np.zeros((h, w, 4), dtype=np.uint8)
    patch[y0:y1, x0:x1, :3] = composed
    patch[y0:y1, x0:x1, 3] = np.clip(np.round(mask_f * 255.0), 0, 255).astype(np.uint8)
    return patch


def _extract_minimal_mouth_patch(
    neutral_rgba: np.ndarray,
    mouth_center: Tuple[int, int],
    scale: float,
) -> np.ndarray:
    """Minimal-cut fallback open mouth patch sampled strictly from real artwork lip/skin tones."""
    h, w = neutral_rgba.shape[:2]
    cx, cy = mouth_center
    rx = max(14, int(round(13 * scale)))
    ry = max(12, int(round(11 * scale)))
    x0, y0 = max(0, cx - rx * 2), max(0, cy - ry * 2)
    x1, y1 = min(w, cx + rx * 2), min(h, cy + ry * 2)

    sub = neutral_rgba[y0:y1, x0:x1].copy()
    sh, sw = sub.shape[:2]
    lcx, lcy = cx - x0, cy - y0

    # Sample local skin around the mouth
    skin_patch = sub[..., :3].copy()
    # Soft warm coral-rose interior derived from local skin hue
    skin_med = np.median(skin_patch.reshape(-1, 3), axis=0)
    lip_dark = np.clip(skin_med * np.array([0.62, 0.36, 0.38]), 0, 255).astype(np.uint8)
    lip_inner = np.clip(skin_med * np.array([0.86, 0.56, 0.58]), 0, 255).astype(np.uint8)

    cavity = np.zeros((sh, sw), dtype=np.uint8)
    cv2.ellipse(cavity, (lcx, lcy + int(ry * 0.15)), (rx, ry), 0, 0, 360, 255, -1)
    inner_m = np.zeros((sh, sw), dtype=np.uint8)
    cv2.ellipse(inner_m, (lcx, lcy + int(ry * 0.42)), (int(rx * 0.78), int(ry * 0.65)), 0, 0, 360, 255, -1)

    cav_f = _feather_mask(cavity, sigma=1.6)[..., None]
    inn_f = _feather_mask(inner_m, sigma=2.0)[..., None]
    mouth_rgb = lip_dark.astype(np.float32) * (1.0 - inn_f) + lip_inner.astype(np.float32) * inn_f
    composed = np.clip(
        np.round(skin_patch.astype(np.float32) * (1.0 - cav_f) + mouth_rgb * cav_f),
        0,
        255,
    ).astype(np.uint8)

    outer_m = np.zeros((sh, sw), dtype=np.uint8)
    cv2.ellipse(outer_m, (lcx, lcy + int(ry * 0.1)), (int(rx * 1.45), int(ry * 1.45)), 0, 0, 360, 255, -1)
    mask_f = _feather_mask(outer_m, sigma=2.4)

    patch = np.zeros((h, w, 4), dtype=np.uint8)
    patch[y0:y1, x0:x1, :3] = composed
    patch[y0:y1, x0:x1, 3] = np.clip(np.round(mask_f * 255.0), 0, 255).astype(np.uint8)
    return patch


def _build_bindings_payload(
    ingestion_mode: str,
    source_image: str,
    upscale_method: str,
    canvas_w: int,
    canvas_h: int,
    face_roi: Dict[str, int],
    landmarks: Dict[str, Dict[str, int]],
    parts: List[Dict[str, Any]],
) -> Dict[str, Any]:
    head_c = landmarks["head_center"]
    neck_p = landmarks["neck_pivot"]
    body_p = landmarks["body_pivot"]

    head_w = max(int(canvas_w * 0.56), int(face_roi["width"] * 1.65))
    head_h = max(int(canvas_h * 0.34), int(face_roi["height"] * 1.55))
    head_x = max(0, head_c["x"] - head_w // 2)
    head_y = max(0, min(face_roi["y"] - int(face_roi["height"] * 0.35), head_c["y"] - head_h // 2))

    return {
        "schema_version": "2.0.0",
        "ingestion_mode": ingestion_mode,
        "source_image": source_image,
        "upscale_method": upscale_method,
        "canvas_size": {"width": canvas_w, "height": canvas_h},
        "face_roi": face_roi,
        "landmarks": landmarks,
        "deformer_tree": {
            "body_rotation": {
                "pivot": body_p,
                "max_angle_deg": 6.0,
            },
            "body_warp": {
                "bounds": {"x": 0, "y": 0, "width": canvas_w, "height": canvas_h},
                "cols": 4,
                "rows": 4,
            },
            "neck_rotation": {
                "pivot": neck_p,
                "head_z_ratio": 0.30,
            },
            "head_xy_warp": {
                "bounds": {"x": head_x, "y": head_y, "width": min(canvas_w - head_x, head_w), "height": min(canvas_h - head_y, head_h)},
                "cols": 8,
                "rows": 8,
                "yaw_max_deg": 26.0,
                "pitch_max_deg": 20.0,
                "roll_max_deg": 18.0,
                "yaw_shift_px": round(canvas_w * 0.062, 2),
                "pitch_shift_px": round(canvas_h * 0.030, 2),
            },
        },
        "physics": [
            {
                "id": "HairSideL",
                "param": "ParamHairSideL",
                "segments": 3,
                "stiffness": 22.0,
                "damping": 4.2,
                "gravity": 1.0,
                "input_scale_x": 1.15,
                "input_scale_z": 0.85,
            },
            {
                "id": "HairSideR",
                "param": "ParamHairSideR",
                "segments": 3,
                "stiffness": 22.0,
                "damping": 4.2,
                "gravity": 1.0,
                "input_scale_x": 1.15,
                "input_scale_z": 0.85,
            },
            {
                "id": "HairFront",
                "param": "ParamHairFront",
                "segments": 2,
                "stiffness": 34.0,
                "damping": 5.5,
                "gravity": 0.6,
                "input_scale_x": 0.55,
                "input_scale_z": 0.45,
            },
            {
                "id": "HairBack",
                "param": "ParamHairBack",
                "segments": 3,
                "stiffness": 16.0,
                "damping": 3.4,
                "gravity": 1.2,
                "input_scale_x": -0.85,
                "input_scale_z": 0.65,
            },
        ],
        "parts": sorted(parts, key=lambda p: p["z_index"]),
    }


def _make_part_entry(
    part_id: str,
    group: str,
    deformer_parent: str,
    role: str,
    z_index: int,
    bbox: Dict[str, int],
    pivot: Tuple[int, int],
    mesh_grid: Tuple[int, int],
    depth_z: float,
    default_opacity: float = 1.0,
    mask_by: Optional[str] = None,
    physics_param: Optional[str] = None,
    contact_shadow_alpha: float = 0.0,
) -> Dict[str, Any]:
    return {
        "id": part_id,
        "name": part_id,
        "group": group,
        "deformer_parent": deformer_parent,
        "role": role,
        "z_index": z_index,
        "file": f"layers/{part_id}.png",
        "bbox": bbox,
        "pivot": {"x": int(pivot[0]), "y": int(pivot[1])},
        "mesh_grid": {"cols": int(mesh_grid[0]), "rows": int(mesh_grid[1])},
        "depth_z": float(depth_z),
        "default_opacity": float(default_opacity),
        "mask_by": mask_by,
        "physics_param": physics_param,
        "contact_shadow_alpha": float(contact_shadow_alpha),
    }


def _slice_cohesive_character(
    neutral_rgba: np.ndarray,
    scale: float,
    raw_geom: Dict[str, Any],
    out_dir: Path,
    expr_images: Optional[Dict[str, np.ndarray]] = None,
) -> Tuple[List[Dict[str, Any]], Dict[str, int], Dict[str, Dict[str, int]]]:
    """Slice a cohesive 10–14 part Live2D character with 100% untouched HeadUnified pixels."""
    h, w = neutral_rgba.shape[:2]

    def sx(val: float) -> int:
        return int(round(val * scale))

    def spts(pts: List[Tuple[float, float]]) -> List[Tuple[float, float]]:
        return [(x * scale, y * scale) for x, y in pts]

    # Precompute RGB/luma/skin/dark-hair masks on untouched upscaled source
    rgb = neutral_rgba[..., :3].astype(np.float32)
    luma = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    is_dark_hair = (neutral_rgba[..., 3] > 20) & (luma < 145) & ((rgb[..., 2] - rgb[..., 0]) >= -12)
    is_skin = (
        (neutral_rgba[..., 3] > 128)
        & (rgb[..., 0] > 180)
        & (rgb[..., 1] > 140)
        & (rgb[..., 2] > 110)
        & ((rgb[..., 0] - rgb[..., 2]) > 6)
    )

    # 1. HeadUnified mask:
    #    - Upper crown & bangs (y < jaw_refine_y): 100% untouched original pixels (ZERO crown cuts).
    #    - Lower face (y >= jaw_refine_y): refined strictly to real skin + artist jawline ink stroke
    #      so ZERO dark background-hair pixels cling to the outside of the cheeks/chin on Yaw!
    head_poly = _smooth_polygon_mask(h, w, spts(raw_geom["head_poly"]))
    jaw_refine_y = sx(raw_geom["jaw_refine_y"])

    face_skin_u8 = np.where((head_poly > 0) & is_skin, 255, 0).astype(np.uint8)
    close_k_sz = max(3, int(round(3.5 * scale)) * 2 + 1)
    face_skin_closed = cv2.morphologyEx(
        face_skin_u8,
        cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (close_k_sz, close_k_sz)),
    )
    n_lbl, lbls, stats, _ = cv2.connectedComponentsWithStats(face_skin_closed, connectivity=8)
    main_skin = np.zeros((h, w), dtype=np.uint8)
    if n_lbl > 1:
        best_l = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        main_skin[lbls == best_l] = 255
        # Fill any interior holes (mouth/nostril) cleanly
        contours, _ = cv2.findContours(main_skin, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(main_skin, contours, -1, 255, thickness=cv2.FILLED)

    # Dilate main_skin just enough to preserve the crisp 1-2px warm brown artist jawline outline
    jaw_dil_sz = max(3, int(round(1.6 * scale)) * 2 + 1)
    jaw_support = cv2.dilate(main_skin, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (jaw_dil_sz, jaw_dil_sz)))
    is_dark_bg_hair = (luma < 115) & ((rgb[..., 2] - rgb[..., 0]) >= -10)
    jaw_clean = np.where((head_poly > 0) & (jaw_support > 0) & (~is_dark_bg_hair), 255, 0).astype(np.uint8)
    jaw_clean = cv2.morphologyEx(jaw_clean, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))

    head_mask = head_poly.copy()
    head_mask[jaw_refine_y:, :] = jaw_clean[jaw_refine_y:, :]

    # Clean 1.4px antialiased edge feathering strictly along lower jawline; upper crown stays 100% solid
    head_alpha_f = _feather_mask(head_mask, sigma=1.4)
    head_alpha_f[:jaw_refine_y, :] = (head_poly[:jaw_refine_y, :] > 0).astype(np.float32)

    # 2. SideHairL & SideHairR masks (smooth Catmull-Rom sidelock strips)
    side_l_poly = _smooth_polygon_mask(h, w, spts(raw_geom["sidelock_l_poly"]))
    side_r_poly = _smooth_polygon_mask(h, w, spts(raw_geom["sidelock_r_poly"]))

    # Restrict sidelocks to dark hair pixels so we never accidentally grab blazer/shirt/skin
    if raw_geom.get("strict_hair_only", False):
        side_l_mask = np.where((side_l_poly > 0) & is_dark_hair, 255, 0).astype(np.uint8)
        side_r_mask = np.where((side_r_poly > 0) & is_dark_hair, 255, 0).astype(np.uint8)
    else:
        side_l_mask = np.where((side_l_poly > 0) & (neutral_rgba[..., 3] > 20), 255, 0).astype(np.uint8)
        side_r_mask = np.where((side_r_poly > 0) & (neutral_rgba[..., 3] > 20), 255, 0).astype(np.uint8)

    # Smooth sidelock vertical fade-in at top temple root + 1.4px antialiased edges
    def _top_root_fade(mask_u8: np.ndarray, root_y: int, fade_h: int) -> np.ndarray:
        f = _feather_mask(mask_u8, sigma=1.4)
        ys = np.arange(h, dtype=np.float32)[:, None]
        ramp = np.clip((ys - root_y) / max(1.0, float(fade_h)), 0.0, 1.0)
        return f * ramp

    side_l_f = _top_root_fade(side_l_mask, sx(raw_geom["sidelock_root_y"]), sx(14))
    side_r_f = _top_root_fade(side_r_mask, sx(raw_geom["sidelock_root_y"]), sx(14))

    side_l_rgba = neutral_rgba.copy()
    side_l_rgba[..., 3] = np.clip(np.round(neutral_rgba[..., 3].astype(np.float32) * side_l_f), 0, 255).astype(np.uint8)
    side_r_rgba = neutral_rgba.copy()
    side_r_rgba[..., 3] = np.clip(np.round(neutral_rgba[..., 3].astype(np.float32) * side_r_f), 0, 255).astype(np.uint8)

    # 3. BodyTorso mask (shoulders, blazer/shirt, arms, crisp collar intact ry >= 202)
    body_poly = _smooth_polygon_mask(h, w, spts(raw_geom["body_poly"]))
    body_rgba = neutral_rgba.copy()
    body_f = _feather_mask(body_poly, sigma=1.4)
    body_rgba[..., 3] = np.clip(np.round(neutral_rgba[..., 3].astype(np.float32) * body_f), 0, 255).astype(np.uint8)

    # Inpaint torso cleanly behind both sidelocks so swaying sidelocks reveal clean blazer/shirt
    both_sidelocks_u8 = np.maximum(side_l_mask, side_r_mask)
    body_rgba = _inpaint_behind_strip(body_rgba, both_sidelocks_u8, body_poly > 0)

    # 3b. Dedicated Live2D 3D Cylinder Neck layer (z=28, NeckRotation) + dynamic ChinShadow (z=32)
    neck_x0, neck_x1 = sx(raw_geom["neck_x0"]), sx(raw_geom["neck_x1"])
    neck_base_y = sx(raw_geom["neck_base_y"])
    neck_top_y = max(0, sx(raw_geom["neck_top_y"]))
    chin_y = sx(raw_geom["chin_y"])
    neck_cx = 0.5 * (neck_x0 + neck_x1)
    neck_half_w = max(1.0, 0.5 * (neck_x1 - neck_x0))

    # Sample clean real neck horizontal RGB profile from exposed neck rows just above the collar
    sample_y0 = np.clip(neck_base_y - max(3, sx(4)), 0, h - 1)
    sample_y1 = np.clip(neck_base_y, sample_y0 + 1, h)
    neck_span_w = max(4, neck_x1 - neck_x0 + 1)
    neck_strip = neutral_rgba[sample_y0:sample_y1, neck_x0 : neck_x1 + 1]
    strip_skin = (
        (neck_strip[..., 3] > 200)
        & (neck_strip[..., 0] > 185)
        & (neck_strip[..., 1] > 150)
        & (neck_strip[..., 2] > 120)
        & ((neck_strip[..., 0].astype(np.int16) - neck_strip[..., 2].astype(np.int16)) > 10)
    )
    fallback_neck_rgb = (
        np.median(neck_strip[strip_skin, :3], axis=0).astype(np.float32)
        if np.any(strip_skin)
        else np.array([250.0, 220.0, 188.0], dtype=np.float32)
    )
    neck_profile = np.tile(fallback_neck_rgb, (neck_span_w, 1))
    for i in range(neck_span_w):
        col_valid = strip_skin[:, i]
        if np.any(col_valid):
            neck_profile[i] = np.median(neck_strip[col_valid, i, :3], axis=0).astype(np.float32)
    # Gentle horizontal smoothing to eliminate any single-column streaks or collar notches
    smooth_k = max(3, int(round(2.5 * scale)) | 1)
    neck_profile = cv2.GaussianBlur(neck_profile[None, :, :], (smooth_k, 1), smooth_k * 0.3)[0]

    # Build clean tapered rounded neck cylinder from collar (neck_base_y) upward behind chin (neck_top_y)
    neck_rgba = np.zeros((h, w, 4), dtype=np.uint8)
    edge_fade_px = max(4.0, 2.2 * scale)
    top_dome_h = max(4.0, 6.5 * scale)
    ext_y_end = min(h, neck_base_y + max(2, sx(2)))
    ext_span = max(1.0, float(neck_base_y - neck_top_y))
    collar_blend_y0 = max(neck_top_y, min(neck_base_y - sx(2), chin_y + sx(4)))
    for y in range(neck_top_y, ext_y_end):
        t_up = float(np.clip((neck_base_y - y) / ext_span, 0.0, 1.0))
        cur_half_w = neck_half_w * (1.0 - 0.14 * (t_up ** 1.2))
        y_from_top = float(y - neck_top_y)
        top_a = 1.0
        if y_from_top < top_dome_h:
            u = y_from_top / top_dome_h
            cur_half_w *= float(np.sqrt(max(0.0, 1.0 - (1.0 - u) ** 2)))
            top_a = float(np.clip(u * 1.4, 0.0, 1.0))
        if cur_half_w < 1.0:
            continue
        x_start = max(0, int(np.floor(neck_cx - cur_half_w)))
        x_end = min(w, int(np.ceil(neck_cx + cur_half_w)) + 1)
        # Authentic warm vertical neck shading darkening subtly behind the chin
        shade = 1.0 - 0.06 * float(np.sin(t_up * np.pi * 0.85))
        # Soft bottom taper near the collar V-opening so crisp white shirt collar on BodyTorso stays 100% visible
        bot_a = 1.0
        if y >= collar_blend_y0:
            bot_a = float(np.clip((ext_y_end - y) / max(1.0, float(ext_y_end - collar_blend_y0)), 0.0, 1.0))
        for x in range(x_start, x_end):
            norm_x = ((x - (neck_cx - cur_half_w)) / max(1.0, 2.0 * cur_half_w)) * (neck_span_w - 1)
            idx0 = int(np.clip(np.floor(norm_x), 0, neck_span_w - 1))
            idx1 = min(neck_span_w - 1, idx0 + 1)
            frac = norm_x - idx0
            col_rgb = (neck_profile[idx0] * (1.0 - frac) + neck_profile[idx1] * frac) * shade
            dist_from_edge = cur_half_w - abs(x - neck_cx)
            edge_a = float(np.clip(dist_from_edge / edge_fade_px, 0.0, 1.0))
            alpha_f = edge_a * top_a * bot_a
            if alpha_f > 0.005:
                neck_rgba[y, x, :3] = np.clip(np.round(col_rgb), 0, 255).astype(np.uint8)
                neck_rgba[y, x, 3] = int(round(alpha_f * 255.0))

    # Overlay real untouched artist neck skin pixels strictly BELOW the chin-tip outline (ry >= chin_y + 3)
    # so neutral matches 100% while Yaw/Pitch reveal completely smooth neck skin with zero baked chin-tip line
    exposed_neck_zone = (
        is_skin
        & (np.arange(h)[:, None] >= chin_y + sx(3))
        & (np.arange(h)[:, None] <= ext_y_end)
        & (np.arange(w)[None, :] >= neck_x0)
        & (np.arange(w)[None, :] <= neck_x1)
    )
    exposed_f = _feather_mask(exposed_neck_zone.astype(np.uint8) * 255, sigma=2.5)
    neck_a_f = neck_rgba[..., 3].astype(np.float32) / 255.0
    blend_exp = np.clip(exposed_f, 0.0, 1.0)[..., None]
    neck_rgba[..., :3] = np.clip(
        np.round(
            neck_rgba[..., :3].astype(np.float32) * (1.0 - blend_exp)
            + neutral_rgba[..., :3].astype(np.float32) * blend_exp
        ),
        0,
        255,
    ).astype(np.uint8)
    neck_rgba[..., 3] = np.clip(np.round(np.maximum(neck_a_f, exposed_f) * 255.0), 0, 255).astype(np.uint8)

    # Mask out any collar/cloth pixels on Neck below chin_y so BodyTorso's crisp white collar is NEVER occluded
    non_skin_collar = (~is_skin) & (body_poly > 0) & (np.arange(h)[:, None] >= chin_y)
    collar_cut = 1.0 - _feather_mask(non_skin_collar.astype(np.uint8) * 255, sigma=1.2)
    neck_rgba[..., 3] = np.clip(
        np.round(neck_rgba[..., 3].astype(np.float32) * collar_cut), 0, 255
    ).astype(np.uint8)

    # Dynamic ChinShadow (z=32, default_opacity=0.0): soft warm artist-palette crescent cast shadow
    # sampled strictly from Kazusa's real under-chin shadow pixel hue in neutral.png
    sy0 = max(0, chin_y - sx(2))
    sy1 = min(h, chin_y + sx(5))
    sx0 = max(0, neck_x0 + sx(4))
    sx1 = min(w, neck_x1 - sx(4))
    shadow_roi = neutral_rgba[sy0:sy1, sx0:sx1]
    shadow_skin = (
        (shadow_roi[..., 3] > 200)
        & (shadow_roi[..., 0] > 160)
        & (shadow_roi[..., 1] > 120)
        & (shadow_roi[..., 2] > 95)
        & ((shadow_roi[..., 0].astype(np.int16) - shadow_roi[..., 2].astype(np.int16)) > 10)
    )
    if np.any(shadow_skin):
        cand_rgb = shadow_roi[shadow_skin, :3].astype(np.float32)
        cand_luma = 0.299 * cand_rgb[:, 0] + 0.587 * cand_rgb[:, 1] + 0.114 * cand_rgb[:, 2]
        thresh = float(np.percentile(cand_luma, 20))
        dark_skin = cand_rgb[cand_luma <= thresh]
        base_shadow_rgb = np.median(dark_skin, axis=0) if len(dark_skin) > 0 else np.median(cand_rgb, axis=0)
    else:
        base_shadow_rgb = fallback_neck_rgb * np.array([0.84, 0.76, 0.72], dtype=np.float32)
    # Deepen slightly within the warm under-chin hue so dynamic fade (0 -> 0.42) reads clearly as 3D depth
    chin_shadow_rgb = np.clip(base_shadow_rgb * np.array([0.86, 0.80, 0.78], dtype=np.float32), 0, 255).astype(np.uint8)

    crescent_u8 = np.zeros((h, w), dtype=np.uint8)
    shadow_cy = int(round(chin_y + sx(2)))
    shadow_rx = max(6, int(round(neck_half_w * 0.94)))
    shadow_ry = max(6, int(round(ext_span * 0.30)))
    cv2.ellipse(crescent_u8, (int(round(neck_cx)), shadow_cy), (shadow_rx, shadow_ry), 0, 0, 360, 255, -1)
    # Gently carve the upper inner curve so it reads as an organic soft crescent under the chin
    carve_u8 = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(
        carve_u8,
        (int(round(neck_cx)), int(round(chin_y - sx(4)))),
        (int(round(shadow_rx * 0.88)), int(round(shadow_ry * 0.72))),
        0,
        0,
        360,
        255,
        -1,
    )
    crescent_f = _feather_mask(crescent_u8, sigma=max(3.5, 2.2 * scale))
    carve_f = _feather_mask(carve_u8, sigma=max(2.5, 1.6 * scale))
    neck_mask_f = neck_rgba[..., 3].astype(np.float32) / 255.0
    shadow_alpha_f = np.clip(crescent_f * (1.0 - 0.35 * carve_f) * neck_mask_f, 0.0, 1.0)

    chin_shadow_rgba = np.zeros((h, w, 4), dtype=np.uint8)
    chin_shadow_rgba[..., 0] = chin_shadow_rgb[0]
    chin_shadow_rgba[..., 1] = chin_shadow_rgb[1]
    chin_shadow_rgba[..., 2] = chin_shadow_rgb[2]
    chin_shadow_rgba[..., 3] = np.clip(np.round(shadow_alpha_f * 255.0), 0, 255).astype(np.uint8)

    # 4. BackHair: 100% real upscaled back-hair pixels on top of an organic, crown-tapered dark-navy
    #    interior under-fill with ZERO rectangular corners sticking outside bangs/crown/shoulders!
    real_opaque = (neutral_rgba[..., 3] > 200).astype(np.uint8) * 255
    crown_split_y = sx(raw_geom["back_hair_fill_y0"])
    hair_span_y1 = sx(raw_geom["back_hair_fill_y1"])

    # Upper zone (crown_split_y..jaw_refine_y): deeply eroded (>= 28px) AND shaped as a smooth
    # elliptical dome inside the head silhouette so it NEVER pokes out behind bangs on Yaw ±26°!
    erode_r_top = max(28, int(round(12.0 * scale)))
    erode_top_k = erode_r_top * 2 + 1
    eroded_top = cv2.erode(real_opaque, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_top_k, erode_top_k)))

    head_cx = sx(raw_geom["head_center"][0])
    dome_rx = max(10, sx(raw_geom.get("back_hair_dome_rx", 68)))
    dome_ry = max(10, jaw_refine_y - crown_split_y)
    dome_mask = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(dome_mask, (head_cx, jaw_refine_y), (dome_rx, dome_ry), 0, 180, 360, 255, -1)
    upper_fill = cv2.bitwise_and(eroded_top, dome_mask)

    # Lower zone (jaw_refine_y..hair_span_y1): eroded safely inside shoulders/torso to seal neck/body gaps
    erode_r_body = max(18, int(round(7.5 * scale)))
    erode_body_k = erode_r_body * 2 + 1
    eroded_body = cv2.erode(real_opaque, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_body_k, erode_body_k)))
    ys_col = np.arange(h)[:, None]
    lower_fill = np.where((eroded_body > 0) & (ys_col >= jaw_refine_y) & (ys_col <= hair_span_y1), 255, 0).astype(np.uint8)

    underfill_u8 = cv2.bitwise_or(upper_fill, lower_fill)
    # Smooth any tiny transition notch between upper dome & lower body fill
    underfill_u8 = cv2.morphologyEx(underfill_u8, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
    underfill_f = _feather_mask(underfill_u8, sigma=3.0)
    # Soft vertical bottom taper over last 14 raw px so there is no hard horizontal cliff
    bottom_fade_h = max(6.0, 14.0 * scale)
    bottom_taper = np.clip((hair_span_y1 - ys_col.astype(np.float32)) / bottom_fade_h, 0.0, 1.0)
    underfill_f = underfill_f * bottom_taper

    # Sample authentic deep dark-navy shadow tone (#0C1124) from real back hair behind neck
    real_hair_pixels = neutral_rgba[(neutral_rgba[..., 3] > 220) & (luma < 32), :3]
    dark_navy = np.median(real_hair_pixels, axis=0).astype(np.uint8) if len(real_hair_pixels) > 50 else np.array([12, 17, 36], dtype=np.uint8)

    # Real back hair: 100% untouched original hair pixels strictly outside body_poly and refined head_mask.
    # Exclude skin pixels and the central neck/collar interior so zero collar-outline notches remain in BackHair!
    xs_row = np.arange(w)[None, :]
    collar_top_y = sx(raw_geom.get("collar_top_y", raw_geom["neck_base_y"] - 10))
    collar_margin = sx(8)
    in_collar_interior = (
        (ys_col >= collar_top_y)
        & (ys_col <= sx(raw_geom["neck_hair_y1"]))
        & (xs_row >= neck_x0 - collar_margin)
        & (xs_row <= neck_x1 + collar_margin)
    )
    real_back_hair = (
        (body_poly == 0)
        & (head_mask == 0)
        & (neutral_rgba[..., 3] > 0)
        & (~is_skin)
        & (~in_collar_interior)
        & ((ys_col >= sx(raw_geom["neck_hair_y1"])) | is_dark_hair)
    )
    # Antialiased 1.4px feather on the interior cut boundary against body/head while keeping outer hair silhouette untouched
    cut_keep_f = _feather_mask(
        ((body_poly == 0) & (head_mask == 0) & (~in_collar_interior)).astype(np.uint8) * 255,
        sigma=1.4,
    )

    bh_out = np.zeros((h, w, 4), dtype=np.uint8)
    # Paint soft-edged dark-navy under-fill first
    bh_out[..., 0] = dark_navy[0]
    bh_out[..., 1] = dark_navy[1]
    bh_out[..., 2] = dark_navy[2]
    bh_out[..., 3] = np.clip(np.round(underfill_f * 255.0), 0, 255).astype(np.uint8)

    # Alpha-composite real glossy upscaled back hair ON TOP
    rb_valid = (neutral_rgba[..., 3] > 0) & (~is_skin) & ((ys_col >= sx(raw_geom["neck_hair_y1"])) | is_dark_hair)
    rb_a = np.where(rb_valid, (neutral_rgba[..., 3].astype(np.float32) / 255.0) * cut_keep_f, 0.0)[..., None]
    uf_a = bh_out[..., 3:4].astype(np.float32) / 255.0
    bh_a = rb_a + uf_a * (1.0 - rb_a)
    safe_bh_a = np.where(bh_a > 1e-5, bh_a, 1.0)
    bh_out[..., :3] = np.clip(
        np.round((neutral_rgba[..., :3].astype(np.float32) * rb_a + bh_out[..., :3].astype(np.float32) * uf_a * (1.0 - rb_a)) / safe_bh_a),
        0,
        255,
    ).astype(np.uint8)
    bh_out[..., 3] = np.clip(np.round(bh_a[..., 0] * 255.0), 0, 255).astype(np.uint8)
    back_hair_rgba = bh_out

    # 5. HeadUnified: 100% UNTOUCHED real pixels inside refined head_mask
    head_rgba = neutral_rgba.copy()
    head_rgba[..., 3] = np.clip(np.round(neutral_rgba[..., 3].astype(np.float32) * head_alpha_f), 0, 255).astype(np.uint8)

    # 6. Tight IrisL/R & sclera backing patches (ONLY shown when gaze moves off-center)
    eye_l_roi = tuple(sx(v) for v in raw_geom["eye_l_roi"])
    eye_r_roi = tuple(sx(v) for v in raw_geom["eye_r_roi"])
    iris_l_rgba, gaze_l_rgba, iris_l_center = _extract_iris_and_sclera_patch(neutral_rgba, eye_l_roi)
    iris_r_rgba, gaze_r_rgba, iris_r_center = _extract_iris_and_sclera_patch(neutral_rgba, eye_r_roi)

    # 7. Blink, Mouth, and Expression Overlays (100% artist-drawn in Mode 2; clean minimal in Mode 3)
    mouth_center = (sx(raw_geom["mouth_center"][0]), sx(raw_geom["mouth_center"][1]))
    mouth_roi = tuple(sx(v) for v in raw_geom["mouth_roi"])
    eyes_full_roi = (
        min(eye_l_roi[0], eye_r_roi[0]) - sx(8),
        min(eye_l_roi[1], eye_r_roi[1]) - sx(12),
        max(eye_l_roi[2], eye_r_roi[2]) + sx(8),
        max(eye_l_roi[3], eye_r_roi[3]) + sx(10),
    )
    blush_roi = tuple(sx(v) for v in raw_geom["blush_roi"])

    parts: List[Dict[str, Any]] = []

    def add_part(
        pid: str,
        rgba_img: np.ndarray,
        group: str,
        parent: str,
        role: str,
        z: int,
        pivot: Tuple[int, int],
        grid: Tuple[int, int],
        depth_z: float,
        default_opacity: float = 1.0,
        mask_by: Optional[str] = None,
        physics_param: Optional[str] = None,
        contact_shadow_alpha: float = 0.0,
    ) -> None:
        if not np.any(rgba_img[..., 3] > 2):
            return
        bbox = _save_part_png(pid, rgba_img, out_dir)
        parts.append(
            _make_part_entry(
                pid, group, parent, role, z, bbox, pivot, grid, depth_z,
                default_opacity=default_opacity,
                mask_by=mask_by,
                physics_param=physics_param,
                contact_shadow_alpha=contact_shadow_alpha,
            )
        )

    head_center = (sx(raw_geom["head_center"][0]), sx(raw_geom["head_center"][1]))
    neck_pivot = (sx(raw_geom["neck_pivot"][0]), sx(raw_geom["neck_pivot"][1]))
    body_pivot = (sx(raw_geom["body_pivot"][0]), sx(raw_geom["body_pivot"][1]))

    add_part("BackHair", back_hair_rgba, "Hair", "BodyWarp", "back_hair", 10, head_center, (10, 14), -0.45, physics_param="ParamHairBack")
    add_part("BodyTorso", body_rgba, "Body", "BodyWarp", "body_torso", 20, body_pivot, (8, 12), 0.0)
    add_part("Neck", neck_rgba, "Body", "NeckRotation", "neck", 28, neck_pivot, (8, 10), 0.04)
    add_part("ChinShadow", chin_shadow_rgba, "Body", "NeckRotation", "chin_shadow", 32, neck_pivot, (6, 6), 0.06, default_opacity=0.0)
    add_part("HeadUnified", head_rgba, "Head", "HeadXYWarp", "head_unified", 40, head_center, (12, 12), 0.12)
    add_part(
        "SideHairL",
        side_l_rgba,
        "Hair",
        "HeadXYWarp",
        "side_hair_l",
        45,
        (sx(raw_geom["sidelock_l_pivot"][0]), sx(raw_geom["sidelock_l_pivot"][1])),
        (4, 12),
        0.24,
        physics_param="ParamHairSideL",
        contact_shadow_alpha=0.14,
    )
    add_part(
        "SideHairR",
        side_r_rgba,
        "Hair",
        "HeadXYWarp",
        "side_hair_r",
        46,
        (sx(raw_geom["sidelock_r_pivot"][0]), sx(raw_geom["sidelock_r_pivot"][1])),
        (4, 12),
        0.24,
        physics_param="ParamHairSideR",
        contact_shadow_alpha=0.14,
    )

    # Gaze patches + Irises (alpha=0 at neutral gaze!)
    add_part("EyeGazePatchL", gaze_l_rgba, "Eyes", "HeadXYWarp", "eye_gaze_patch_l", 50, iris_l_center, (4, 4), 0.30, default_opacity=0.0)
    add_part("EyeGazePatchR", gaze_r_rgba, "Eyes", "HeadXYWarp", "eye_gaze_patch_r", 51, iris_r_center, (4, 4), 0.30, default_opacity=0.0)
    add_part("IrisL", iris_l_rgba, "Eyes", "HeadXYWarp", "iris_l", 52, iris_l_center, (4, 4), 0.34, default_opacity=0.0, mask_by="EyeGazePatchL")
    add_part("IrisR", iris_r_rgba, "Eyes", "HeadXYWarp", "iris_r", 53, iris_r_center, (4, 4), 0.34, default_opacity=0.0, mask_by="EyeGazePatchR")

    if expr_images and "blink" in expr_images:
        blink_l_rgba = _extract_absdiff_patch(expr_images["blink"], neutral_rgba, eye_l_roi, diff_threshold=10, dilate_px=5, feather_sigma=2.4)
        blink_r_rgba = _extract_absdiff_patch(expr_images["blink"], neutral_rgba, eye_r_roi, diff_threshold=10, dilate_px=5, feather_sigma=2.4)
    else:
        blink_l_rgba = _extract_skin_blink_patch_minimal(neutral_rgba, eye_l_roi)
        blink_r_rgba = _extract_skin_blink_patch_minimal(neutral_rgba, eye_r_roi)

    add_part("BlinkOverlayL", blink_l_rgba, "Eyes", "HeadXYWarp", "blink_l", 60, iris_l_center, (6, 6), 0.36, default_opacity=0.0)
    add_part("BlinkOverlayR", blink_r_rgba, "Eyes", "HeadXYWarp", "blink_r", 61, iris_r_center, (6, 6), 0.36, default_opacity=0.0)

    if expr_images and "mouth_open" in expr_images:
        mouth_rgba = _extract_absdiff_patch(expr_images["mouth_open"], neutral_rgba, mouth_roi, diff_threshold=10, dilate_px=5, feather_sigma=2.2)
    else:
        mouth_rgba = _extract_minimal_mouth_patch(neutral_rgba, mouth_center, scale)
    add_part("MouthOverlay", mouth_rgba, "Mouth", "HeadXYWarp", "mouth_overlay", 65, mouth_center, (6, 6), 0.40, default_opacity=0.0)

    if expr_images:
        if "smile" in expr_images:
            smile_rgba = _extract_absdiff_patch(expr_images["smile"], neutral_rgba, mouth_roi, diff_threshold=8, dilate_px=5, feather_sigma=2.2)
            add_part("SmileOverlay", smile_rgba, "Mouth", "HeadXYWarp", "smile_overlay", 66, mouth_center, (6, 6), 0.40, default_opacity=0.0)
        if "blush" in expr_images:
            blush_rgba = _extract_absdiff_patch(expr_images["blush"], neutral_rgba, blush_roi, diff_threshold=6, dilate_px=8, feather_sigma=4.0)
            add_part("BlushOverlay", blush_rgba, "Head", "HeadXYWarp", "blush_overlay", 55, head_center, (6, 4), 0.25, default_opacity=0.0)
        if "sad" in expr_images:
            sad_rgba = _extract_absdiff_patch(expr_images["sad"], neutral_rgba, eyes_full_roi, diff_threshold=10, dilate_px=5, feather_sigma=2.4)
            add_part("SadOverlay", sad_rgba, "Eyes", "HeadXYWarp", "sad_overlay", 58, head_center, (8, 6), 0.35, default_opacity=0.0)
        if "surprised" in expr_images:
            surp_rgba = _extract_absdiff_patch(expr_images["surprised"], neutral_rgba, eyes_full_roi, diff_threshold=12, dilate_px=4, feather_sigma=2.2)
            add_part("SurprisedOverlay", surp_rgba, "Eyes", "HeadXYWarp", "surprised_overlay", 57, head_center, (8, 6), 0.35, default_opacity=0.0)

    face_roi = {
        "x": sx(raw_geom["face_roi"][0]),
        "y": sx(raw_geom["face_roi"][1]),
        "width": sx(raw_geom["face_roi"][2]),
        "height": sx(raw_geom["face_roi"][3]),
    }
    landmarks = {
        "head_center": {"x": head_center[0], "y": head_center[1]},
        "neck_pivot": {"x": neck_pivot[0], "y": neck_pivot[1]},
        "body_pivot": {"x": body_pivot[0], "y": body_pivot[1]},
        "eye_l": {"x": iris_l_center[0], "y": iris_l_center[1]},
        "eye_r": {"x": iris_r_center[0], "y": iris_r_center[1]},
        "nose": {"x": sx(raw_geom["nose"][0]), "y": sx(raw_geom["nose"][1])},
        "mouth": {"x": mouth_center[0], "y": mouth_center[1]},
        "chin": {"x": sx(raw_geom["chin"][0]), "y": sx(raw_geom["chin"][1])},
        "crown_split_y": {"x": head_center[0], "y": crown_split_y},
        "neck_top_y": {"x": neck_pivot[0], "y": neck_top_y},
        "jaw_y": {"x": head_center[0], "y": jaw_refine_y},
    }
    return parts, face_roi, landmarks


# Verified pixel geometry for official Touma Kazusa RGBA sprites (452x720)
KAZUSA_452x720_GEOM: Dict[str, Any] = {
    "strict_hair_only": True,
    "head_poly": [
        (100, 0), (358, 0), (362, 154), (342, 157), (308, 165), (294, 166),
        (282, 178), (258, 196), (244, 204), (233, 209), (222, 204), (208, 196),
        (184, 178), (171, 166), (156, 164), (142, 156), (100, 152),
    ],
    "body_poly": [
        (100, 232), (170, 214), (201, 208), (202, 202), (210, 202), (211, 209),
        (255, 209), (256, 204), (262, 204), (264, 209), (296, 214), (362, 240),
        (366, 360), (378, 520), (392, 660), (402, 720),
        (56, 720), (66, 650), (80, 520), (96, 360),
    ],
    "sidelock_l_poly": [
        (153, 120), (171, 120), (172, 235), (168, 310), (160, 395),
        (154, 462), (135, 462), (138, 385), (146, 305), (153, 230),
    ],
    "sidelock_r_poly": [
        (296, 120), (314, 120), (315, 235), (320, 315), (326, 395),
        (328, 468), (306, 468), (306, 390), (300, 310), (296, 230),
    ],
    "sidelock_root_y": 118,
    "sidelock_l_pivot": (162, 128),
    "sidelock_r_pivot": (305, 128),
    "jaw_refine_y": 156,
    "neck_x0": 209,
    "neck_x1": 257,
    "neck_base_y": 214,
    "neck_top_y": 168,
    "collar_top_y": 201,
    "chin_y": 207,
    "back_hair_fill_y0": 60,
    "back_hair_dome_rx": 66,
    "back_hair_fill_y1": 520,
    "neck_hair_y0": 140,
    "neck_hair_y1": 248,
    "eye_l_roi": (171, 108, 224, 156),
    "eye_r_roi": (244, 108, 297, 156),
    "mouth_roi": (214, 160, 254, 192),
    "blush_roi": (172, 148, 294, 184),
    "face_roi": (146, 18, 178, 190),
    "head_center": (233, 126),
    "neck_pivot": (233, 206),
    "body_pivot": (233, 470),
    "nose": (233, 152),
    "mouth_center": (233, 174),
    "chin": (233, 207),
}

# Verified pixel geometry for fallback sprite_shirt_front.png (250x398)
SHIRT_250x398_GEOM: Dict[str, Any] = {
    "strict_hair_only": True,
    "head_poly": [
        (58, 0), (196, 0), (198, 78), (180, 86), (170, 94), (160, 96),
        (151, 106), (138, 114), (127, 117), (116, 114), (103, 106),
        (94, 96), (84, 94), (74, 86), (58, 78),
    ],
    "body_poly": [
        (56, 134), (96, 126), (114, 116), (140, 116), (160, 126), (202, 138),
        (206, 220), (212, 315), (220, 398),
        (30, 398), (38, 315), (48, 220),
    ],
    "sidelock_l_poly": [
        (84, 68), (97, 68), (96, 145), (90, 205), (84, 265),
        (72, 265), (76, 200), (82, 140),
    ],
    "sidelock_r_poly": [
        (163, 68), (176, 68), (177, 145), (182, 205), (186, 265),
        (171, 265), (168, 200), (163, 140),
    ],
    "sidelock_root_y": 66,
    "sidelock_l_pivot": (90, 74),
    "sidelock_r_pivot": (170, 74),
    "jaw_refine_y": 86,
    "neck_x0": 115,
    "neck_x1": 140,
    "neck_base_y": 119,
    "neck_top_y": 92,
    "chin_y": 115,
    "back_hair_fill_y0": 34,
    "back_hair_dome_rx": 36,
    "back_hair_fill_y1": 310,
    "neck_hair_y0": 80,
    "neck_hair_y1": 138,
    "eye_l_roi": (94, 62, 122, 89),
    "eye_r_roi": (134, 62, 162, 89),
    "mouth_roi": (116, 94, 138, 110),
    "blush_roi": (96, 86, 158, 105),
    "face_roi": (78, 8, 98, 112),
    "head_center": (127, 74),
    "neck_pivot": (127, 120),
    "body_pivot": (127, 265),
    "nose": (127, 89),
    "mouth_center": (127, 101),
    "chin": (127, 115),
}


def _map_psd_layer_name(name: str, fallback_idx: int) -> Tuple[str, str, str, str, int, float]:
    norm = name.lower().replace(" ", "_").replace("-", "_")
    for cid, keywords, group, parent, z, depth_z, role in PSD_NAME_ALIASES:
        if any(k in norm for k in keywords):
            return cid, group, parent, role, z, depth_z
    safe = "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in name).strip("_") or f"Layer_{fallback_idx}"
    return safe, "Head", "HeadXYWarp", "custom", 42 + fallback_idx, 0.15


def run_mode_psd(
    psd_path: Path,
    out_dir: Path = LAYERS_DIR,
    public_dir: Path = PUBLIC_CHAR_DIR,
) -> Dict[str, Any]:
    """Mode 1: Parse external artist/AI PSD directly via psd-tools."""
    from psd_tools import PSDImage

    psd = PSDImage.open(str(psd_path))
    canvas_w, canvas_h = psd.width, psd.height
    out_dir.mkdir(parents=True, exist_ok=True)
    for old_png in out_dir.glob("*.png"):
        old_png.unlink()

    # Composite full reference for SSIM fidelity gate
    full_ref = np.array(psd.composite().convert("RGBA"), dtype=np.uint8)
    Image.fromarray(full_ref, mode="RGBA").save(out_dir / "_source_neutral_ref.png")

    parts: List[Dict[str, Any]] = []
    used_ids: Dict[str, int] = {}

    def walk(container: Any) -> None:
        for layer in container:
            if layer.is_group():
                walk(layer)
                continue
            pil_layer = layer.topil()
            if pil_layer is None:
                continue
            arr = np.array(pil_layer.convert("RGBA"), dtype=np.uint8)
            if not np.any(arr[..., 3] > 2):
                continue

            full_canvas = np.zeros((canvas_h, canvas_w, 4), dtype=np.uint8)
            left, top = max(0, layer.left), max(0, layer.top)
            src_x0 = max(0, -layer.left)
            src_y0 = max(0, -layer.top)
            copy_w = min(arr.shape[1] - src_x0, canvas_w - left)
            copy_h = min(arr.shape[0] - src_y0, canvas_h - top)
            if copy_w <= 0 or copy_h <= 0:
                continue
            full_canvas[top : top + copy_h, left : left + copy_w] = arr[src_y0 : src_y0 + copy_h, src_x0 : src_x0 + copy_w]

            cid, group, parent, role, z, depth_z = _map_psd_layer_name(layer.name, len(parts))
            count = used_ids.get(cid, 0)
            used_ids[cid] = count + 1
            final_id = cid if count == 0 else f"{cid}_{count + 1}"

            bbox = _save_part_png(final_id, full_canvas, out_dir)
            pivot = (bbox["x"] + bbox["width"] // 2, bbox["y"] + bbox["height"] // 2)
            parts.append(
                _make_part_entry(
                    final_id, group, parent, role, z + count, bbox, pivot, (10, 10), depth_z,
                    default_opacity=0.0 if role in ("blink_l", "blink_r", "mouth_overlay", "chin_shadow") else 1.0,
                )
            )

    walk(psd)

    face_roi = {
        "x": int(canvas_w * 0.25),
        "y": int(canvas_h * 0.05),
        "width": int(canvas_w * 0.50),
        "height": int(canvas_h * 0.30),
    }
    landmarks = {
        "head_center": {"x": canvas_w // 2, "y": int(canvas_h * 0.20)},
        "neck_pivot": {"x": canvas_w // 2, "y": int(canvas_h * 0.30)},
        "body_pivot": {"x": canvas_w // 2, "y": int(canvas_h * 0.65)},
        "eye_l": {"x": int(canvas_w * 0.43), "y": int(canvas_h * 0.19)},
        "eye_r": {"x": int(canvas_w * 0.57), "y": int(canvas_h * 0.19)},
        "nose": {"x": canvas_w // 2, "y": int(canvas_h * 0.22)},
        "mouth": {"x": canvas_w // 2, "y": int(canvas_h * 0.25)},
        "chin": {"x": canvas_w // 2, "y": int(canvas_h * 0.28)},
        "crown_split_y": {"x": canvas_w // 2, "y": int(canvas_h * 0.085)},
        "neck_top_y": {"x": canvas_w // 2, "y": int(canvas_h * 0.245)},
        "jaw_y": {"x": canvas_w // 2, "y": int(canvas_h * 0.21)},
    }
    rel_psd = str(psd_path.relative_to(REPO_ROOT)) if psd_path.is_relative_to(REPO_ROOT) else str(psd_path)
    bindings = _build_bindings_payload(
        "psd", rel_psd, "native_psd", canvas_w, canvas_h, face_roi, landmarks, parts
    )
    return _write_and_sync_outputs(bindings, out_dir, public_dir)


def run_mode_expressions(
    expr_dir: Path,
    out_dir: Path = LAYERS_DIR,
    public_dir: Path = PUBLIC_CHAR_DIR,
    min_height: int = 2048,
    weights_dir: Path = WEIGHTS_DIR,
) -> Dict[str, Any]:
    """Mode 2: Lossless official multi-expression RGBA sprite ingestion."""
    neutral_path = expr_dir / "neutral.png"
    if not neutral_path.is_file():
        raise FileNotFoundError(f"Mode 'expressions' requires {neutral_path}")

    out_dir.mkdir(parents=True, exist_ok=True)
    for old_png in out_dir.glob("*.png"):
        old_png.unlink()

    neutral_up, meta = load_and_prepare_source(neutral_path, min_height=min_height, weights_dir=weights_dir)
    canvas_w = meta["canvas_size"]["width"]
    canvas_h = meta["canvas_size"]["height"]
    scale = float(meta["upscale_factor"])

    # Save exact upscaled neutral reference for SSIM fidelity gate
    Image.fromarray(neutral_up, mode="RGBA").save(out_dir / "_source_neutral_ref.png")

    expr_images: Dict[str, np.ndarray] = {}
    for key in ("blink", "mouth_open", "smile", "sad", "blush", "surprised"):
        p = expr_dir / f"{key}.png"
        if p.is_file():
            raw_expr = np.array(Image.open(p).convert("RGBA"), dtype=np.uint8)
            if raw_expr.shape[:2] == (meta["raw_size"]["height"], meta["raw_size"]["width"]):
                up_expr, _ = upscale_rgba_clean(raw_expr, canvas_w, canvas_h, weights_dir=weights_dir)
                expr_images[key] = up_expr

    parts, face_roi, landmarks = _slice_cohesive_character(
        neutral_up, scale, KAZUSA_452x720_GEOM, out_dir, expr_images=expr_images
    )
    rel_src = str(neutral_path.relative_to(REPO_ROOT)) if neutral_path.is_relative_to(REPO_ROOT) else str(neutral_path)
    bindings = _build_bindings_payload(
        "expressions", rel_src, meta["upscale_method"], canvas_w, canvas_h, face_roi, landmarks, parts
    )
    return _write_and_sync_outputs(bindings, out_dir, public_dir)


def run_mode_minimal_cut(
    source_path: Path,
    out_dir: Path = LAYERS_DIR,
    public_dir: Path = PUBLIC_CHAR_DIR,
    min_height: int = 2048,
    weights_dir: Path = WEIGHTS_DIR,
) -> Dict[str, Any]:
    """Mode 3: Zero-destruction minimal-cut fallback on single front sprite."""
    if not source_path.is_file():
        raise FileNotFoundError(f"Mode 'minimal_cut' requires {source_path}")

    out_dir.mkdir(parents=True, exist_ok=True)
    for old_png in out_dir.glob("*.png"):
        old_png.unlink()

    neutral_up, meta = load_and_prepare_source(source_path, min_height=min_height, weights_dir=weights_dir)
    canvas_w = meta["canvas_size"]["width"]
    canvas_h = meta["canvas_size"]["height"]
    scale = float(meta["upscale_factor"])

    Image.fromarray(neutral_up, mode="RGBA").save(out_dir / "_source_neutral_ref.png")

    parts, face_roi, landmarks = _slice_cohesive_character(
        neutral_up, scale, SHIRT_250x398_GEOM, out_dir, expr_images=None
    )
    rel_src = str(source_path.relative_to(REPO_ROOT)) if source_path.is_relative_to(REPO_ROOT) else str(source_path)
    bindings = _build_bindings_payload(
        "minimal_cut", rel_src, meta["upscale_method"], canvas_w, canvas_h, face_roi, landmarks, parts
    )
    return _write_and_sync_outputs(bindings, out_dir, public_dir)


def _write_and_sync_outputs(
    bindings: Dict[str, Any],
    out_dir: Path,
    public_dir: Path,
) -> Dict[str, Any]:
    bindings_path = out_dir / "bindings.json"
    bindings_path.write_text(json.dumps(bindings, indent=2), encoding="utf-8")

    # Sync cleanly to app/public/character/
    pub_layers = public_dir / "layers"
    pub_layers.mkdir(parents=True, exist_ok=True)
    for old in pub_layers.glob("*.png"):
        old.unlink()
    for part in bindings["parts"]:
        src_png = out_dir / f"{part['id']}.png"
        if src_png.is_file():
            shutil.copy2(src_png, pub_layers / f"{part['id']}.png")
    shutil.copy2(bindings_path, public_dir / "bindings.json")
    return bindings


def detect_best_mode(ref_dir: Path = REF_DIR) -> str:
    if (ref_dir / "character_layers.psd").is_file():
        return "psd"
    if (ref_dir / "expressions" / "neutral.png").is_file():
        return "expressions"
    return "minimal_cut"
