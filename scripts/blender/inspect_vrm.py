#!/usr/bin/env python3
"""Headless Blender VRM/GLB/FBX model inspection pipeline.

Inspects VTuber 3D avatars for:
  - Geometry metrics (per-mesh & total triangles, polygons, vertices, materials)
    and real-time polycount budget compliance (default <= 70,000 triangles).
  - Humanoid rig completeness across VRM 1.0, VRM 0.x, VRoid (J_Bip_*),
    Mixamo, and Blender (.L/.R) naming conventions.
  - Blendshape / Shape Key coverage for all 52 ARKit blendshapes and standard
    VRM 1.0 / 0.x expressions.
  - VRM SpringBone chains and critical hair/tulle anti-clipping colliders
    (head, neck, chest, upperChest, leftShoulder, rightShoulder).

Usage inside Blender:
    blender --background --python scripts/blender/inspect_vrm.py -- \\
        --input assets/models/avatar.vrm --format markdown --output report.md

This module can also be imported in standard Python without Blender installed
by injecting a mocked ``bpy`` module into the public APIs.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Mapping, Sequence

try:
    import bpy  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - expected outside Blender
    bpy = None  # type: ignore[assignment]


DEFAULT_POLYCOUNT_BUDGET = 70_000
SUPPORTED_EXTENSIONS = frozenset({".vrm", ".glb", ".gltf", ".fbx"})

# Canonical VRM Humanoid required core bones (17 bones).
REQUIRED_HUMANOID_BONES: tuple[str, ...] = (
    "hips",
    "spine",
    "chest",
    "neck",
    "head",
    "leftUpperArm",
    "leftLowerArm",
    "leftHand",
    "rightUpperArm",
    "rightLowerArm",
    "rightHand",
    "leftUpperLeg",
    "leftLowerLeg",
    "leftFoot",
    "rightUpperLeg",
    "rightLowerLeg",
    "rightFoot",
)

# Recommended / optional VRM Humanoid bones for expressive VTuber avatars.
OPTIONAL_HUMANOID_BONES: tuple[str, ...] = (
    "upperChest",
    "leftShoulder",
    "rightShoulder",
    "leftEye",
    "rightEye",
    "jaw",
    "leftToes",
    "rightToes",
    # Left hand fingers
    "leftThumbMetacarpal",
    "leftThumbProximal",
    "leftThumbDistal",
    "leftIndexProximal",
    "leftIndexIntermediate",
    "leftIndexDistal",
    "leftMiddleProximal",
    "leftMiddleIntermediate",
    "leftMiddleDistal",
    "leftRingProximal",
    "leftRingIntermediate",
    "leftRingDistal",
    "leftLittleProximal",
    "leftLittleIntermediate",
    "leftLittleDistal",
    # Right hand fingers
    "rightThumbMetacarpal",
    "rightThumbProximal",
    "rightThumbDistal",
    "rightIndexProximal",
    "rightIndexIntermediate",
    "rightIndexDistal",
    "rightMiddleProximal",
    "rightMiddleIntermediate",
    "rightMiddleDistal",
    "rightRingProximal",
    "rightRingIntermediate",
    "rightRingDistal",
    "rightLittleProximal",
    "rightLittleIntermediate",
    "rightLittleDistal",
)

# Canonical 52 Apple ARKit facial blendshapes.
ARKIT_52_BLENDSHAPES: tuple[str, ...] = (
    "browDownLeft",
    "browDownRight",
    "browInnerUp",
    "browOuterUpLeft",
    "browOuterUpRight",
    "cheekPuff",
    "cheekSquintLeft",
    "cheekSquintRight",
    "eyeBlinkLeft",
    "eyeBlinkRight",
    "eyeLookDownLeft",
    "eyeLookDownRight",
    "eyeLookInLeft",
    "eyeLookInRight",
    "eyeLookOutLeft",
    "eyeLookOutRight",
    "eyeLookUpLeft",
    "eyeLookUpRight",
    "eyeSquintLeft",
    "eyeSquintRight",
    "eyeWideLeft",
    "eyeWideRight",
    "jawForward",
    "jawLeft",
    "jawOpen",
    "jawRight",
    "mouthClose",
    "mouthDimpleLeft",
    "mouthDimpleRight",
    "mouthFrownLeft",
    "mouthFrownRight",
    "mouthFunnel",
    "mouthLeft",
    "mouthLowerDownLeft",
    "mouthLowerDownRight",
    "mouthPressLeft",
    "mouthPressRight",
    "mouthPucker",
    "mouthRight",
    "mouthRollLower",
    "mouthRollUpper",
    "mouthShrugLower",
    "mouthShrugUpper",
    "mouthSmileLeft",
    "mouthSmileRight",
    "mouthStretchLeft",
    "mouthStretchRight",
    "mouthUpperUpLeft",
    "mouthUpperUpRight",
    "noseSneerLeft",
    "noseSneerRight",
    "tongueOut",
)

# Standard VRM 1.0 expressions (18) mapped to VRM 0.x / VRoid / common aliases.
VRM_EXPRESSION_ALIASES: dict[str, tuple[str, ...]] = {
    "aa": ("aa", "a", "fcl_mth_a", "vrc.v_aa", "mouth_a", "viseme_aa"),
    "ih": ("ih", "i", "fcl_mth_i", "vrc.v_ih", "mouth_i", "viseme_ih"),
    "ou": ("ou", "u", "fcl_mth_u", "vrc.v_ou", "mouth_u", "viseme_ou"),
    "ee": ("ee", "e", "fcl_mth_e", "vrc.v_ee", "mouth_e", "viseme_ee"),
    "oh": ("oh", "o", "fcl_mth_o", "vrc.v_oh", "mouth_o", "viseme_oh"),
    "blink": ("blink", "fcl_eye_close", "eyes_closed", "eye_close"),
    "blinkLeft": ("blinkleft", "blink_l", "blink_left", "fcl_eye_close_l", "eyeblinkleft"),
    "blinkRight": ("blinkright", "blink_r", "blink_right", "fcl_eye_close_r", "eyeblinkright"),
    "lookUp": ("lookup", "look_up", "eyelookup"),
    "lookDown": ("lookdown", "look_down", "eyelookdown"),
    "lookLeft": ("lookleft", "look_left", "eyelookleft"),
    "lookRight": ("lookright", "look_right", "eyelookright"),
    "happy": ("happy", "joy", "fcl_all_joy", "fcl_eye_joy", "smile"),
    "angry": ("angry", "anger", "fcl_all_angry"),
    "sad": ("sad", "sorrow", "fcl_all_sorrow", "melancholic"),
    "relaxed": ("relaxed", "fun", "fcl_all_fun", "calm"),
    "surprised": ("surprised", "surprise", "fcl_all_surprised", "fcl_mth_surprised"),
    "neutral": ("neutral", "fcl_all_neutral"),
}

CRITICAL_COLLIDER_ZONES: tuple[str, ...] = (
    "head",
    "neck",
    "chest",
    "upperChest",
    "leftShoulder",
    "rightShoulder",
)

HAIR_AND_ACCESSORY_KEYWORDS: tuple[str, ...] = (
    "hair",
    "bang",
    "backhair",
    "sidehair",
    "longhair",
    "tulle",
    "lace",
    "ribbon",
    "headband",
    "veil",
    "frill",
    "ruffle",
    "skirt",
    "dress",
)


def _normalize_token(name: str) -> str:
    """Normalize an identifier into lowercase alphanumeric tokens without separators."""
    cleaned = name.strip().lower()
    # Strip common Mixamo rig prefixes like "mixamorig:" or "mixamorig1:"
    cleaned = re.sub(r"^mixamorig\d*[:._-]?", "", cleaned)
    return re.sub(r"[^a-z0-9]+", "", cleaned)


def _normalize_bone_alias_forms(bone_name: str) -> set[str]:
    """Generate normalized lookup variants for Blender .L/.R, VRoid J_Bip, and Mixamo names."""
    raw = bone_name.strip()
    lower = raw.lower()
    lower = re.sub(r"^mixamorig\d*[:._-]?", "", lower)

    forms: set[str] = {_normalize_token(lower)}

    # Convert VRoid J_Bip_C_/J_Bip_L_/J_Bip_R_ and J_Adj_L_/J_Adj_R_ prefixes
    vroid_match = re.match(r"^j_(?:bip|adj|sec|opt)_([clr])_(.+)$", lower)
    if vroid_match:
        side, body = vroid_match.groups()
        side_word = {"c": "", "l": "left", "r": "right"}[side]
        forms.add(_normalize_token(f"{side_word}{body}"))
        forms.add(_normalize_token(body) if side == "c" else _normalize_token(f"{body}_{side}"))

    # Convert Blender .L / .R / _L / _R suffix conventions to leading left/right
    suffix_match = re.match(r"^(.+?)[._ -](l|r|left|right)$", lower)
    if suffix_match:
        stem, side_token = suffix_match.groups()
        side_word = "left" if side_token in ("l", "left") else "right"
        forms.add(_normalize_token(f"{side_word}{stem}"))

    # Convert leading l_ / r_ / left_ / right_ conventions
    prefix_match = re.match(r"^(l|r|left|right)[._ -](.+)$", lower)
    if prefix_match:
        side_token, stem = prefix_match.groups()
        side_word = "left" if side_token in ("l", "left") else "right"
        forms.add(_normalize_token(f"{side_word}{stem}"))

    return {f for f in forms if f}


def _build_humanoid_alias_map() -> dict[str, str]:
    """Map normalized bone aliases across VRM, VRoid, Mixamo, and Blender rigs to canonical VRM names."""
    aliases_by_canonical: dict[str, list[str]] = {
        "hips": ["hips", "hip", "pelvis", "root_hips", "bip01pelvis"],
        "spine": ["spine", "spine0", "spine1_lower", "abdomen", "waist"],
        "chest": ["chest", "spine1", "torso", "ribcage", "thorax"],
        "upperChest": ["upperchest", "spine2", "chestupper", "upper_chest"],
        "neck": ["neck", "neck1", "neck0"],
        "head": ["head", "head1"],
        "jaw": ["jaw", "chin"],
        "leftShoulder": ["leftshoulder", "leftclavicle", "leftcollar", "shoulderl", "claviclel"],
        "rightShoulder": ["rightshoulder", "rightclavicle", "rightcollar", "shoulderr", "clavicler"],
        "leftUpperArm": ["leftupperarm", "leftarm", "leftshoulderarm", "upperarml", "arml"],
        "leftLowerArm": ["leftlowerarm", "leftforearm", "leftelbow", "forearml", "lowerarml"],
        "leftHand": ["lefthand", "leftwrist", "handl"],
        "rightUpperArm": ["rightupperarm", "rightarm", "rightshoulderarm", "upperarmr", "armr"],
        "rightLowerArm": ["rightlowerarm", "rightforearm", "rightelbow", "forearmr", "lowerarmr"],
        "rightHand": ["righthand", "rightwrist", "handr"],
        "leftUpperLeg": ["leftupperleg", "leftupleg", "leftthigh", "leftlegupper", "thighl", "upperlegl"],
        "leftLowerLeg": ["leftlowerleg", "leftleg", "leftshin", "leftcalf", "leftknee", "shinl", "lowerlegl"],
        "leftFoot": ["leftfoot", "leftankle", "footl"],
        "leftToes": ["lefttoes", "lefttoe", "lefttoebase", "toel", "toesl"],
        "rightUpperLeg": ["rightupperleg", "rightupleg", "rightthigh", "rightlegupper", "thighr", "upperlegr"],
        "rightLowerLeg": ["rightlowerleg", "rightleg", "rightshin", "rightcalf", "rightknee", "shinr", "lowerlegr"],
        "rightFoot": ["rightfoot", "rightankle", "footr"],
        "rightToes": ["righttoes", "righttoe", "righttoebase", "toer", "toesr"],
        "leftEye": ["lefteye", "leftfaceeye", "eyel", "eyeleft"],
        "rightEye": ["righteye", "rightfaceeye", "eyer", "eyeright"],
    }

    # Finger aliases for both sides (VRM 1.0, VRoid 1/2/3, Mixamo Hand<Finger>1/2/3)
    finger_specs = (
        ("Thumb", ("Metacarpal", "Proximal", "Distal"), ("thumb",)),
        ("Index", ("Proximal", "Intermediate", "Distal"), ("index",)),
        ("Middle", ("Proximal", "Intermediate", "Distal"), ("middle",)),
        ("Ring", ("Proximal", "Intermediate", "Distal"), ("ring",)),
        ("Little", ("Proximal", "Intermediate", "Distal"), ("little", "pinky")),
    )
    for side in ("left", "right"):
        for finger_title, segments, short_names in finger_specs:
            for idx, segment in enumerate(segments, start=1):
                canonical = f"{side}{finger_title}{segment}"
                entries = [canonical.lower()]
                for short in short_names:
                    entries.extend(
                        [
                            f"{side}{short}{idx}",
                            f"{side}hand{short}{idx}",
                            f"{side}finger{short}{idx}",
                            f"{side}{short}{segment.lower()}",
                        ]
                    )
                aliases_by_canonical[canonical] = entries

    lookup: dict[str, str] = {}
    for canonical, aliases in aliases_by_canonical.items():
        lookup[_normalize_token(canonical)] = canonical
        for alias in aliases:
            lookup[_normalize_token(alias)] = canonical
    return lookup


HUMANOID_ALIAS_MAP: dict[str, str] = _build_humanoid_alias_map()


def _resolve_bpy(bpy_module: Any = None) -> Any:
    """Resolve the active bpy module, supporting dependency injection and mocks."""
    if bpy_module is not None:
        return bpy_module
    if bpy is not None:
        return bpy
    loaded = sys.modules.get("bpy")
    if loaded is not None:
        return loaded
    try:
        import bpy as imported_bpy  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "Blender's 'bpy' module is not available. Run this script via "
            "`blender --background --python scripts/blender/inspect_vrm.py -- ...` "
            "or inject a mock bpy_module."
        ) from exc
    return imported_bpy


def extract_cli_args(argv: Sequence[str] | None = None) -> list[str]:
    """Extract script CLI arguments strictly after `--` when invoked under Blender."""
    raw_args = list(sys.argv[1:] if argv is None else argv)
    if "--" in raw_args:
        dash_idx = raw_args.index("--")
        return raw_args[dash_idx + 1 :]
    return raw_args


def build_arg_parser() -> argparse.ArgumentParser:
    """Build the CLI argument parser for VRM/GLB/FBX inspection."""
    parser = argparse.ArgumentParser(
        prog="inspect_vrm.py",
        description="Inspect a VRM, GLB/GLTF, or FBX VTuber avatar in headless Blender.",
    )
    parser.add_argument(
        "--input",
        required=True,
        help="Path to the input 3D model (.vrm, .glb, .gltf, or .fbx).",
    )
    parser.add_argument(
        "--format",
        choices=("json", "markdown"),
        default="json",
        help="Output report format (default: json).",
    )
    parser.add_argument(
        "--output",
        default=None,
        help="Optional output file path. Prints to stdout if omitted.",
    )
    parser.add_argument(
        "--polycount-budget",
        type=int,
        default=DEFAULT_POLYCOUNT_BUDGET,
        help=f"Maximum target triangle count for real-time VTuber streaming (default: {DEFAULT_POLYCOUNT_BUDGET}).",
    )
    return parser


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Parse script CLI arguments cleanly across Blender and direct Python execution."""
    return build_arg_parser().parse_args(extract_cli_args(argv))


def clear_scene(bpy_module: Any = None) -> None:
    """Reset the Blender scene so startup primitives do not pollute inspection metrics."""
    bpy_mod = _resolve_bpy(bpy_module)
    wm_ops = getattr(getattr(bpy_mod, "ops", None), "wm", None)
    read_factory = getattr(wm_ops, "read_factory_settings", None)
    if callable(read_factory):
        read_factory(use_empty=True)
        return

    data_objects = getattr(getattr(bpy_mod, "data", None), "objects", None)
    if data_objects is not None and hasattr(data_objects, "remove"):
        for obj in list(data_objects):
            data_objects.remove(obj, do_unlink=True)


def import_model(
    filepath: str | Path,
    bpy_module: Any = None,
    *,
    clear_existing: bool = True,
    validate_exists: bool = True,
) -> str:
    """Import a .vrm, .glb/.gltf, or .fbx model into the active Blender scene.

    Returns the name of the Blender import operator used (e.g. ``import_scene.vrm``).
    """
    bpy_mod = _resolve_bpy(bpy_module)
    model_path = Path(filepath)
    ext = model_path.suffix.lower()

    if ext not in SUPPORTED_EXTENSIONS:
        supported = ", ".join(sorted(SUPPORTED_EXTENSIONS))
        raise ValueError(f"Unsupported model extension '{ext}'. Supported extensions: {supported}")

    if validate_exists and not model_path.is_file():
        raise FileNotFoundError(f"Input model file not found: {model_path}")

    if clear_existing:
        clear_scene(bpy_mod)

    import_scene = getattr(getattr(bpy_mod, "ops", None), "import_scene", None)
    if import_scene is None:
        raise RuntimeError("bpy.ops.import_scene is unavailable in the active Blender environment.")

    if ext == ".vrm":
        vrm_op = getattr(import_scene, "vrm", None)
        if callable(vrm_op):
            try:
                vrm_op(filepath=str(model_path))
                return "import_scene.vrm"
            except (AttributeError, RuntimeError):
                pass
        gltf_op = getattr(import_scene, "gltf", None)
        if not callable(gltf_op):
            raise RuntimeError(
                "Neither bpy.ops.import_scene.vrm nor bpy.ops.import_scene.gltf is available."
            )
        gltf_op(filepath=str(model_path))
        return "import_scene.gltf"

    if ext in (".glb", ".gltf"):
        gltf_op = getattr(import_scene, "gltf", None)
        if not callable(gltf_op):
            raise RuntimeError("bpy.ops.import_scene.gltf is not available.")
        gltf_op(filepath=str(model_path))
        return "import_scene.gltf"

    fbx_op = getattr(import_scene, "fbx", None)
    if not callable(fbx_op):
        raise RuntimeError("bpy.ops.import_scene.fbx is not available.")
    fbx_op(filepath=str(model_path))
    return "import_scene.fbx"


def _polygon_vertex_count(poly: Any) -> int:
    """Return the vertex/loop count for a Blender MeshPolygon or mock polygon."""
    loop_total = getattr(poly, "loop_total", None)
    if isinstance(loop_total, int) and loop_total > 0:
        return loop_total
    verts = getattr(poly, "vertices", None)
    if verts is not None:
        return len(verts)
    return 0


def analyze_geometry(
    mesh_objects: Sequence[Any],
    *,
    polycount_budget: int = DEFAULT_POLYCOUNT_BUDGET,
) -> dict[str, Any]:
    """Compute per-mesh and aggregate triangle, polygon, vertex, and material metrics."""
    per_mesh: list[dict[str, Any]] = []
    total_triangles = 0
    total_polygons = 0
    total_vertices = 0
    total_ngons = 0
    unique_materials: set[str] = set()

    for obj in mesh_objects:
        mesh_data = getattr(obj, "data", None)
        if mesh_data is None:
            continue

        polygons = list(getattr(mesh_data, "polygons", ()) or ())
        vertices = list(getattr(mesh_data, "vertices", ()) or ())
        materials = [m for m in (getattr(mesh_data, "materials", ()) or ()) if m is not None]

        mesh_tris = 0
        mesh_ngons = 0
        if polygons:
            for poly in polygons:
                n = _polygon_vertex_count(poly)
                if n >= 3:
                    mesh_tris += n - 2
                if n > 4:
                    mesh_ngons += 1
        else:
            loop_tris = getattr(mesh_data, "loop_triangles", None)
            if loop_tris is not None:
                mesh_tris = len(loop_tris)

        for mat in materials:
            mat_name = getattr(mat, "name", None)
            if mat_name:
                unique_materials.add(str(mat_name))

        mesh_entry = {
            "name": str(getattr(obj, "name", "<unnamed_mesh>")),
            "triangles": mesh_tris,
            "polygons": len(polygons),
            "vertices": len(vertices),
            "materials": len(materials),
            "ngons": mesh_ngons,
        }
        per_mesh.append(mesh_entry)

        total_triangles += mesh_tris
        total_polygons += len(polygons)
        total_vertices += len(vertices)
        total_ngons += mesh_ngons

    within_budget = total_triangles <= polycount_budget
    utilization_pct = (
        round((total_triangles / polycount_budget) * 100.0, 2) if polycount_budget > 0 else 0.0
    )
    if total_triangles == 0:
        budget_status = "empty"
    elif total_triangles > polycount_budget:
        budget_status = "over_budget"
    elif total_triangles > polycount_budget * 0.85:
        budget_status = "near_limit"
    else:
        budget_status = "within_budget"

    return {
        "mesh_count": len(per_mesh),
        "total_triangles": total_triangles,
        "total_polygons": total_polygons,
        "total_vertices": total_vertices,
        "total_ngons": total_ngons,
        "total_material_slots": sum(m["materials"] for m in per_mesh),
        "unique_material_count": len(unique_materials),
        "unique_materials": sorted(unique_materials),
        "polycount_budget": polycount_budget,
        "within_budget": within_budget,
        "budget_utilization_pct": utilization_pct,
        "budget_status": budget_status,
        "meshes": per_mesh,
    }


def _extract_vrm_humanoid_mapping(armature_obj: Any) -> dict[str, str]:
    """Extract explicit canonical->bone mappings from VRM add-on metadata if present."""
    arm_data = getattr(armature_obj, "data", None)
    ext = getattr(arm_data, "vrm_addon_extension", None)
    if ext is None:
        return {}

    mapped: dict[str, str] = {}

    # VRM 1.0: armature.data.vrm_addon_extension.vrm1.humanoid.human_bones
    vrm1 = getattr(ext, "vrm1", None)
    vrm1_bones = getattr(getattr(vrm1, "humanoid", None), "human_bones", None)
    if vrm1_bones is not None:
        all_canonical = REQUIRED_HUMANOID_BONES + OPTIONAL_HUMANOID_BONES
        for canonical in all_canonical:
            snake = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", canonical).lower()
            entry = getattr(vrm1_bones, snake, None) or getattr(vrm1_bones, canonical, None)
            node = getattr(entry, "node", None) if entry is not None else None
            bone_name = getattr(node, "bone_name", None) or getattr(entry, "bone_name", None)
            if bone_name:
                mapped[canonical] = str(bone_name)

    # VRM 0.x: armature.data.vrm_addon_extension.vrm0.humanoid.human_bones (list)
    vrm0 = getattr(ext, "vrm0", None)
    vrm0_bones = getattr(getattr(vrm0, "humanoid", None), "human_bones", None)
    if vrm0_bones is not None:
        try:
            iterable = list(vrm0_bones)
        except TypeError:
            iterable = []
        for entry in iterable:
            human_bone = getattr(entry, "bone", None)
            node = getattr(entry, "node", None)
            bone_name = getattr(node, "bone_name", None) or getattr(entry, "bone_name", None)
            if human_bone and bone_name:
                canonical = HUMANOID_ALIAS_MAP.get(_normalize_token(str(human_bone)))
                if canonical and canonical not in mapped:
                    mapped[canonical] = str(bone_name)

    return mapped


def resolve_humanoid_bone_name(bone_name: str) -> str | None:
    """Resolve a rig bone name (VRoid, Mixamo, VRM, Blender .L/.R) to a canonical VRM bone."""
    for form in _normalize_bone_alias_forms(bone_name):
        canonical = HUMANOID_ALIAS_MAP.get(form)
        if canonical is not None:
            return canonical
    return None


def audit_humanoid_rig(
    armature_objects: Sequence[Any],
    *,
    extra_bone_names: Sequence[str] = (),
) -> dict[str, Any]:
    """Audit armature bones against required and optional VRM Humanoid bone sets."""
    armature_names: list[str] = []
    all_bone_names: list[str] = []
    matched_canonical: dict[str, str] = {}

    for arm in armature_objects:
        arm_name = str(getattr(arm, "name", "<unnamed_armature>"))
        armature_names.append(arm_name)

        # Prefer explicit VRM humanoid mapping when available.
        for canonical, mapped_bone in _extract_vrm_humanoid_mapping(arm).items():
            matched_canonical.setdefault(canonical, mapped_bone)

        arm_data = getattr(arm, "data", None)
        bones = list(getattr(arm_data, "bones", ()) or ()) if arm_data is not None else []
        if not bones:
            pose = getattr(arm, "pose", None)
            bones = list(getattr(pose, "bones", ()) or ()) if pose is not None else []

        for bone in bones:
            bname = str(getattr(bone, "name", bone))
            if bname:
                all_bone_names.append(bname)

    all_bone_names.extend(str(b) for b in extra_bone_names if b)

    unmapped_bones: list[str] = []
    for bone_name in all_bone_names:
        canonical = resolve_humanoid_bone_name(bone_name)
        if canonical is not None:
            matched_canonical.setdefault(canonical, bone_name)
        else:
            unmapped_bones.append(bone_name)

    req_present = [b for b in REQUIRED_HUMANOID_BONES if b in matched_canonical]
    req_missing = [b for b in REQUIRED_HUMANOID_BONES if b not in matched_canonical]
    opt_present = [b for b in OPTIONAL_HUMANOID_BONES if b in matched_canonical]
    opt_missing = [b for b in OPTIONAL_HUMANOID_BONES if b not in matched_canonical]

    req_coverage = round((len(req_present) / len(REQUIRED_HUMANOID_BONES)) * 100.0, 2)
    opt_coverage = round((len(opt_present) / len(OPTIONAL_HUMANOID_BONES)) * 100.0, 2)

    return {
        "armature_count": len(armature_names),
        "armature_names": armature_names,
        "total_bone_count": len(all_bone_names),
        "required": {
            "total": len(REQUIRED_HUMANOID_BONES),
            "present_count": len(req_present),
            "missing_count": len(req_missing),
            "coverage_pct": req_coverage,
            "complete": len(req_missing) == 0,
            "present": req_present,
            "missing": req_missing,
            "matched_bones": {b: matched_canonical[b] for b in req_present},
        },
        "optional": {
            "total": len(OPTIONAL_HUMANOID_BONES),
            "present_count": len(opt_present),
            "missing_count": len(opt_missing),
            "coverage_pct": opt_coverage,
            "present": opt_present,
            "missing": opt_missing,
            "matched_bones": {b: matched_canonical[b] for b in opt_present},
        },
        "unmapped_bones": unmapped_bones,
    }


def _normalize_shape_key_forms(key_name: str) -> set[str]:
    """Build normalized forms for shape keys, supporting _L/_R and .L/.R side suffixes."""
    raw = key_name.strip().lower()
    forms: set[str] = {raw, _normalize_token(raw)}

    # Convert trailing _l / _r / .l / .r to Left / Right for ARKit matching
    side_match = re.match(r"^(.+?)[._ -](l|r)$", raw)
    if side_match:
        stem, side = side_match.groups()
        side_word = "left" if side == "l" else "right"
        forms.add(_normalize_token(f"{stem}{side_word}"))

    return {f for f in forms if f}


def audit_blendshapes(
    mesh_objects: Sequence[Any],
    *,
    extra_shape_keys: Sequence[str] = (),
) -> dict[str, Any]:
    """Audit mesh shape keys against all 52 ARKit blendshapes and standard VRM expressions."""
    discovered_keys: list[str] = []
    seen_keys: set[str] = set()
    meshes_with_keys: list[dict[str, Any]] = []

    for obj in mesh_objects:
        mesh_data = getattr(obj, "data", None)
        shape_keys = getattr(mesh_data, "shape_keys", None) if mesh_data is not None else None
        key_blocks = list(getattr(shape_keys, "key_blocks", ()) or ()) if shape_keys is not None else []
        non_basis: list[str] = []
        for kb in key_blocks:
            kname = str(getattr(kb, "name", kb))
            if kname.lower() == "basis":
                continue
            non_basis.append(kname)
            if kname not in seen_keys:
                seen_keys.add(kname)
                discovered_keys.append(kname)
        if non_basis:
            meshes_with_keys.append(
                {
                    "mesh_name": str(getattr(obj, "name", "<unnamed_mesh>")),
                    "shape_key_count": len(non_basis),
                }
            )

    for key in extra_shape_keys:
        kname = str(key)
        if kname.lower() != "basis" and kname not in seen_keys:
            seen_keys.add(kname)
            discovered_keys.append(kname)

    # Index discovered shape keys by normalized lookup forms (preserve first exact match).
    exact_by_lower: dict[str, str] = {k.lower(): k for k in discovered_keys}
    by_norm: dict[str, str] = {}
    for k in discovered_keys:
        for form in _normalize_shape_key_forms(k):
            by_norm.setdefault(form, k)

    # 1. Audit ARKit 52 blendshapes
    arkit_matched: dict[str, str] = {}
    for target in ARKIT_52_BLENDSHAPES:
        exact = exact_by_lower.get(target.lower())
        if exact is not None:
            arkit_matched[target] = exact
            continue
        norm = by_norm.get(_normalize_token(target))
        if norm is not None:
            arkit_matched[target] = norm

    arkit_present = [k for k in ARKIT_52_BLENDSHAPES if k in arkit_matched]
    arkit_missing = [k for k in ARKIT_52_BLENDSHAPES if k not in arkit_matched]
    arkit_coverage = round((len(arkit_present) / len(ARKIT_52_BLENDSHAPES)) * 100.0, 2)

    # 2. Audit VRM expressions (VRM 1.0 canonical + VRM 0.x / VRoid aliases)
    vrm_matched: dict[str, str] = {}
    for canonical, aliases in VRM_EXPRESSION_ALIASES.items():
        match: str | None = None
        for alias in aliases:
            if alias in exact_by_lower:
                match = exact_by_lower[alias]
                break
            norm_alias = _normalize_token(alias)
            if norm_alias in by_norm:
                match = by_norm[norm_alias]
                break
        if match is not None:
            vrm_matched[canonical] = match

    vrm_targets = tuple(VRM_EXPRESSION_ALIASES.keys())
    vrm_present = [k for k in vrm_targets if k in vrm_matched]
    vrm_missing = [k for k in vrm_targets if k not in vrm_matched]
    vrm_coverage = round((len(vrm_present) / len(vrm_targets)) * 100.0, 2)

    matched_actual_names = set(arkit_matched.values()) | set(vrm_matched.values())
    unmatched_keys = [k for k in discovered_keys if k not in matched_actual_names]

    return {
        "total_shape_keys": len(discovered_keys),
        "meshes_with_shape_keys": meshes_with_keys,
        "arkit_52": {
            "total": len(ARKIT_52_BLENDSHAPES),
            "present_count": len(arkit_present),
            "missing_count": len(arkit_missing),
            "coverage_pct": arkit_coverage,
            "present": arkit_present,
            "missing": arkit_missing,
            "matched": arkit_matched,
        },
        "vrm_expressions": {
            "total": len(vrm_targets),
            "present_count": len(vrm_present),
            "missing_count": len(vrm_missing),
            "coverage_pct": vrm_coverage,
            "present": vrm_present,
            "missing": vrm_missing,
            "matched": vrm_matched,
        },
        "unmatched_shape_keys": unmatched_keys,
    }


def _classify_collider_zone(name: str) -> str | None:
    """Classify a bone or collider object name into a critical anatomy collider zone."""
    canonical = resolve_humanoid_bone_name(name)
    if canonical in CRITICAL_COLLIDER_ZONES:
        return canonical

    lower = name.lower()
    norm = _normalize_token(name)

    if "upperchest" in norm or "spine2" in norm:
        return "upperChest"
    if "chest" in norm or "bust" in norm or "breast" in norm or "torso" in norm or "spine1" in norm:
        return "chest"
    if "neck" in norm:
        return "neck"
    if "head" in norm or "skull" in norm:
        return "head"

    is_shoulder = "shoulder" in norm or "clavicle" in norm or "collar" in norm
    if is_shoulder:
        is_left = bool(re.search(r"(^|[._ -])(l|left)([._ -]|$)", lower)) or "left" in norm
        is_right = bool(re.search(r"(^|[._ -])(r|right)([._ -]|$)", lower)) or "right" in norm
        if is_left and not is_right:
            return "leftShoulder"
        if is_right and not is_left:
            return "rightShoulder"
    return None


def _matches_hair_or_accessory(name: str) -> bool:
    """Return True if a chain or bone name references hair or a tulle/lace accessory."""
    lower = name.lower()
    return any(keyword in lower for keyword in HAIR_AND_ACCESSORY_KEYWORDS)


def audit_springbones(
    armature_objects: Sequence[Any],
    scene_objects: Sequence[Any] = (),
) -> dict[str, Any]:
    """Audit VRM SpringBone metadata and hair/tulle anti-clipping collider coverage."""
    springbone_spec = "none"
    spring_chains: list[dict[str, Any]] = []
    colliders: list[dict[str, Any]] = []
    covered_zones: dict[str, list[str]] = {zone: [] for zone in CRITICAL_COLLIDER_ZONES}
    hair_chains: list[str] = []
    tulle_accessory_chains: list[str] = []

    def _register_collider(source: str, label: str, bone_name: str, shape: str) -> None:
        zone = _classify_collider_zone(bone_name) or _classify_collider_zone(label)
        colliders.append(
            {
                "source": source,
                "name": label,
                "bone_name": bone_name,
                "shape": shape,
                "zone": zone,
            }
        )
        if zone in covered_zones:
            covered_zones[zone].append(label or bone_name)

    def _register_chain(name: str, joint_names: list[str], collider_group_count: int) -> None:
        spring_chains.append(
            {
                "name": name,
                "joint_count": len(joint_names),
                "joints": joint_names,
                "collider_group_count": collider_group_count,
            }
        )
        combined_text = " ".join([name, *joint_names]).lower()
        if any(k in combined_text for k in ("hair", "bang", "backhair", "sidehair", "longhair")):
            hair_chains.append(name)
        if any(k in combined_text for k in ("tulle", "lace", "ribbon", "headband", "veil", "accessory")):
            tulle_accessory_chains.append(name)

    # 1. Inspect VRM add-on SpringBone metadata on armatures
    for arm in armature_objects:
        arm_data = getattr(arm, "data", None)
        ext = getattr(arm_data, "vrm_addon_extension", None)
        if ext is None:
            continue

        # VRM 1.0 spring_bone1
        sb1 = getattr(ext, "spring_bone1", None)
        if sb1 is not None:
            sb1_springs = list(getattr(sb1, "springs", ()) or ())
            sb1_colliders = list(getattr(sb1, "colliders", ()) or ())
            if sb1_springs or sb1_colliders:
                springbone_spec = "vrm1"

            for col in sb1_colliders:
                node = getattr(col, "node", None)
                bone_name = str(getattr(node, "bone_name", "") or getattr(col, "bone_name", "") or "")
                bpy_obj = getattr(col, "bpy_object", None)
                label = str(
                    getattr(bpy_obj, "name", "")
                    or getattr(col, "name", "")
                    or bone_name
                    or "vrm1_collider"
                )
                shape = str(getattr(col, "shape_type", "Sphere"))
                _register_collider("vrm1_metadata", label, bone_name, shape)

            for idx, spring in enumerate(sb1_springs):
                sname = str(
                    getattr(spring, "vrm_name", "") or getattr(spring, "name", "") or f"spring_{idx}"
                )
                joints_raw = list(getattr(spring, "joints", ()) or ())
                joint_names = [
                    str(getattr(getattr(j, "node", None), "bone_name", "") or getattr(j, "bone_name", "") or getattr(j, "name", ""))
                    for j in joints_raw
                ]
                joint_names = [j for j in joint_names if j]
                cg_count = len(list(getattr(spring, "collider_groups", ()) or ()))
                _register_chain(sname, joint_names, cg_count)

        # VRM 0.x secondary_animation
        vrm0 = getattr(ext, "vrm0", None)
        sec_anim = getattr(vrm0, "secondary_animation", None) if vrm0 is not None else None
        if sec_anim is not None:
            bone_groups = list(getattr(sec_anim, "bone_groups", ()) or ())
            col_groups = list(getattr(sec_anim, "collider_groups", ()) or ())
            if (bone_groups or col_groups) and springbone_spec == "none":
                springbone_spec = "vrm0"

            for cg in col_groups:
                node = getattr(cg, "node", None)
                bone_name = str(getattr(node, "bone_name", "") or getattr(cg, "bone_name", "") or "")
                inner_cols = list(getattr(cg, "colliders", ()) or ())
                if inner_cols:
                    for c_idx, col in enumerate(inner_cols):
                        bpy_obj = getattr(col, "bpy_object", None)
                        label = str(
                            getattr(bpy_obj, "name", "")
                            or getattr(col, "name", "")
                            or f"{bone_name}_collider_{c_idx}"
                        )
                        _register_collider("vrm0_metadata", label, bone_name, "Sphere")
                elif bone_name:
                    _register_collider("vrm0_metadata", f"{bone_name}_collider_group", bone_name, "Sphere")

            for idx, bg in enumerate(bone_groups):
                bname = str(getattr(bg, "comment", "") or getattr(bg, "name", "") or f"bone_group_{idx}")
                bones_raw = list(getattr(bg, "bones", ()) or ())
                joint_names = [
                    str(getattr(b, "bone_name", "") or getattr(getattr(b, "node", None), "bone_name", "") or getattr(b, "name", ""))
                    for b in bones_raw
                ]
                joint_names = [j for j in joint_names if j]
                cg_count = len(list(getattr(bg, "collider_groups", ()) or ()))
                _register_chain(bname, joint_names, cg_count)

    # 2. Inspect scene collider empties / proxy objects (avoids double-counting already registered labels)
    registered_labels = {c["name"] for c in colliders}
    for obj in scene_objects:
        obj_name = str(getattr(obj, "name", ""))
        obj_type = str(getattr(obj, "type", ""))
        parent_bone = str(getattr(obj, "parent_bone", "") or "")
        is_collider_named = any(tok in obj_name.lower() for tok in ("collider", "col_", "_col", "spring_col"))
        if obj_name in registered_labels:
            continue
        if (obj_type == "EMPTY" and (is_collider_named or parent_bone)) or is_collider_named:
            _register_collider("scene_object", obj_name, parent_bone, obj_type or "EMPTY")
            registered_labels.add(obj_name)

    # 3. Also detect candidate hair/tulle bones in armature even if no SpringBone chains exist yet
    candidate_physics_bones: list[str] = []
    for arm in armature_objects:
        arm_data = getattr(arm, "data", None)
        bones = list(getattr(arm_data, "bones", ()) or ()) if arm_data is not None else []
        for bone in bones:
            bname = str(getattr(bone, "name", bone))
            if _matches_hair_or_accessory(bname):
                candidate_physics_bones.append(bname)

    present_zones = [z for z in CRITICAL_COLLIDER_ZONES if covered_zones[z]]
    missing_zones = [z for z in CRITICAL_COLLIDER_ZONES if not covered_zones[z]]

    # Chest protection is satisfied if either chest or upperChest has colliders,
    # while explicitly reporting every individual missing zone.
    missing_chest_protection = "chest" in missing_zones and "upperChest" in missing_zones
    missing_shoulder_colliders = [z for z in ("leftShoulder", "rightShoulder") if z in missing_zones]

    recommendations: list[str] = []
    if springbone_spec == "none" and not spring_chains:
        recommendations.append(
            "No VRM SpringBone chains found. Configure SpringBone chains for long waist-length hair "
            "and the right-side tulle headband accessory (stiffness ~0.6–0.9, drag ~0.35–0.5, low gravity)."
        )
    if not hair_chains:
        recommendations.append(
            "No SpringBone chain explicitly targeting long hair was detected. Assign hair bone chains "
            "and bind them to head, neck, chest, and shoulder collider groups."
        )
    if not tulle_accessory_chains:
        recommendations.append(
            "No SpringBone chain detected for the right-side tulle/lace headband accessory. Add a gentle "
            "secondary spring chain so the tulle floats naturally with head turns."
        )
    if missing_shoulder_colliders:
        shoulders_str = ", ".join(missing_shoulder_colliders)
        recommendations.append(
            f"Missing shoulder colliders ({shoulders_str}): add sphere/capsule colliders on both shoulders "
            "to prevent long waist-length hair and the right-side tulle accessory from clipping into the off-shoulder gown."
        )
    if missing_chest_protection:
        recommendations.append(
            "Missing chest/upperChest colliders: add chest and upperChest SpringBone colliders to keep "
            "long waist-length back and side hair from clipping through the bust and lace bodice."
        )
    elif "chest" in missing_zones or "upperChest" in missing_zones:
        missing_torso = "chest" if "chest" in missing_zones else "upperChest"
        recommendations.append(
            f"Consider adding a {missing_torso} collider alongside existing torso colliders for smoother "
            "waist-length hair drape during pitch/nod motions."
        )
    if "head" in missing_zones:
        recommendations.append(
            "Missing head collider: add a spherical head collider to prevent bangs, side strands, and "
            "tulle lace from clipping into the face."
        )
    if "neck" in missing_zones:
        recommendations.append(
            "Missing neck collider: add a small neck collider to prevent long back hair from cutting "
            "through the slender neck during yaw rotations."
        )

    chains_without_colliders = [c["name"] for c in spring_chains if c["collider_group_count"] == 0]
    if chains_without_colliders:
        recommendations.append(
            f"SpringBone chains without assigned collider groups ({', '.join(chains_without_colliders)}): "
            "link them to head/neck/chest/shoulder collider groups."
        )

    return {
        "has_vrm_springbone_metadata": springbone_spec != "none",
        "springbone_spec": springbone_spec,
        "spring_chain_count": len(spring_chains),
        "spring_chains": spring_chains,
        "collider_count": len(colliders),
        "colliders": colliders,
        "hair_chains": hair_chains,
        "tulle_accessory_chains": tulle_accessory_chains,
        "candidate_physics_bones": candidate_physics_bones,
        "critical_collider_zones": {
            "required_zones": list(CRITICAL_COLLIDER_ZONES),
            "present": present_zones,
            "missing": missing_zones,
            "by_zone": covered_zones,
            "missing_chest_protection": missing_chest_protection,
            "missing_shoulder_colliders": missing_shoulder_colliders,
        },
        "recommendations": recommendations,
    }


def inspect_scene(
    bpy_module: Any = None,
    *,
    input_file: str = "<active_scene>",
    importer_used: str | None = None,
    polycount_budget: int = DEFAULT_POLYCOUNT_BUDGET,
) -> dict[str, Any]:
    """Run all inspection checks against the active Blender scene."""
    bpy_mod = _resolve_bpy(bpy_module)
    scene_objects = list(getattr(getattr(bpy_mod, "data", None), "objects", ()) or ())

    mesh_objects = [obj for obj in scene_objects if getattr(obj, "type", None) == "MESH"]
    armature_objects = [obj for obj in scene_objects if getattr(obj, "type", None) == "ARMATURE"]

    geometry = analyze_geometry(mesh_objects, polycount_budget=polycount_budget)
    humanoid = audit_humanoid_rig(armature_objects)
    blendshapes = audit_blendshapes(mesh_objects)
    springbones = audit_springbones(armature_objects, scene_objects)

    recommendations: list[str] = []
    if not geometry["within_budget"]:
        recommendations.append(
            f"Triangle count ({geometry['total_triangles']:,}) exceeds VTuber real-time budget "
            f"({polycount_budget:,}). Decimate hidden gown tiers or high-density hair strands."
        )
    if geometry["mesh_count"] == 0:
        recommendations.append("No mesh objects found in scene. Verify model import settings.")
    if not humanoid["required"]["complete"]:
        missing_str = ", ".join(humanoid["required"]["missing"])
        recommendations.append(
            f"Missing required VRM Humanoid bones ({humanoid['required']['missing_count']}): {missing_str}."
        )
    if blendshapes["vrm_expressions"]["missing_count"] > 0:
        recommendations.append(
            f"Missing {blendshapes['vrm_expressions']['missing_count']} standard VRM expressions "
            f"({', '.join(blendshapes['vrm_expressions']['missing'][:8])}"
            f"{'...' if blendshapes['vrm_expressions']['missing_count'] > 8 else ''})."
        )
    if blendshapes["arkit_52"]["coverage_pct"] < 100.0:
        recommendations.append(
            f"ARKit 52 blendshape coverage is {blendshapes['arkit_52']['coverage_pct']}% "
            f"({blendshapes['arkit_52']['present_count']}/52). Add missing facial blendshapes for full MediaPipe tracking."
        )
    recommendations.extend(springbones["recommendations"])

    ready_for_streaming = (
        geometry["within_budget"]
        and geometry["mesh_count"] > 0
        and humanoid["required"]["complete"]
        and not springbones["critical_collider_zones"]["missing_chest_protection"]
        and len(springbones["critical_collider_zones"]["missing_shoulder_colliders"]) == 0
    )

    return {
        "input_file": str(input_file),
        "importer_used": importer_used,
        "summary": {
            "ready_for_streaming": ready_for_streaming,
            "total_triangles": geometry["total_triangles"],
            "polycount_status": geometry["budget_status"],
            "humanoid_required_coverage_pct": humanoid["required"]["coverage_pct"],
            "arkit_52_coverage_pct": blendshapes["arkit_52"]["coverage_pct"],
            "vrm_expression_coverage_pct": blendshapes["vrm_expressions"]["coverage_pct"],
            "springbone_spec": springbones["springbone_spec"],
            "missing_critical_colliders": springbones["critical_collider_zones"]["missing"],
        },
        "geometry": geometry,
        "humanoid_rig": humanoid,
        "blendshapes": blendshapes,
        "springbones": springbones,
        "recommendations": recommendations,
    }


def format_report_json(report: Mapping[str, Any]) -> str:
    """Serialize an inspection report dictionary to formatted JSON."""
    return json.dumps(report, indent=2, ensure_ascii=False)


def format_report_markdown(report: Mapping[str, Any]) -> str:
    """Render an inspection report dictionary as a clean Markdown document."""
    summary = report["summary"]
    geom = report["geometry"]
    rig = report["humanoid_rig"]
    bs = report["blendshapes"]
    sb = report["springbones"]
    recs = report.get("recommendations", [])

    status_badge = "PASS" if summary["ready_for_streaming"] else "NEEDS ATTENTION"
    lines: list[str] = [
        "# VRM Avatar Inspection Report",
        "",
        f"- **Input:** `{report['input_file']}`",
        f"- **Importer:** `{report.get('importer_used') or 'active_scene'}`",
        f"- **Streaming Readiness:** **{status_badge}**",
        "",
        "## 1. Geometry & Polycount Budget",
        "",
        f"- **Total Triangles:** {geom['total_triangles']:,} / {geom['polycount_budget']:,} "
        f"({geom['budget_utilization_pct']}% — `{geom['budget_status']}`)",
        f"- **Total Polygons:** {geom['total_polygons']:,} | **Vertices:** {geom['total_vertices']:,} | "
        f"**Unique Materials:** {geom['unique_material_count']}",
        "",
        "| Mesh | Triangles | Polygons | Vertices | Materials | N-gons |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]

    if geom["meshes"]:
        for m in geom["meshes"]:
            lines.append(
                f"| `{m['name']}` | {m['triangles']:,} | {m['polygons']:,} | "
                f"{m['vertices']:,} | {m['materials']} | {m['ngons']} |"
            )
    else:
        lines.append("| *(none)* | 0 | 0 | 0 | 0 | 0 |")

    req = rig["required"]
    opt = rig["optional"]
    lines.extend(
        [
            "",
            "## 2. Humanoid Rig Audit",
            "",
            f"- **Armatures:** {', '.join(f'`{a}`' for a in rig['armature_names']) or '*(none)*'} "
            f"({rig['total_bone_count']} total bones)",
            f"- **Required Core Bones:** {req['present_count']}/{req['total']} ({req['coverage_pct']}%)",
            f"- **Optional / Finger / Eye Bones:** {opt['present_count']}/{opt['total']} ({opt['coverage_pct']}%)",
            f"- **Missing Required Bones:** "
            + (", ".join(f"`{b}`" for b in req["missing"]) if req["missing"] else "None"),
            "",
            "## 3. Blendshapes & VRM Expressions",
            "",
            f"- **Total Shape Keys (excl. Basis):** {bs['total_shape_keys']}",
            f"- **ARKit 52 Coverage:** {bs['arkit_52']['present_count']}/{bs['arkit_52']['total']} "
            f"({bs['arkit_52']['coverage_pct']}%)",
            f"- **VRM Expression Coverage:** {bs['vrm_expressions']['present_count']}/"
            f"{bs['vrm_expressions']['total']} ({bs['vrm_expressions']['coverage_pct']}%)",
            f"- **Missing VRM Expressions:** "
            + (
                ", ".join(f"`{e}`" for e in bs["vrm_expressions"]["missing"])
                if bs["vrm_expressions"]["missing"]
                else "None"
            ),
            f"- **Missing ARKit 52 Keys ({bs['arkit_52']['missing_count']}):** "
            + (
                ", ".join(f"`{k}`" for k in bs["arkit_52"]["missing"])
                if bs["arkit_52"]["missing"]
                else "None"
            ),
            "",
            "## 4. SpringBone & Hair/Tulle Collider Audit",
            "",
            f"- **SpringBone Metadata:** `{sb['springbone_spec']}` "
            f"({sb['spring_chain_count']} chains, {sb['collider_count']} colliders)",
            f"- **Hair Chains:** {', '.join(f'`{c}`' for c in sb['hair_chains']) or '*(none detected)*'}",
            f"- **Right-Side Tulle / Lace Chains:** "
            f"{', '.join(f'`{c}`' for c in sb['tulle_accessory_chains']) or '*(none detected)*'}",
            "",
            "| Anatomy Zone | Status | Colliders |",
            "| --- | --- | --- |",
        ]
    )

    zone_map = sb["critical_collider_zones"]["by_zone"]
    for zone in CRITICAL_COLLIDER_ZONES:
        cols = zone_map.get(zone, [])
        zone_status = "OK" if cols else "MISSING"
        col_text = ", ".join(f"`{c}`" for c in cols) if cols else "*(none)*"
        lines.append(f"| `{zone}` | **{zone_status}** | {col_text} |")

    lines.extend(["", "## 5. Recommendations", ""])
    if recs:
        for rec in recs:
            lines.append(f"- {rec}")
    else:
        lines.append("- No critical issues found. Model is ready for real-time VTuber streaming.")

    return "\n".join(lines) + "\n"


def run_inspection(
    input_path: str | Path,
    *,
    output_format: str = "json",
    output_path: str | Path | None = None,
    polycount_budget: int = DEFAULT_POLYCOUNT_BUDGET,
    bpy_module: Any = None,
    validate_exists: bool = True,
) -> tuple[dict[str, Any], str]:
    """Import a model, run all inspections, format the report, and optionally write to disk."""
    importer_used = import_model(
        input_path,
        bpy_module=bpy_module,
        clear_existing=True,
        validate_exists=validate_exists,
    )
    report = inspect_scene(
        bpy_module=bpy_module,
        input_file=str(input_path),
        importer_used=importer_used,
        polycount_budget=polycount_budget,
    )
    if output_format == "markdown":
        rendered = format_report_markdown(report)
    elif output_format == "json":
        rendered = format_report_json(report)
    else:
        raise ValueError(f"Unsupported report format: '{output_format}'")

    if output_path is not None:
        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(rendered, encoding="utf-8")

    return report, rendered


def main(argv: Sequence[str] | None = None, bpy_module: Any = None) -> int:
    """CLI entrypoint for headless Blender and mocked Python execution."""
    args = parse_args(argv)
    _, rendered = run_inspection(
        args.input,
        output_format=args.format,
        output_path=args.output,
        polycount_budget=args.polycount_budget,
        bpy_module=bpy_module,
    )
    if args.output is None:
        print(rendered)
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
