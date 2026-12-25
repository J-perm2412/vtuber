#!/usr/bin/env python3
"""
Inochi2D / Inochi Creator Rig Template Exporter.

Generates `assets/exports/inochi_template.json` from `assets/layers/rig_data.json`,
providing an Inochi2D-compatible node hierarchy, deformable mesh grid definitions,
pivots, clipping masks (`iris_l` -> `eye_white_l`, `iris_r` -> `eye_white_r`),
SimplePhysics spring chains, and standard VTuber tracking parameter bindings.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict, List


def _make_part_node(
    layer: Dict[str, Any],
    uuid_val: int,
    mask_uuid_map: Dict[str, int],
    canvas_w: int,
    canvas_h: int,
) -> Dict[str, Any]:
    bbox = layer["bbox"]
    pivot = layer["pivot"]
    # Inochi2D coordinates have origin at canvas center (x right, y down)
    cx = canvas_w / 2.0
    cy = canvas_h / 2.0
    rel_x = round(float(pivot["x"]) - cx, 2)
    rel_y = round(float(pivot["y"]) - cy, 2)

    mask_by = layer.get("mask_by")
    masks: List[Dict[str, Any]] = []
    if mask_by and mask_by in mask_uuid_map:
        masks.append(
            {
                "source": mask_uuid_map[mask_by],
                "source_name": mask_by,
                "mode": "Mask",
            }
        )

    mesh_grid = layer.get("mesh_grid") or {"cols": 4, "rows": 4}
    node: Dict[str, Any] = {
        "uuid": uuid_val,
        "name": layer["id"],
        "display_name": layer.get("name", layer["id"]),
        "type": "Part",
        "group": layer.get("group", "Body"),
        "parent_logical": layer.get("parent", "root"),
        "enabled": True,
        "zsort": -int(layer.get("z_index", 0)),  # Inochi2D: lower zsort renders in front
        "z_index": int(layer.get("z_index", 0)),
        "transform": {
            "trans": [rel_x, rel_y, 0.0],
            "rot": [0.0, 0.0, 0.0],
            "scale": [1.0, 1.0],
        },
        "pivot_canvas": {"x": pivot["x"], "y": pivot["y"]},
        "pivot_local": {
            "x": pivot.get("localX", 0.5),
            "y": pivot.get("localY", 0.5),
        },
        "bbox": bbox,
        "texture": layer["file"],
        "opacity": float(layer.get("default_opacity", 1.0)),
        "blend_mode": "Normal",
        "mesh": {
            "cols": int(mesh_grid["cols"]),
            "rows": int(mesh_grid["rows"]),
            "origin": [
                round(float(bbox["x"]) - float(pivot["x"]), 2),
                round(float(bbox["y"]) - float(pivot["y"]), 2),
            ],
        },
        "parallax": layer.get("parallax", {}),
        "masks": masks,
        "mask_threshold": 0.5 if masks else 0.0,
        "children": [],
    }

    physics = layer.get("physics")
    if physics:
        node["simple_physics"] = {
            "enabled": True,
            "model_type": "Pendulum",
            "joints": int(physics.get("joints", 4)),
            "stiffness": float(physics.get("stiffness", 0.35)),
            "damping": float(physics.get("damping", 0.12)),
            "gravity": float(physics.get("gravity", 1.0)),
            "wind_weight": float(physics.get("wind_weight", 0.3)),
            "length_px": int(bbox["height"]),
        }

    return node


def build_inochi_template(rig_data: Dict[str, Any]) -> Dict[str, Any]:
    """Construct an Inochi2D template dictionary from rig_data."""
    canvas = rig_data["canvas_size"]
    canvas_w = int(canvas["width"])
    canvas_h = int(canvas["height"])
    layers: List[Dict[str, Any]] = sorted(
        rig_data["layers"], key=lambda item: int(item.get("z_index", 0))
    )

    # Assign deterministic UUIDs
    root_uuid = 1000
    container_uuids = {
        "root": root_uuid,
        "body": 1010,
        "neck": 1020,
        "head": 1030,
        "eye_l": 1040,
        "eye_r": 1050,
        "mouth": 1060,
    }

    part_uuids: Dict[str, int] = {}
    for idx, layer in enumerate(layers, start=1):
        part_uuids[layer["id"]] = 2000 + idx * 10

    # Build logical container nodes
    containers: Dict[str, Dict[str, Any]] = {}
    for key, uid in container_uuids.items():
        containers[key] = {
            "uuid": uid,
            "name": key.capitalize() if key != "root" else "Root",
            "type": "Node",
            "enabled": True,
            "zsort": 0,
            "transform": {"trans": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "scale": [1.0, 1.0]},
            "children": [],
        }

    # Nest hierarchy: Root -> Body -> Neck -> Head -> (Eye_L, Eye_R, Mouth)
    containers["root"]["children"].append(containers["body"])
    containers["body"]["children"].append(containers["neck"])
    containers["neck"]["children"].append(containers["head"])
    containers["head"]["children"].append(containers["eye_l"])
    containers["head"]["children"].append(containers["eye_r"])
    containers["head"]["children"].append(containers["mouth"])

    # Populate parts into their parent logical containers
    physics_bindings: List[Dict[str, Any]] = []
    for layer in layers:
        lid = layer["id"]
        node = _make_part_node(layer, part_uuids[lid], part_uuids, canvas_w, canvas_h)
        parent_key = str(layer.get("parent", "root")).lower()
        if lid.startswith("mouth_"):
            parent_key = "mouth"
        if parent_key not in containers:
            parent_key = "head"
        containers[parent_key]["children"].append(node)

        if "simple_physics" in node:
            physics_bindings.append(
                {
                    "node_uuid": node["uuid"],
                    "node_name": lid,
                    **node["simple_physics"],
                }
            )

    parameters = [
        {
            "name": "Head::Yaw",
            "uuid": 3001,
            "is_vec2": False,
            "min": [-35.0],
            "max": [35.0],
            "defaults": [0.0],
            "target_nodes": [l["id"] for l in layers if (l.get("parallax") or {}).get("yaw_x", 0) != 0],
        },
        {
            "name": "Head::Pitch",
            "uuid": 3002,
            "is_vec2": False,
            "min": [-25.0],
            "max": [25.0],
            "defaults": [0.0],
            "target_nodes": [l["id"] for l in layers if (l.get("parallax") or {}).get("pitch_y", 0) != 0],
        },
        {
            "name": "Head::Roll",
            "uuid": 3003,
            "is_vec2": False,
            "min": [-25.0],
            "max": [25.0],
            "defaults": [0.0],
            "target_nodes": ["head", "neck"],
        },
        {
            "name": "Eye::Blink::L",
            "uuid": 3010,
            "is_vec2": False,
            "min": [0.0],
            "max": [1.0],
            "defaults": [0.0],
            "target_nodes": ["eye_white_l", "eyelash_upper_l", "eyelid_lower_l", "iris_l"],
        },
        {
            "name": "Eye::Blink::R",
            "uuid": 3011,
            "is_vec2": False,
            "min": [0.0],
            "max": [1.0],
            "defaults": [0.0],
            "target_nodes": ["eye_white_r", "eyelash_upper_r", "eyelid_lower_r", "iris_r"],
        },
        {
            "name": "Eye::Gaze",
            "uuid": 3012,
            "is_vec2": True,
            "min": [-1.0, -1.0],
            "max": [1.0, 1.0],
            "defaults": [0.0, 0.0],
            "target_nodes": ["iris_l", "iris_r"],
        },
        {
            "name": "Mouth::Open",
            "uuid": 3020,
            "is_vec2": False,
            "min": [0.0],
            "max": [1.0],
            "defaults": [0.0],
            "target_nodes": ["mouth_inside", "mouth_upper_lip", "mouth_lower_lip"],
        },
        {
            "name": "Mouth::Form",
            "uuid": 3021,
            "is_vec2": False,
            "min": [-1.0],
            "max": [1.0],
            "defaults": [0.0],
            "target_nodes": ["mouth_inside", "mouth_upper_lip", "mouth_lower_lip"],
        },
        {
            "name": "Expression::Blush",
            "uuid": 3030,
            "is_vec2": False,
            "min": [0.0],
            "max": [1.0],
            "defaults": [0.0],
            "target_nodes": ["blush_overlay"],
        },
        {
            "name": "Body::Breath",
            "uuid": 3040,
            "is_vec2": False,
            "min": [0.0],
            "max": [1.0],
            "defaults": [0.0],
            "target_nodes": ["body_torso", "arm_l", "arm_r", "neck", "bg_hair_back"],
        },
    ]

    return {
        "meta": {
            "name": "VTuber25D_VN_Character",
            "format": "Inochi2D-Template",
            "version": "1.0.0",
            "canvas_size": {"width": canvas_w, "height": canvas_h},
            "source_image": rig_data.get("source_image", "assets/ref/sprite_shirt_front.png"),
            "psd_path": "assets/exports/character_live2d_ready.psd",
            "layer_count": len(layers),
        },
        "physics": {
            "pixels_per_meter": 1000.0,
            "gravity": 9.8,
            "chains": physics_bindings,
        },
        "nodes": containers["root"],
        "parameters": parameters,
    }


def export_inochi_template(
    rig_data_path: Path | str,
    output_path: Path | str,
) -> Dict[str, Any]:
    """Read rig_data.json and write Inochi2D template JSON."""
    rig_p = Path(rig_data_path)
    out_p = Path(output_path)
    with rig_p.open("r", encoding="utf-8") as f:
        rig_data = json.load(f)

    template = build_inochi_template(rig_data)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    with out_p.open("w", encoding="utf-8") as f:
        json.dump(template, f, indent=2)

    return template


def main() -> None:
    parser = argparse.ArgumentParser(description="Export Inochi2D rig template JSON.")
    parser.add_argument(
        "--rig-data",
        default="assets/layers/rig_data.json",
        help="Path to rig_data.json.",
    )
    parser.add_argument(
        "--output",
        default="assets/exports/inochi_template.json",
        help="Path to output Inochi2D template JSON.",
    )
    args = parser.parse_args()

    template = export_inochi_template(args.rig_data, args.output)
    print(
        f"[export_inochi_template] Saved {args.output} "
        f"(layers={template['meta']['layer_count']}, "
        f"params={len(template['parameters'])}, "
        f"physics_chains={len(template['physics']['chains'])})"
    )


if __name__ == "__main__":
    main()
