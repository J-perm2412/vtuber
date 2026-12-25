#!/usr/bin/env python3
"""
Crisp Anime Super-Resolution & Zero-Halo Alpha Matting for 2.5D VTuber Slicing.

Takes the native reference sprite (e.g. `assets/ref/sprite_shirt_front.png`, 250x398
flattened on white) and produces a high-resolution RGBA master (>=2048px height,
default 1500x2388 at 6x) with:
  1. White-shirt-safe border flood-fill + interior hair-gap pocket removal.
  2. Analytical foreground color decontamination on semi-transparent edge pixels
     so jet-black/deep-navy hair (#0B1021 / #22407A) has ZERO white halos on
     dark or chroma-key backgrounds.
  3. Edge-bled progressive anime super-resolution with anti-ringing sharpening
     and smooth SDF-guided alpha contour upscaling.
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Tuple

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage


def bleed_rgb_into_transparent(
    rgb: np.ndarray,
    solid_mask: np.ndarray,
    smooth_exterior_sigma: float = 0.8,
) -> np.ndarray:
    """Fill pixels outside `solid_mask` with the nearest solid pixel's RGB.

    This eliminates white-background color bleeding during upscaling, bilinear
    WebGL texture sampling, and mesh deformation.
    """
    if not np.any(solid_mask):
        return rgb.copy()
    if np.all(solid_mask):
        return rgb.copy()

    # Nearest-neighbor Voronoi fill from solid interior pixels
    _, indices = ndimage.distance_transform_edt(~solid_mask, return_indices=True)
    filled = rgb[indices[0], indices[1]].copy()

    if smooth_exterior_sigma > 0:
        blurred = cv2.GaussianBlur(
            filled.astype(np.float32),
            (0, 0),
            sigmaX=smooth_exterior_sigma,
            sigmaY=smooth_exterior_sigma,
        )
        # Keep solid pixels completely untouched; soften only far exterior extrapolation
        out = filled.astype(np.float32)
        out[~solid_mask] = blurred[~solid_mask]
        return np.clip(out, 0, 255).astype(np.uint8)
    return filled


def decontaminate_edges(
    rgba: np.ndarray,
    bg_color: Tuple[float, float, float] = (255.0, 255.0, 255.0),
    opaque_threshold: int = 240,
    dark_luma_limit: float = 190.0,
) -> np.ndarray:
    """Remove background color fringe from semi-transparent boundary pixels.

    On edges where the true interior foreground is darker than `dark_luma_limit`
    (such as jet-black hair, eyes, dark skirt, or skin), any residual white-bg
    blend in semi-transparent pixels (`0 < alpha < opaque_threshold`) is replaced
    with clean foreground RGB inferred from the nearest solid interior pixels.
    """
    out = rgba.copy()
    rgb = out[..., :3].astype(np.float32)
    alpha = out[..., 3].astype(np.float32) / 255.0

    solid_mask = out[..., 3] >= opaque_threshold
    if not np.any(solid_mask):
        return out

    # Use slightly eroded solid interior so the reference color isn't itself contaminated
    eroded = ndimage.binary_erosion(solid_mask, iterations=1)
    ref_mask = eroded if np.any(eroded) else solid_mask

    _, indices = ndimage.distance_transform_edt(~ref_mask, return_indices=True)
    fg_ref = rgb[indices[0], indices[1]]

    # Luminance of the true interior foreground color
    fg_luma = 0.299 * fg_ref[..., 0] + 0.587 * fg_ref[..., 1] + 0.114 * fg_ref[..., 2]
    cur_luma = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]

    # Semi-transparent or transparent boundary pixels
    edge_mask = (out[..., 3] > 0) & (out[..., 3] < opaque_threshold)
    bg_vec = np.array(bg_color, dtype=np.float32).reshape(1, 1, 3)

    # Analytical un-premultiplication where alpha is moderate, blended smoothly to fg_ref
    a_safe = np.maximum(alpha[..., None], 0.35)
    unblend = np.clip((rgb - (1.0 - alpha[..., None]) * bg_vec) / a_safe, 0.0, 255.0)

    # Weight toward pure interior fg_ref as alpha drops or when pixel is brighter than dark fg
    t_ref = np.clip((0.88 - alpha) / 0.65, 0.0, 1.0)[..., None]
    clean_rgb = unblend * (1.0 - t_ref) + fg_ref * t_ref

    # For dark regions (like jet-black hair), strictly prevent edge pixels from being
    # brighter than the interior hair color (eliminates residual white/grey halo!)
    dark_edge = edge_mask & (fg_luma < dark_luma_limit)
    brighter = dark_edge & (cur_luma > fg_luma + 4.0)

    result_rgb = rgb.copy()
    result_rgb[dark_edge] = np.minimum(clean_rgb[dark_edge], fg_ref[dark_edge] + 6.0)
    result_rgb[brighter] = fg_ref[brighter]

    # Also bleed clean foreground RGB into fully transparent pixels (alpha == 0)
    # so GPU bilinear filtering never samples white (255, 255, 255) outside the contour!
    zero_alpha = out[..., 3] == 0
    result_rgb[zero_alpha] = fg_ref[zero_alpha]

    # For light edges (white shirt), still bleed nearest solid into transparent pixels
    out[..., :3] = np.clip(result_rgb, 0, 255).astype(np.uint8)
    return out


def compute_native_matte(rgb: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Compute crisp zero-halo native RGBA and foreground mask from white-bg sprite.

    Carefully protects the white collared shirt & sleeves (which have thin grey
    outlines with luminance ~230-239) by using a strict border flood-fill at
    threshold >= 242, removing only verified neutral-white inter-hair pockets
    (protecting warm-skin ears/forehead and white shirt sleeves), and analytically
    un-premultiplying dark hair boundary pixels & thin hair wisps.
    """
    h, w = rgb.shape[:2]
    rgb_f = rgb.astype(np.float32)
    luma = 0.299 * rgb_f[..., 0] + 0.587 * rgb_f[..., 1] + 0.114 * rgb_f[..., 2]
    chroma = np.max(rgb_f, axis=2) - np.min(rgb_f, axis=2)

    # 1. Border-seeded flood fill for definite exterior white background.
    # Empirically verified on sprite_shirt_front.png (250x398):
    # thresh >= 240 has ZERO leak into white shirt or left/right sleeves,
    # whereas thresh <= 230 leaks through the delicate left sleeve outline.
    bg_thresh = 242
    is_white = (np.min(rgb, axis=2) >= bg_thresh) & (chroma <= 10.0)

    labeled, _ = ndimage.label(is_white)  # 4-connected
    border_labels = set()
    border_labels.update(np.unique(labeled[0, :]))
    border_labels.update(np.unique(labeled[h - 1, :]))
    border_labels.update(np.unique(labeled[:, 0]))
    border_labels.update(np.unique(labeled[:, w - 1]))
    border_labels.discard(0)

    definite_bg = np.isin(labeled, list(border_labels))

    # 2. Detect and remove neutral-white interior pockets trapped between dark hair
    #    wisps (upper left/right bangs tips & bottom hanging hair strands).
    #    Strictly protects:
    #      - Warm skin (ears, forehead between bangs: R - B >= 10)
    #      - Eye sclera (central eye box)
    #      - White shirt & sleeves (large area or bordered by white/grey cloth, not dark hair)
    dark_hair_px = (luma < 95.0) & (rgb_f[..., 2] >= rgb_f[..., 0] - 8.0)
    warm_skin_px = (rgb_f[..., 0] - rgb_f[..., 2]) >= 10.0

    # Neutral bright pockets (min >= 225, low chroma <= 10) not yet in definite_bg
    neutral_bright = (np.min(rgb, axis=2) >= 225) & (chroma <= 10.0) & (~warm_skin_px) & (~definite_bg)
    pw_labels, pw_count = ndimage.label(neutral_bright)
    for lbl in range(1, pw_count + 1):
        comp = pw_labels == lbl
        area = int(comp.sum())
        if area > 120:
            # Large interior white regions are always white shirt / sleeves!
            continue
        ys, xs = np.where(comp)
        cy, cx = float(ys.mean()), float(xs.mean())
        # Strictly protect forehead (between bangs), eye sclera, cheeks, and ears
        if 0.30 * w <= cx <= 0.72 * w and 0.10 * h <= cy <= 0.31 * h:
            continue
        # Strictly protect shirt interior / sleeves (x in [0.20w, 0.84w], y >= 0.31h)
        if 0.20 * w <= cx <= 0.84 * w and cy >= 0.31 * h:
            continue
        dil2 = ndimage.binary_dilation(comp, iterations=2) & (~comp)
        if not np.any(dil2):
            continue
        dark_ratio = float(dark_hair_px[dil2].mean())
        bg_touch = bool(np.any(definite_bg[ndimage.binary_dilation(comp, iterations=2)]))
        # Genuine hair-wisp gap: bordered strongly by dark hair, or tiny neutral white
        # sliver touching both exterior bg and dark hair in outer hair regions
        if dark_ratio >= 0.42 or (bg_touch and dark_ratio >= 0.25 and area <= 35):
            definite_bg |= comp

    # Also catch narrow 1-2px neutral white exterior slits touching dark hair wisps
    # in the upper hair crown/bangs exterior (y < 0.26*h, outside face x < 0.32*w or x > 0.72*w)
    outer_upper = np.zeros((h, w), dtype=bool)
    outer_upper[: int(0.27 * h), : int(0.32 * w)] = True
    outer_upper[: int(0.27 * h), int(0.72 * w) :] = True
    bg_near_upper = ndimage.binary_dilation(definite_bg, iterations=2) & outer_upper
    wisp_white = bg_near_upper & (np.min(rgb, axis=2) >= 220) & (chroma <= 10.0) & (~warm_skin_px)
    definite_bg |= wisp_white

    # 3. Sub-pixel alpha estimation + color decontamination along the silhouette.
    fg_raw = ~definite_bg

    # Dilate bg by 2px into foreground to identify the anti-aliased boundary strip
    boundary_band = fg_raw & ndimage.binary_dilation(definite_bg, iterations=2)
    deep_fg = fg_raw & (~ndimage.binary_dilation(definite_bg, iterations=2))
    if not np.any(deep_fg):
        deep_fg = fg_raw

    # Nearest deep interior pixel (general foreground reference)
    _, idx = ndimage.distance_transform_edt(~deep_fg, return_indices=True)
    fg_ref = rgb_f[idx[0], idx[1]]
    fg_ref_luma = 0.299 * fg_ref[..., 0] + 0.587 * fg_ref[..., 1] + 0.114 * fg_ref[..., 2]

    # Nearest definite dark-hair pixel (used for thin 1-2px dark hair wisps so they
    # never accidentally sample a nearby bright sleeve or ear!)
    dark_core = fg_raw & (luma < 85.0)
    if np.any(dark_core):
        _, dark_idx = ndimage.distance_transform_edt(~dark_core, return_indices=True)
        dark_ref = rgb_f[dark_idx[0], dark_idx[1]]
    else:
        dark_ref = fg_ref

    # Identify boundary pixels belonging to dark hair/skirt (including 1-2px thin hair wisps!)
    # A boundary pixel is a dark-hair edge if its general ref is dark (<175) OR it is
    # within 2px of dark hair AND is NOT warm skin AND NOT inside the white shirt body.
    near_dark_hair = ndimage.binary_dilation(dark_core, iterations=2)
    # Shirt interior mask: bright non-skin cloth inside torso/sleeves
    shirt_zone = np.zeros((h, w), dtype=bool)
    shirt_zone[int(0.30 * h) :, int(0.14 * w) : int(0.87 * w)] = True
    is_shirt_edge = shirt_zone & (fg_ref_luma >= 185.0)

    dark_boundary = boundary_band & (
        (fg_ref_luma < 175.0)
        | (near_dark_hair & (~warm_skin_px) & (~is_shirt_edge) & (chroma <= 18.0))
    )

    # For thin hair wisps where fg_ref accidentally picked a brighter pixel, use dark_ref
    use_dark_ref = dark_boundary & (fg_ref_luma >= 120.0) & near_dark_hair
    eff_ref = fg_ref.copy()
    eff_ref[use_dark_ref] = dark_ref[use_dark_ref]
    eff_ref_luma = 0.299 * eff_ref[..., 0] + 0.587 * eff_ref[..., 1] + 0.114 * eff_ref[..., 2]

    bg_vec = np.array([255.0, 255.0, 255.0], dtype=np.float32)
    alpha_f = np.where(fg_raw, 1.0, 0.0).astype(np.float32)
    clean_rgb = rgb_f.copy()

    # On DARK-edged boundary pixels (hair, skirt, wisps), solve exact linear alpha
    # C = alpha * F + (1 - alpha) * B  =>  alpha = dot(B - C, B - F) / ||B - F||^2
    if np.any(dark_boundary):
        b_minus_c = bg_vec - rgb_f[dark_boundary]
        b_minus_f = bg_vec - eff_ref[dark_boundary]
        denom = np.sum(b_minus_f * b_minus_f, axis=-1) + 1e-6
        est_alpha = np.sum(b_minus_c * b_minus_f, axis=-1) / denom
        est_alpha = np.clip(est_alpha, 0.0, 1.0)

        pix_luma = luma[dark_boundary]
        ref_luma = eff_ref_luma[dark_boundary]
        is_blended = pix_luma > (ref_luma + 10.0)

        new_alpha = np.where(is_blended, est_alpha, 1.0)
        # Snap weak anti-aliased fringe (<0.12) cleanly to 0 so hair tips have zero white dust
        new_alpha = np.where(new_alpha < 0.12, 0.0, new_alpha)
        alpha_f[dark_boundary] = new_alpha

        # Strictly replace white-blended dark-hair edge pixels with pure dark-hair RGB!
        a_exp = np.maximum(new_alpha[:, None], 0.40)
        unblend = np.clip(
            (rgb_f[dark_boundary] - (1.0 - new_alpha[:, None]) * bg_vec) / a_exp,
            0.0,
            255.0,
        )
        blend_w = np.clip((0.98 - new_alpha) / 0.45, 0.0, 1.0)[:, None]
        fixed_rgb = unblend * (1.0 - blend_w) + eff_ref[dark_boundary] * blend_w
        fixed_rgb = np.minimum(fixed_rgb, eff_ref[dark_boundary] + 4.0)
        clean_rgb[dark_boundary] = np.where(is_blended[:, None], fixed_rgb, rgb_f[dark_boundary])

    # On LIGHT-edged boundary pixels (white shirt / sleeve outlines):
    # Keep the crisp thin grey outline 100% opaque; softly feather only outer >=238 white fringe.
    light_outer = fg_raw & ndimage.binary_dilation(definite_bg, iterations=1) & (~dark_boundary)
    if np.any(light_outer):
        outer_min = np.min(rgb[light_outer], axis=-1).astype(np.float32)
        soft_a = np.where(outer_min > 238.0, np.clip((245.0 - outer_min) / 7.0, 0.35, 1.0), 1.0)
        alpha_f[light_outer] = soft_a

    # Remove tiny isolated detached background dust specks (< 6 px)
    fg_bin = alpha_f > 0.15
    cc_lbl, cc_n = ndimage.label(fg_bin)
    if cc_n > 1:
        sizes = ndimage.sum(fg_bin, cc_lbl, range(1, cc_n + 1))
        for i, sz in enumerate(sizes, start=1):
            if sz < 6:
                alpha_f[cc_lbl == i] = 0.0

    # Bleed clean foreground RGB into ALL transparent/weakly-opaque pixels BEFORE upscaling
    solid_for_bleed = alpha_f >= 0.75
    bled_rgb = bleed_rgb_into_transparent(
        np.clip(clean_rgb, 0, 255).astype(np.uint8),
        solid_for_bleed,
        smooth_exterior_sigma=0.6,
    )

    rgba_native = np.dstack([bled_rgb, np.clip(np.round(alpha_f * 255.0), 0, 255).astype(np.uint8)])
    return rgba_native, (alpha_f > 0.08)


def _edge_preserving_upscale_step(
    rgb: np.ndarray,
    target_w: int,
    target_h: int,
    sharpen_amount: float = 0.48,
    bilateral_d: int = 5,
    bilateral_sigma_color: float = 16.0,
    bilateral_sigma_space: float = 3.0,
) -> np.ndarray:
    """Single progressive anime super-resolution step with anti-ringing sharpening."""
    # Lanczos4 preserves crisp anime diagonals/eyes; because background was bled
    # with foreground colors, there is ZERO white-background ringing!
    up = cv2.resize(rgb, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)

    # Convert to YCrCb so we smooth & sharpen luminance cleanly without chroma bleed
    ycrcb = cv2.cvtColor(up, cv2.COLOR_RGB2YCrCb)
    y = ycrcb[..., 0]

    # Edge-preserving denoise on Y removes low-res compression & staircase artifacts
    # while leaving flat anime cel fills silky smooth.
    y_smooth = cv2.bilateralFilter(
        y, d=bilateral_d, sigmaColor=bilateral_sigma_color, sigmaSpace=bilateral_sigma_space
    )

    # Detail-aware unsharp mask computed against smoothed luminance
    y_blur = cv2.GaussianBlur(y_smooth.astype(np.float32), (0, 0), sigmaX=1.05)
    detail = y_smooth.astype(np.float32) - y_blur
    y_sharp = y_smooth.astype(np.float32) + sharpen_amount * detail

    # Anti-ringing clamp to local 3x3 neighborhood bounds of `up`'s Y channel
    kernel = np.ones((3, 3), np.uint8)
    y_min = cv2.erode(y, kernel).astype(np.float32)
    y_max = cv2.dilate(y, kernel).astype(np.float32)
    y_clamped = np.clip(y_sharp, y_min - 2.0, y_max + 2.0)

    ycrcb[..., 0] = np.clip(np.round(y_clamped), 0, 255).astype(np.uint8)
    # Mild bilateral clean on chroma channels to keep hair highlights & iris cyan vivid
    ycrcb[..., 1] = cv2.bilateralFilter(ycrcb[..., 1], d=5, sigmaColor=12, sigmaSpace=3)
    ycrcb[..., 2] = cv2.bilateralFilter(ycrcb[..., 2], d=5, sigmaColor=12, sigmaSpace=3)
    return cv2.cvtColor(ycrcb, cv2.COLOR_YCrCb2RGB)


def anime_super_resolve_rgb(
    bled_rgb: np.ndarray,
    target_w: int,
    target_h: int,
) -> np.ndarray:
    """Progressive multi-stage anime edge-preserving super-resolution.

    Upscales in smooth <=2x increments (e.g. 250x398 -> 500x796 -> 1000x1592 -> 1500x2388)
    with bilateral flat-fill preservation and anti-ringing luminance sharpening so
    Visual Novel lineart, almond eyes (#15234A -> #4FD0E8), and hair highlights stay
    razor sharp with zero halos.
    """
    cur = bled_rgb.copy()
    cur_h, cur_w = cur.shape[:2]

    # Build intermediate stages (each <= 2.0x)
    stages = []
    w, h = cur_w, cur_h
    while w * 2 < target_w and h * 2 < target_h:
        w *= 2
        h *= 2
        stages.append((w, h))
    stages.append((target_w, target_h))

    for i, (sw, sh) in enumerate(stages):
        is_final = i == len(stages) - 1
        cur = _edge_preserving_upscale_step(
            cur,
            sw,
            sh,
            sharpen_amount=0.52 if is_final else 0.42,
            bilateral_d=5,
            bilateral_sigma_color=14.0 if is_final else 18.0,
            bilateral_sigma_space=2.5 if is_final else 3.0,
        )

    return cur


def upscale_alpha_crisp(
    alpha_native: np.ndarray,
    target_w: int,
    target_h: int,
) -> np.ndarray:
    """Upscale native alpha channel smoothly into a crisp high-res anime silhouette.

    Uses bicubic upscaling followed by a gentle monotonic S-curve around 0.5 so
    edges are ~2px smoothly anti-aliased (vector-crisp) instead of 6px blurry fog.
    """
    # Stepwise cubic upscaling avoids ringing and keeps hair-tip curves natural
    a_f = alpha_native.astype(np.float32) / 255.0
    cur_h, cur_w = a_f.shape
    w, h = cur_w, cur_h
    while w * 2 < target_w and h * 2 < target_h:
        w *= 2
        h *= 2
        a_f = np.clip(cv2.resize(a_f, (w, h), interpolation=cv2.INTER_CUBIC), 0.0, 1.0)
    a_f = np.clip(cv2.resize(a_f, (target_w, target_h), interpolation=cv2.INTER_CUBIC), 0.0, 1.0)

    # Slight smooth sharpening around the 0.50 contour (slope ~2.2) so silhouette
    # transitions smoothly over ~2-3px at 1500x2388 instead of ~6px
    centered = (a_f - 0.5) * 2.15 + 0.5
    a_crisp = np.clip(centered, 0.0, 1.0)
    # Apply subtle 0.7px Gaussian AA so edges are never aliased/jagged
    a_crisp = cv2.GaussianBlur(a_crisp, (0, 0), sigmaX=0.65)
    # Snap negligible dust (< 3/255) cleanly to 0 and >= 252/255 to 255
    a_u8 = np.clip(np.round(a_crisp * 255.0), 0, 255).astype(np.uint8)
    a_u8[a_u8 < 4] = 0
    a_u8[a_u8 > 251] = 255
    return a_u8


def upscale_and_matte(
    input_path: Path | str,
    target_width: int = 1500,
    target_height: int = 2388,
    output_path: Path | str | None = None,
) -> np.ndarray:
    """Run full upscale + zero-halo alpha matting pipeline and return RGBA uint8 array."""
    src_img = Image.open(input_path).convert("RGB")
    rgb_native = np.array(src_img)

    # 1. Native white-shirt-safe matting & color decontamination
    rgba_native, _ = compute_native_matte(rgb_native)
    bled_rgb_native = rgba_native[..., :3]
    alpha_native = rgba_native[..., 3]

    # 2. Crisp progressive anime super-resolution on color-bled RGB (zero bg ringing!)
    rgb_hr = anime_super_resolve_rgb(bled_rgb_native, target_width, target_height)

    # 3. Crisp smooth silhouette alpha upscaling
    alpha_hr = upscale_alpha_crisp(alpha_native, target_width, target_height)

    # 4. Final high-res edge decontamination & transparent-pixel color bleed
    rgba_hr = np.dstack([rgb_hr, alpha_hr])
    rgba_hr = decontaminate_edges(rgba_hr, opaque_threshold=235, dark_luma_limit=185.0)

    # Ensure pixel RGB under fully opaque region is pure rgb_hr (only adjust semi-transparent/zero)
    fully_opaque = alpha_hr >= 235
    rgba_hr[fully_opaque, :3] = rgb_hr[fully_opaque]

    if output_path is not None:
        out_p = Path(output_path)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(rgba_hr, mode="RGBA").save(out_p, optimize=True)

    return rgba_hr


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Upscale reference sprite to >=2048px height with zero-halo alpha matting."
    )
    parser.add_argument(
        "--input",
        default="assets/ref/sprite_shirt_front.png",
        help="Path to source sprite PNG.",
    )
    parser.add_argument(
        "--output",
        default="/tmp/matted_master.png",
        help="Path to write upscaled RGBA PNG.",
    )
    parser.add_argument("--width", type=int, default=1500, help="Target canvas width.")
    parser.add_argument("--height", type=int, default=2388, help="Target canvas height (>=2048).")
    args = parser.parse_args()

    if args.height < 2048:
        raise ValueError(f"Target height must be >= 2048px per AGENTS.md (got {args.height}).")

    rgba = upscale_and_matte(args.input, args.width, args.height, args.output)
    opaque_pct = float((rgba[..., 3] > 128).mean() * 100.0)
    print(
        f"[upscale_and_matte] Saved {args.output} ({rgba.shape[1]}x{rgba.shape[0]} RGBA, "
        f"foreground={opaque_pct:.1f}%)"
    )


if __name__ == "__main__":
    main()
