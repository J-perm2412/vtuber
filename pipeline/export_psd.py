#!/usr/bin/env python3
"""
Live2D Cubism / Inochi Creator Grouped PSD Exporter.

Builds `assets/exports/character_live2d_ready.psd` from `assets/layers/rig_data.json`
and the sliced transparent PNG layers in `assets/layers/`, organizing layers into
clean Live2D/Inochi groups (`Hair_Back`, `Body`, `Head`, `Eyes`, `Mouth`, `Hair`)
with exact canvas dimensions, pixel offsets, RGBA transparency, and readback
verification via `psd-tools`.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
from PIL import Image
from psd_tools import PSDImage
from psd_tools.constants import BlendMode, Compression


# Bottom-to-top PSD stacking order so both Live2D/Inochi import AND psd.composite()
# render cleanly without back hair occluding the body or face.
GROUP_STACK_ORDER: List[str] = [
    "Hair_Back",
    "Body",
    "Head",
    "Eyes",
    "Mouth",
    "Hair",
]


def _resolve_psd_group(layer: Dict[str, Any]) -> str:
    """Map a rig layer/part definition to its bottom-to-top PSD group folder."""
    layer_id = str(layer["id"])
    raw_group = str(layer.get("group", "Body"))
    if layer_id in ("bg_hair_back", "BackHair") or (raw_group == "Hair" and int(layer.get("z_index", 0)) < 30):
        return "Hair_Back"
    if raw_group in GROUP_STACK_ORDER:
        return raw_group
    return "Body"


def export_psd(
    rig_data_path: Path | str,
    layers_dir: Path | str,
    output_path: Path | str,
    verify: bool = True,
) -> Dict[str, Any]:
    """Create a grouped Live2D-ready PSD and optionally verify it via psd-tools readback."""
    rig_data_p = Path(rig_data_path)
    layers_p = Path(layers_dir)
    out_p = Path(output_path)

    with rig_data_p.open("r", encoding="utf-8") as f:
        rig_data = json.load(f)

    canvas = rig_data["canvas_size"]
    canvas_w = int(canvas["width"])
    canvas_h = int(canvas["height"])
    raw_items = rig_data.get("parts") if "parts" in rig_data else rig_data.get("layers", [])
    layers: List[Dict[str, Any]] = sorted(
        raw_items, key=lambda item: int(item.get("z_index", 0))
    )

    # Group layers while preserving z_index ascending (bottom-to-top) inside each group
    grouped: Dict[str, List[Dict[str, Any]]] = {g: [] for g in GROUP_STACK_ORDER}
    for layer in layers:
        gname = _resolve_psd_group(layer)
        grouped.setdefault(gname, []).append(layer)

    psd = PSDImage.new("RGBA", (canvas_w, canvas_h), color=(0, 0, 0, 0))

    expected_layer_names: List[str] = []
    created_groups: List[str] = []

    for gname in GROUP_STACK_ORDER:
        members = grouped.get(gname, [])
        if not members:
            continue
        group = psd.create_group(
            name=gname,
            opacity=255,
            blend_mode=BlendMode.PASS_THROUGH,
            open_folder=True,
        )
        created_groups.append(gname)

        for layer in members:
            layer_id = str(layer["id"])
            # Resolve PNG path relative to layers_dir
            file_rel = str(layer.get("file", f"layers/{layer_id}.png"))
            png_path = layers_p / Path(file_rel).name
            if not png_path.exists():
                raise FileNotFoundError(f"Missing layer PNG for PSD export: {png_path}")

            img = Image.open(png_path).convert("RGBA")
            bbox = layer["bbox"]
            left = int(bbox["x"])
            top = int(bbox["y"])
            expected_w = int(bbox["width"])
            expected_h = int(bbox["height"])
            if img.size != (expected_w, expected_h):
                raise ValueError(
                    f"Layer {layer_id} PNG size {img.size} does not match rig_data bbox "
                    f"({expected_w}, {expected_h})"
                )

            opacity_f = float(layer.get("default_opacity", 1.0))
            opacity_u8 = int(np.clip(round(opacity_f * 255.0), 0, 255))

            pl = group.create_pixel_layer(
                img,
                name=layer_id,
                top=top,
                left=left,
                compression=Compression.RLE,
                opacity=opacity_u8,
                blend_mode=BlendMode.NORMAL,
            )
            # Keep 0-opacity expression overlays (e.g. blush_overlay) visible in layer list
            # with opacity set so artists can toggle/adjust them immediately in Live2D/Inochi.
            pl.visible = True
            expected_layer_names.append(layer_id)

    out_p.parent.mkdir(parents=True, exist_ok=True)
    psd.save(str(out_p))

    summary: Dict[str, Any] = {
        "output_path": str(out_p),
        "canvas_size": {"width": canvas_w, "height": canvas_h},
        "groups": created_groups,
        "layer_count": len(expected_layer_names),
        "file_size_bytes": out_p.stat().st_size,
    }

    if verify:
        verify_info = verify_psd_readback(out_p, (canvas_w, canvas_h), created_groups, expected_layer_names)
        summary["verified"] = verify_info

    return summary


def verify_psd_readback(
    psd_path: Path | str,
    expected_size: Tuple[int, int],
    expected_groups: List[str],
    expected_layers: List[str],
) -> Dict[str, Any]:
    """Re-open the saved PSD with psd-tools and assert structural & pixel integrity."""
    reopened = PSDImage.open(str(psd_path))
    if reopened.size != expected_size:
        raise AssertionError(
            f"PSD size mismatch: expected {expected_size}, got {reopened.size}"
        )

    found_groups: List[str] = []
    found_layers: List[str] = []
    non_empty_layers = 0

    for top_layer in reopened:
        if top_layer.is_group():
            found_groups.append(top_layer.name)
            for child in top_layer:
                found_layers.append(child.name)
                arr = child.numpy()
                if arr is None or arr.size == 0 or arr.shape[2] < 4:
                    raise AssertionError(f"PSD layer '{child.name}' has invalid pixel array.")
                if float(arr[..., 3].max()) <= 0.0:
                    raise AssertionError(f"PSD layer '{child.name}' has completely empty alpha.")
                non_empty_layers += 1

    missing_groups = set(expected_groups) - set(found_groups)
    if missing_groups:
        raise AssertionError(f"PSD missing expected groups: {sorted(missing_groups)}")

    missing_layers = set(expected_layers) - set(found_layers)
    if missing_layers:
        raise AssertionError(f"PSD missing expected layers: {sorted(missing_layers)}")

    if len(found_layers) != len(expected_layers):
        raise AssertionError(
            f"PSD layer count mismatch: expected {len(expected_layers)}, got {len(found_layers)}"
        )

    return {
        "reopened_size": list(reopened.size),
        "found_groups": found_groups,
        "found_layer_count": len(found_layers),
        "non_empty_layers": non_empty_layers,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Export grouped Live2D-ready PSD.")
    parser.add_argument(
        "--rig-data",
        default="assets/layers/rig_data.json",
        help="Path to rig_data.json.",
    )
    parser.add_argument(
        "--layers-dir",
        default="assets/layers",
        help="Directory containing sliced PNG layers.",
    )
    parser.add_argument(
        "--output",
        default="assets/exports/character_live2d_ready.psd",
        help="Output PSD file path.",
    )
    args = parser.parse_args()

    result = export_psd(args.rig_data, args.layers_dir, args.output, verify=True)
    print(
        f"[export_psd] Verified {result['output_path']} "
        f"({result['canvas_size']['width']}x{result['canvas_size']['height']}, "
        f"groups={result['groups']}, layers={result['layer_count']}, "
        f"size={result['file_size_bytes'] / (1024 * 1024):.2f} MB)"
    )


if __name__ == "__main__":
    main()
