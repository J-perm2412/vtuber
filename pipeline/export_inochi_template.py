"""Inochi2D-compatible template exporter driven by `bindings.json`."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List


def export_inochi_template(
    bindings_path: Path | str,
    output_path: Path | str,
) -> Dict[str, Any]:
    bindings_p = Path(bindings_path)
    out_p = Path(output_path)
    bindings = json.loads(bindings_p.read_text(encoding="utf-8"))

    parts: List[Dict[str, Any]] = bindings.get("parts", [])
    nodes: List[Dict[str, Any]] = []
    for idx, p in enumerate(parts, start=100):
        nodes.append(
            {
                "uuid": idx,
                "name": p["id"],
                "type": "Part",
                "enabled": True,
                "zsort": -float(p["z_index"]),
                "transform": {
                    "trans": [float(p["pivot"]["x"]), float(p["pivot"]["y"]), 0.0],
                    "rot": [0.0, 0.0, 0.0],
                    "scale": [1.0, 1.0],
                },
                "deformer_parent": p.get("deformer_parent", "HeadXYWarp"),
                "texture": p["file"],
                "bbox": p["bbox"],
                "mesh_grid": p["mesh_grid"],
                "mask_by": p.get("mask_by"),
                "physics_param": p.get("physics_param"),
            }
        )

    template = {
        "meta": {
            "name": "Kazusa_25D_Live2D",
            "schema_version": bindings.get("schema_version", "2.0.0"),
            "ingestion_mode": bindings.get("ingestion_mode", "expressions"),
            "canvas_size": bindings["canvas_size"],
        },
        "deformer_tree": bindings["deformer_tree"],
        "physics": bindings.get("physics", []),
        "parameters": [
            {"name": "ParamAngleX", "min": -30.0, "max": 30.0, "default": 0.0},
            {"name": "ParamAngleY", "min": -30.0, "max": 30.0, "default": 0.0},
            {"name": "ParamAngleZ", "min": -30.0, "max": 30.0, "default": 0.0},
            {"name": "ParamEyeLOpen", "min": 0.0, "max": 1.0, "default": 1.0},
            {"name": "ParamEyeROpen", "min": 0.0, "max": 1.0, "default": 1.0},
            {"name": "ParamEyeBallX", "min": -1.0, "max": 1.0, "default": 0.0},
            {"name": "ParamEyeBallY", "min": -1.0, "max": 1.0, "default": 0.0},
            {"name": "ParamMouthOpenY", "min": 0.0, "max": 1.0, "default": 0.0},
            {"name": "ParamMouthForm", "min": -1.0, "max": 1.0, "default": 0.0},
            {"name": "ParamBodyAngleX", "min": -10.0, "max": 10.0, "default": 0.0},
            {"name": "ParamBodyAngleY", "min": -10.0, "max": 10.0, "default": 0.0},
            {"name": "ParamBodyAngleZ", "min": -10.0, "max": 10.0, "default": 0.0},
            {"name": "ParamBreath", "min": 0.0, "max": 1.0, "default": 0.0},
            {"name": "ParamHairFront", "min": -1.0, "max": 1.0, "default": 0.0},
            {"name": "ParamHairSideL", "min": -1.0, "max": 1.0, "default": 0.0},
            {"name": "ParamHairSideR", "min": -1.0, "max": 1.0, "default": 0.0},
            {"name": "ParamHairBack", "min": -1.0, "max": 1.0, "default": 0.0},
        ],
        "nodes": nodes,
    }
    out_p.parent.mkdir(parents=True, exist_ok=True)
    out_p.write_text(json.dumps(template, indent=2), encoding="utf-8")
    return template
