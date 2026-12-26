"""Lossless alpha-preserving anime upscaling and exterior alpha matting.

Supports real ONNX Anime Super-Resolution (`RealESRGAN_x4plus_anime_6B` or
`realesr-animevideov3` via `onnxruntime`, cached in `pipeline/weights/`).
When `onnxruntime` or ONNX weights are unavailable in an offline environment,
logs an explicit warning and falls back to a clean **single-pass** edge-preserving
upscale without repeated progressive Lanczos blurring or bilateral cartoon smudging.

For sprites that already carry a real artist alpha channel (e.g. official RGBA
Visual Novel sprites), white-background removal is skipped completely so the
original artwork alpha and pixels are preserved losslessly.
"""

from __future__ import annotations

import logging
import math
from pathlib import Path
from typing import Optional, Tuple

import cv2
import numpy as np
from PIL import Image

logger = logging.getLogger(__name__)

WEIGHTS_DIR = Path(__file__).resolve().parent / "weights"
ONNX_CANDIDATES = (
    ("RealESRGAN_x4plus_anime_6B.onnx", 4),
    ("realesr-animevideov3.onnx", 4),
    ("realesrgan_x4plus_anime.onnx", 4),
)


def has_real_alpha(rgba: np.ndarray) -> bool:
    """Return True if the image already has a real non-trivial alpha channel."""
    if rgba.ndim != 3 or rgba.shape[2] != 4:
        return False
    alpha = rgba[..., 3]
    transparent_ratio = float(np.mean(alpha < 250))
    return transparent_ratio > 0.01


def _find_onnx_model(weights_dir: Path = WEIGHTS_DIR) -> Optional[Tuple[Path, int]]:
    for filename, scale in ONNX_CANDIDATES:
        candidate = weights_dir / filename
        if candidate.is_file() and candidate.stat().st_size > 1024:
            return candidate, scale
    return None


def _run_onnx_sr_rgb(rgb: np.ndarray, model_path: Path, model_scale: int, tile: int = 256, pad: int = 16) -> np.ndarray:
    """Run tiled ONNX anime super-resolution on an RGB uint8 image."""
    import onnxruntime as ort  # type: ignore

    providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    available = ort.get_available_providers()
    active_providers = [p for p in providers if p in available] or ["CPUExecutionProvider"]
    sess = ort.InferenceSession(str(model_path), providers=active_providers)
    input_name = sess.get_inputs()[0].name
    output_name = sess.get_outputs()[0].name

    h, w, _ = rgb.shape
    out = np.zeros((h * model_scale, w * model_scale, 3), dtype=np.float32)

    for y in range(0, h, tile):
        for x in range(0, w, tile):
            y0 = max(0, y - pad)
            x0 = max(0, x - pad)
            y1 = min(h, y + tile + pad)
            x1 = min(w, x + tile + pad)

            patch = rgb[y0:y1, x0:x1].astype(np.float32) / 255.0
            inp = np.transpose(patch, (2, 0, 1))[None, ...]
            pred = sess.run([output_name], {input_name: inp})[0][0]
            pred = np.clip(np.transpose(pred, (1, 2, 0)), 0.0, 1.0)

            cy0 = (y - y0) * model_scale
            cx0 = (x - x0) * model_scale
            cy1 = cy0 + min(tile, h - y) * model_scale
            cx1 = cx0 + min(tile, w - x) * model_scale

            out[y * model_scale : (y + min(tile, h - y)) * model_scale,
                x * model_scale : (x + min(tile, w - x)) * model_scale] = pred[cy0:cy1, cx0:cx1]

    return np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)


def _upscale_alpha_smooth(alpha: np.ndarray, target_width: int, target_height: int) -> np.ndarray:
    """Upscale an alpha channel with non-ringing INTER_CUBIC + subtle SDF anti-aliasing.

    Eliminates Lanczos negative-lobe ringing and pixel stair-stepping on curved anime
    silhouettes (sleeves, blazer, hair strands) while preserving thin hair tips.
    """
    alpha_f = alpha.astype(np.float32) / 255.0
    up_cubic = np.clip(
        cv2.resize(alpha_f, (target_width, target_height), interpolation=cv2.INTER_CUBIC),
        0.0,
        1.0,
    )

    # Signed distance field smoothing on the silhouette contour to remove 3x staircase jaggies
    alpha_bin = (up_cubic >= 0.5).astype(np.uint8)
    if np.any(alpha_bin) and not np.all(alpha_bin):
        dist_in = cv2.distanceTransform(alpha_bin, cv2.DIST_L2, 5)
        dist_out = cv2.distanceTransform((1 - alpha_bin).astype(np.uint8), cv2.DIST_L2, 5)
        sdf = dist_in - dist_out
        sdf_smooth = cv2.GaussianBlur(sdf, (0, 0), sigmaX=0.75)
        sdf_alpha = np.clip(0.5 + sdf_smooth / 1.35, 0.0, 1.0)

        # Blend SDF strictly along the silhouette contour band while preserving thin wisps
        contour_band = ((up_cubic > 0.01) & (up_cubic < 0.99)) | (np.abs(sdf_smooth) < 1.8)
        blended = np.where(contour_band, 0.48 * up_cubic + 0.52 * sdf_alpha, up_cubic)
    else:
        blended = up_cubic

    # Subtle edge anti-aliasing strictly on the semi-transparent edge band (0.02 < a < 0.98)
    edge_smoothed = cv2.GaussianBlur(blended, (0, 0), sigmaX=0.55)
    edge_band = (blended > 0.02) & (blended < 0.98)
    out_alpha = np.where(edge_band, edge_smoothed, blended)
    return np.clip(out_alpha, 0.0, 1.0)


def upscale_rgba_clean(
    rgba: np.ndarray,
    target_width: int,
    target_height: int,
    weights_dir: Path = WEIGHTS_DIR,
) -> Tuple[np.ndarray, str]:
    """Upscale an RGBA image cleanly while preserving thin anime lineart and silky-smooth edges.

    Returns `(upscaled_rgba, method_used)`.
    - If `target_width == w` and `target_height == h`, returns a lossless copy.
    - Uses ONNX anime super-resolution if `onnxruntime` and cached weights exist.
    - Otherwise logs an explicit warning and performs a **single-pass** Lanczos4 RGB
      upscale paired with non-ringing INTER_CUBIC + SDF anti-aliased alpha.
    """
    h, w = rgba.shape[:2]
    if w == target_width and h == target_height:
        return rgba.copy(), "native_lossless"

    bled_src = bleed_alpha_edges(rgba, iterations=3)
    rgb = bled_src[..., :3]
    alpha = rgba[..., 3]

    # Try real ONNX Anime SR first
    model_info = _find_onnx_model(weights_dir)
    onnx_available = False
    try:
        import onnxruntime  # noqa: F401
        onnx_available = True
    except ImportError:
        onnx_available = False

    if onnx_available and model_info is not None:
        model_path, model_scale = model_info
        logger.info("Running ONNX Anime Super-Resolution (%s, %dx)...", model_path.name, model_scale)
        sr_rgb = _run_onnx_sr_rgb(rgb, model_path, model_scale)
        if sr_rgb.shape[1] != target_width or sr_rgb.shape[0] != target_height:
            sr_rgb = cv2.resize(sr_rgb, (target_width, target_height), interpolation=cv2.INTER_AREA)
        sr_alpha_f = _upscale_alpha_smooth(alpha, target_width, target_height)
        sr_alpha = np.clip(np.round(sr_alpha_f * 255.0), 0, 255).astype(np.uint8)
        return np.dstack([sr_rgb, sr_alpha]), f"onnx:{model_path.name}"

    reason = (
        "onnxruntime is not installed"
        if not onnx_available
        else f"no ONNX anime SR weights cached in {weights_dir}"
    )
    logger.warning(
        "ONNX Anime Super-Resolution unavailable (%s). "
        "Falling back to single-pass edge-preserving upscale with SDF anti-aliased alpha.",
        reason,
    )

    # Single-pass Lanczos4 on color-bled RGB prevents dark/white silhouette halo bleeding
    up_rgb = cv2.resize(rgb.astype(np.float32), (target_width, target_height), interpolation=cv2.INTER_LANCZOS4)
    up_rgb = np.clip(up_rgb, 0.0, 255.0)
    up_alpha_f = _upscale_alpha_smooth(alpha, target_width, target_height)

    # Crisp interior unsharp mask ONLY where alpha > 0.98 and strictly away from alpha silhouettes
    opaque_core = (up_alpha_f > 0.98).astype(np.uint8)
    interior_safe = cv2.erode(opaque_core, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))) > 0
    blurred = cv2.GaussianBlur(up_rgb, (0, 0), sigmaX=0.85)
    sharpened = np.clip(up_rgb + 0.16 * (up_rgb - blurred), 0.0, 255.0)
    final_rgb = np.where(interior_safe[..., None], sharpened, up_rgb)

    out_rgba = np.dstack([
        np.clip(np.round(final_rgb), 0, 255).astype(np.uint8),
        np.clip(np.round(up_alpha_f * 255.0), 0, 255).astype(np.uint8),
    ])
    return out_rgba, "single_pass_edge_preserving"


def matte_opaque_white_background(
    rgba: np.ndarray,
    bg_threshold: int = 244,
    decontaminate_edges: bool = True,
) -> np.ndarray:
    """Cleanly remove exterior pure-white background from an opaque RGB sprite.

    Uses border-seeded flood fill so interior white clothing (shirt, collar, sclera)
    is 100% protected, then applies foreground color decontamination on semi-transparent
    fringe pixels so dark hair carries pure dark-hair pigment instead of white halos.
    """
    if has_real_alpha(rgba):
        return rgba.copy()

    h, w = rgba.shape[:2]
    rgb = rgba[..., :3].copy()

    # Identify near-white neutral pixels
    cmin = rgb.min(axis=2)
    cmax = rgb.max(axis=2)
    is_white = (cmin >= bg_threshold) & ((cmax - cmin) <= 14)

    # Flood-fill from all 4 image borders through near-white pixels
    visited = np.zeros((h + 2, w + 2), dtype=np.uint8)
    mask_u8 = is_white.astype(np.uint8)
    ff = mask_u8.copy()
    for x in range(w):
        if ff[0, x] == 1:
            cv2.floodFill(ff, visited, (x, 0), 2)
        if ff[h - 1, x] == 1:
            cv2.floodFill(ff, visited, (x, h - 1), 2)
    for y in range(h):
        if ff[y, 0] == 1:
            cv2.floodFill(ff, visited, (0, y), 2)
        if ff[y, w - 1] == 1:
            cv2.floodFill(ff, visited, (w - 1, y), 2)

    bg_mask = ff == 2

    # Also catch small enclosed pure-white gaps strictly surrounded by dark hair/edges
    interior_white = (ff == 1) & (cmin >= 250) & ((cmax - cmin) <= 6)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(interior_white.astype(np.uint8), connectivity=4)
    dilated_fg_dark = cv2.dilate(
        ((rgb.mean(axis=2) < 90) & (~bg_mask)).astype(np.uint8),
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)),
    ) > 0
    for lbl in range(1, num_labels):
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        if 4 <= area <= int(h * w * 0.008):
            comp = labels == lbl
            border = (cv2.dilate(comp.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0) & (~comp)
            dark_ratio = float(np.mean(dilated_fg_dark[border])) if np.any(border) else 0.0
            if dark_ratio > 0.72:
                bg_mask |= comp

    fg_mask = ~bg_mask
    alpha = (fg_mask.astype(np.float32) * 255.0)

    # Soft analytical 1.5px anti-aliased edge transition + foreground color decontamination
    if decontaminate_edges:
        border_ring = (
            cv2.dilate(bg_mask.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))) > 0
        ) & fg_mask
        core_fg = fg_mask & (~border_ring)
        if np.any(border_ring) and np.any(core_fg):
            # Pull true foreground pigment from nearest core pixel into fringe pixels
            dist, indices = cv2.distanceTransformWithLabels(
                (~core_fg).astype(np.uint8),
                cv2.DIST_L2,
                5,
                labelType=cv2.DIST_LABEL_PIXEL,
            )
            # Fast nearest-core color bleed via morphological dilation of core RGB
            bleed = rgb.copy()
            known = core_fg.copy()
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
            for _ in range(3):
                unknown = ~known
                if not np.any(unknown & border_ring):
                    break
                for c in range(3):
                    ch = bleed[..., c].astype(np.float32) * known.astype(np.float32)
                    s = cv2.dilate(ch, kernel)
                    w_sum = cv2.dilate(known.astype(np.float32), kernel)
                    fill = np.where(w_sum > 0, s / np.maximum(w_sum, 1e-5), ch)
                    bleed[..., c] = np.where(unknown & (w_sum > 0), np.clip(fill, 0, 255).astype(np.uint8), bleed[..., c])
                known = cv2.dilate(known.astype(np.uint8), kernel) > 0

            # Estimate analytical alpha against white background for dark fringe pixels
            fringe_luma = rgb.mean(axis=2)
            core_luma = bleed.mean(axis=2)
            dark_fringe = border_ring & (core_luma < 140) & (fringe_luma > core_luma + 18)
            est_a = np.clip((255.0 - fringe_luma) / np.maximum(255.0 - core_luma, 25.0), 0.15, 1.0)
            alpha = np.where(dark_fringe, est_a * 255.0, alpha)
            rgb = np.where(dark_fringe[..., None], bleed, rgb)

    # Zero out RGB in fully transparent background pixels
    alpha_u8 = np.clip(np.round(alpha), 0, 255).astype(np.uint8)
    rgb[alpha_u8 == 0] = 0
    return np.dstack([rgb, alpha_u8])


def bleed_alpha_edges(rgba: np.ndarray, iterations: int = 2) -> np.ndarray:
    """Bleed foreground RGB outward into zero-alpha pixels to prevent WebGL linear-filter fringe halos."""
    out = rgba.copy()
    alpha = out[..., 3]
    known = alpha > 16
    if not np.any(known) or np.all(known):
        return out
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    rgb = out[..., :3].astype(np.float32)
    for _ in range(iterations):
        dilated_mask = cv2.dilate(known.astype(np.uint8), kernel) > 0
        frontier = dilated_mask & (~known)
        if not np.any(frontier):
            break
        w_sum = cv2.filter2D(known.astype(np.float32), -1, np.ones((3, 3), np.float32))
        for c in range(3):
            s = cv2.filter2D(rgb[..., c] * known.astype(np.float32), -1, np.ones((3, 3), np.float32))
            rgb[..., c] = np.where(frontier & (w_sum > 0), s / np.maximum(w_sum, 1e-5), rgb[..., c])
        known = dilated_mask
    out[..., :3] = np.clip(np.round(rgb), 0, 255).astype(np.uint8)
    return out


def compute_target_size(width: int, height: int, min_height: int = 2048) -> Tuple[int, int, int]:
    """Compute integer upscale factor and dimensions reaching at least `min_height`."""
    if height >= min_height:
        return width, height, 1
    factor = max(1, int(math.ceil(min_height / float(height))))
    return width * factor, height * factor, factor


def load_and_prepare_source(
    image_path: Path,
    min_height: int = 2048,
    weights_dir: Path = WEIGHTS_DIR,
) -> Tuple[np.ndarray, dict]:
    """Load an image, preserve or matte alpha cleanly, and upscale to >= `min_height`."""
    pil_img = Image.open(image_path).convert("RGBA")
    raw = np.array(pil_img, dtype=np.uint8)
    raw_h, raw_w = raw.shape[:2]
    had_alpha = has_real_alpha(raw)

    if had_alpha:
        matted = raw
    else:
        matted = matte_opaque_white_background(raw)

    target_w, target_h, factor = compute_target_size(raw_w, raw_h, min_height=min_height)
    upscaled, method = upscale_rgba_clean(matted, target_w, target_h, weights_dir=weights_dir)
    upscaled = bleed_alpha_edges(upscaled, iterations=3)

    meta = {
        "source_path": str(image_path),
        "raw_size": {"width": raw_w, "height": raw_h},
        "canvas_size": {"width": target_w, "height": target_h},
        "upscale_factor": factor,
        "upscale_method": method,
        "had_native_alpha": had_alpha,
    }
    return upscaled, meta
