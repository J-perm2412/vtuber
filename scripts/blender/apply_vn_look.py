#!/usr/bin/env python3
"""Headless Blender Mature Visual Novel (VN) shader & face-normal pipeline.

Applies early-2010s Japanese Visual Novel (WHITE ALBUM 2 aesthetic) finishing
to a VRM/GLB/FBX avatar inside headless Blender:
  1. Anime Face Normal Transfer: projects smooth spherical normals onto the
     face mesh (or face-only vertex group when body & face share a mesh) via a
     temporary UV sphere proxy and DATA_TRANSFER modifier to eliminate harsh
     nose and eye-socket shadows.
  2. Material Classification & VN Standardization: classifies materials into
     hair, dress, skin, eye, lace_accessory, and other; configures VRM MToon
     1.0 parameters AND Principled BSDF fallback properties using a strict
     non-black tinted outline palette (#1E1533 hair, #9BA8CC white dress/lace,
     #8E7370 skin) and blue-violet rim lighting (#7A8CFF).
  3. Exports the processed avatar to .vrm (or falls back cleanly to .glb) and
     emits a structured JSON summary of all modifications applied.

Usage inside Blender:
    blender --background --python scripts/blender/apply_vn_look.py -- \\
        --input assets/models/avatar.vrm --output assets/models/avatar_vn.vrm

This module is cleanly importable without Blender installed by passing a mocked
``bpy`` module to its public functions.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

try:
    import bpy  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - expected outside Blender
    bpy = None  # type: ignore[assignment]

try:
    from mathutils import Vector  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - expected outside Blender
    Vector = None  # type: ignore[assignment]


DEFAULT_HAIR_OUTLINE = "#1E1533"
DEFAULT_HAIR_SHEEN = "#3E2B6B"
DEFAULT_DRESS_OUTLINE = "#9BA8CC"
DEFAULT_SKIN_OUTLINE = "#8E7370"
DEFAULT_RIM_COLOR = "#7A8CFF"
DEFAULT_RIM_STRENGTH = 0.65

SUPPORTED_INPUT_EXTENSIONS = frozenset({".vrm", ".glb", ".gltf", ".fbx"})
SUPPORTED_OUTPUT_EXTENSIONS = frozenset({".vrm", ".glb", ".gltf"})

HEX_COLOR_RE = re.compile(r"^#?([0-9a-fA-F]{6})$")

FACIAL_SHAPE_KEY_HINTS = frozenset(
    {
        "eyeblinkleft",
        "eyeblinkright",
        "jawopen",
        "mouthsmileleft",
        "mouthsmileright",
        "blink",
        "blink_l",
        "blink_r",
        "fcl_mth_a",
        "fcl_eye_close",
        "aa",
        "ih",
        "ou",
    }
)


@dataclass(frozen=True)
class VNPaletteConfig:
    """Validated Visual Novel color palette and lighting settings."""

    hair_outline: str = DEFAULT_HAIR_OUTLINE
    hair_sheen: str = DEFAULT_HAIR_SHEEN
    dress_outline: str = DEFAULT_DRESS_OUTLINE
    skin_outline: str = DEFAULT_SKIN_OUTLINE
    rim_color: str = DEFAULT_RIM_COLOR
    rim_strength: float = DEFAULT_RIM_STRENGTH


@dataclass(frozen=True)
class CategoryShaderPreset:
    """Per-category MToon 1.0 and Principled BSDF visual novel shading parameters."""

    category: str
    outline_hex: str
    outline_width_mode: str
    outline_width: float
    rim_scale: float
    rim_fresnel_power: float
    rim_lift: float
    shading_shift: float
    shading_toony: float
    min_roughness: float
    max_specular: float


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
            "`blender --background --python scripts/blender/apply_vn_look.py -- ...` "
            "or inject a mock bpy_module."
        ) from exc
    return imported_bpy


def extract_cli_args(argv: Sequence[str] | None = None) -> list[str]:
    """Extract CLI arguments strictly after `--` when invoked under Blender."""
    raw_args = list(sys.argv[1:] if argv is None else argv)
    if "--" in raw_args:
        dash_idx = raw_args.index("--")
        return raw_args[dash_idx + 1 :]
    return raw_args


def build_arg_parser() -> argparse.ArgumentParser:
    """Build the CLI argument parser for the VN look post-production pipeline."""
    parser = argparse.ArgumentParser(
        prog="apply_vn_look.py",
        description="Apply Mature Visual Novel face normals, MToon/Principled shading, and non-black outlines.",
    )
    parser.add_argument(
        "--input",
        required=True,
        help="Path to the input 3D model (.vrm, .glb, .gltf, or .fbx).",
    )
    parser.add_argument(
        "--output",
        required=True,
        help="Destination path for the processed model (.vrm or .glb).",
    )
    parser.add_argument(
        "--hair-outline",
        default=DEFAULT_HAIR_OUTLINE,
        help=f"Hair outline hex color (never #000000; default: {DEFAULT_HAIR_OUTLINE}).",
    )
    parser.add_argument(
        "--dress-outline",
        default=DEFAULT_DRESS_OUTLINE,
        help=f"White dress & lace outline hex color (never #000000; default: {DEFAULT_DRESS_OUTLINE}).",
    )
    parser.add_argument(
        "--skin-outline",
        default=DEFAULT_SKIN_OUTLINE,
        help=f"Skin outline hex color (never #000000; default: {DEFAULT_SKIN_OUTLINE}).",
    )
    parser.add_argument(
        "--hair-sheen",
        default=DEFAULT_HAIR_SHEEN,
        help=f"Hair violet highlight/sheen hex color (default: {DEFAULT_HAIR_SHEEN}).",
    )
    parser.add_argument(
        "--rim-color",
        default=DEFAULT_RIM_COLOR,
        help=f"Parametric blue-violet rim light hex color (default: {DEFAULT_RIM_COLOR}).",
    )
    parser.add_argument(
        "--face-mesh",
        default=None,
        help="Optional explicit face mesh object name for Anime Face Normal Transfer.",
    )
    parser.add_argument(
        "--rim-strength",
        type=float,
        default=DEFAULT_RIM_STRENGTH,
        help=f"Parametric rim light strength multiplier (default: {DEFAULT_RIM_STRENGTH}).",
    )
    return parser


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Parse script CLI arguments cleanly across Blender and Python test invocations."""
    return build_arg_parser().parse_args(extract_cli_args(argv))


def normalize_hex_color(hex_str: str) -> str:
    """Validate and normalize a hex color string to uppercase `#RRGGBB` format."""
    if not isinstance(hex_str, str):
        raise ValueError(f"Hex color must be a string, got {type(hex_str).__name__}")
    match = HEX_COLOR_RE.match(hex_str.strip())
    if not match:
        raise ValueError(f"Invalid hex color '{hex_str}'. Expected '#RRGGBB' (e.g. '#1E1533').")
    return f"#{match.group(1).upper()}"


def parse_hex_color(hex_str: str) -> tuple[float, float, float]:
    """Parse a `#RRGGBB` (or `RRGGBB`) hex string into sRGB `(r, g, b)` floats in `[0.0, 1.0]`."""
    normalized = normalize_hex_color(hex_str)
    digits = normalized[1:]
    r = int(digits[0:2], 16) / 255.0
    g = int(digits[2:4], 16) / 255.0
    b = int(digits[4:6], 16) / 255.0
    return (r, g, b)


def srgb_to_linear_channel(channel: float) -> float:
    """Convert a single sRGB channel in `[0.0, 1.0]` to linear RGB (IEC 61966-2-1)."""
    clamped = min(1.0, max(0.0, float(channel)))
    if clamped <= 0.04045:
        return clamped / 12.92
    return ((clamped + 0.055) / 1.055) ** 2.4


def srgb_to_linear(rgb: Sequence[float]) -> tuple[float, float, float]:
    """Convert an sRGB 3-channel color to linear RGB for Blender shaders and MToon."""
    if len(rgb) < 3:
        raise ValueError(f"Expected at least 3 RGB channels, got {len(rgb)}")
    return (
        srgb_to_linear_channel(rgb[0]),
        srgb_to_linear_channel(rgb[1]),
        srgb_to_linear_channel(rgb[2]),
    )


def hex_to_linear_rgb(hex_str: str) -> tuple[float, float, float]:
    """Parse a hex color string directly into linear RGB floats."""
    return srgb_to_linear(parse_hex_color(hex_str))


def hex_to_linear_rgba(hex_str: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    """Parse a hex color string directly into linear RGBA floats."""
    r, g, b = hex_to_linear_rgb(hex_str)
    return (r, g, b, float(alpha))


def is_pure_black_rgb(rgb: Sequence[float], tolerance: float = 1e-4) -> bool:
    """Return True if an RGB(A) color is effectively pitch-black (`#000000`)."""
    if len(rgb) < 3:
        return False
    return (
        abs(float(rgb[0])) <= tolerance
        and abs(float(rgb[1])) <= tolerance
        and abs(float(rgb[2])) <= tolerance
    )


def validate_non_black_outline(hex_str: str, label: str = "outline") -> str:
    """Validate that an outline hex color is valid and strictly NOT pure black `#000000`."""
    normalized = normalize_hex_color(hex_str)
    srgb = parse_hex_color(normalized)
    if is_pure_black_rgb(srgb):
        raise ValueError(
            f"{label} color cannot be pure black ({normalized}). "
            "Mature Visual Novel shading strictly forbids #000000 outlines."
        )
    return normalized


def validate_palette(config: VNPaletteConfig) -> VNPaletteConfig:
    """Validate and normalize all palette colors and rim strength."""
    if config.rim_strength < 0.0:
        raise ValueError(f"rim_strength must be >= 0.0, got {config.rim_strength}")
    return VNPaletteConfig(
        hair_outline=validate_non_black_outline(config.hair_outline, "hair_outline"),
        hair_sheen=normalize_hex_color(config.hair_sheen),
        dress_outline=validate_non_black_outline(config.dress_outline, "dress_outline"),
        skin_outline=validate_non_black_outline(config.skin_outline, "skin_outline"),
        rim_color=normalize_hex_color(config.rim_color),
        rim_strength=float(config.rim_strength),
    )


def clear_scene(bpy_module: Any = None) -> None:
    """Reset the Blender scene cleanly prior to importing the input avatar."""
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
    """Import a .vrm, .glb/.gltf, or .fbx model into the Blender scene."""
    bpy_mod = _resolve_bpy(bpy_module)
    model_path = Path(filepath)
    ext = model_path.suffix.lower()

    if ext not in SUPPORTED_INPUT_EXTENSIONS:
        supported = ", ".join(sorted(SUPPORTED_INPUT_EXTENSIONS))
        raise ValueError(f"Unsupported input extension '{ext}'. Supported: {supported}")
    if validate_exists and not model_path.is_file():
        raise FileNotFoundError(f"Input model file not found: {model_path}")

    if clear_existing:
        clear_scene(bpy_mod)

    import_scene = getattr(getattr(bpy_mod, "ops", None), "import_scene", None)
    if import_scene is None:
        raise RuntimeError("bpy.ops.import_scene is unavailable.")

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
            raise RuntimeError("Neither import_scene.vrm nor import_scene.gltf is available.")
        gltf_op(filepath=str(model_path))
        return "import_scene.gltf"

    if ext in (".glb", ".gltf"):
        gltf_op = getattr(import_scene, "gltf", None)
        if not callable(gltf_op):
            raise RuntimeError("bpy.ops.import_scene.gltf is unavailable.")
        gltf_op(filepath=str(model_path))
        return "import_scene.gltf"

    fbx_op = getattr(import_scene, "fbx", None)
    if not callable(fbx_op):
        raise RuntimeError("bpy.ops.import_scene.fbx is unavailable.")
    fbx_op(filepath=str(model_path))
    return "import_scene.fbx"


def _has_facial_shape_keys(mesh_obj: Any) -> bool:
    """Return True if a mesh object carries recognizable facial blendshapes."""
    mesh_data = getattr(mesh_obj, "data", None)
    shape_keys = getattr(mesh_data, "shape_keys", None) if mesh_data is not None else None
    key_blocks = list(getattr(shape_keys, "key_blocks", ()) or ()) if shape_keys is not None else []
    for kb in key_blocks:
        kname = str(getattr(kb, "name", kb)).strip().lower()
        if kname in FACIAL_SHAPE_KEY_HINTS:
            return True
    return False


def find_face_mesh(bpy_module: Any = None, face_mesh_name: str | None = None) -> Any:
    """Locate the target face mesh object by explicit name or VN naming/shape-key heuristics."""
    bpy_mod = _resolve_bpy(bpy_module)
    mesh_objects = [
        obj
        for obj in (getattr(getattr(bpy_mod, "data", None), "objects", ()) or ())
        if getattr(obj, "type", None) == "MESH"
    ]
    if not mesh_objects:
        raise LookupError("No mesh objects found in scene for Anime Face Normal Transfer.")

    if face_mesh_name:
        for obj in mesh_objects:
            if getattr(obj, "name", None) == face_mesh_name:
                return obj
        lower_target = face_mesh_name.strip().lower()
        for obj in mesh_objects:
            if str(getattr(obj, "name", "")).strip().lower() == lower_target:
                return obj
        available = ", ".join(str(getattr(o, "name", "")) for o in mesh_objects)
        raise LookupError(f"Requested face mesh '{face_mesh_name}' not found. Available meshes: {available}")

    best_obj: Any = None
    best_score = -10_000
    disqualifiers = (
        "hair",
        "dress",
        "gown",
        "lace",
        "tulle",
        "headband",
        "ribbon",
        "glove",
        "eyelash",
        "eyebrow",
        "iris",
        "sclera",
        "teeth",
        "tongue",
    )

    for obj in mesh_objects:
        name_lower = str(getattr(obj, "name", "")).lower()
        score = 0
        has_face_keys = _has_facial_shape_keys(obj)

        if "face" in name_lower:
            score += 100
        elif "head" in name_lower and "headband" not in name_lower:
            score += 65
        elif "body" in name_lower and has_face_keys:
            score += 45

        if has_face_keys:
            score += 35

        if any(bad in name_lower for bad in disqualifiers):
            score -= 130
        if "eye" in name_lower and "face" not in name_lower:
            score -= 90

        if score > best_score:
            best_score = score
            best_obj = obj

    if best_obj is None or best_score <= 0:
        available = ", ".join(str(getattr(o, "name", "")) for o in mesh_objects)
        raise LookupError(
            f"Could not automatically detect a face mesh. Specify `--face-mesh <name>`. Meshes: {available}"
        )
    return best_obj


def _transform_point(matrix_world: Any, point: Sequence[float]) -> tuple[float, float, float]:
    """Transform a 3D point by a Blender 4x4 matrix or mock matrix without requiring mathutils."""
    x, y, z = float(point[0]), float(point[1]), float(point[2])
    if matrix_world is None:
        return (x, y, z)

    if Vector is not None:
        try:
            res = matrix_world @ Vector((x, y, z))
            return (float(res[0]), float(res[1]), float(res[2]))
        except TypeError:
            pass

    # Support mocked matrix implementing `@` against a 3-tuple or iterable rows
    try:
        res = matrix_world @ (x, y, z)
        return (float(res[0]), float(res[1]), float(res[2]))
    except TypeError:
        pass

    try:
        rows = [list(row) for row in matrix_world]
        if len(rows) == 4 and len(rows[0]) == 4:
            tx = rows[0][0] * x + rows[0][1] * y + rows[0][2] * z + rows[0][3]
            ty = rows[1][0] * x + rows[1][1] * y + rows[1][2] * z + rows[1][3]
            tz = rows[2][0] * x + rows[2][1] * y + rows[2][2] * z + rows[2][3]
            return (float(tx), float(ty), float(tz))
    except TypeError:
        pass

    return (x, y, z)


def compute_face_bounds(face_obj: Any) -> dict[str, Any]:
    """Compute world-space bounding-box center, extents, and enclosing radius of a face mesh."""
    matrix_world = getattr(face_obj, "matrix_world", None)
    raw_points: list[tuple[float, float, float]] = []

    bound_box = getattr(face_obj, "bound_box", None)
    if bound_box:
        for corner in bound_box:
            raw_points.append(_transform_point(matrix_world, corner))

    if not raw_points:
        mesh_data = getattr(face_obj, "data", None)
        vertices = list(getattr(mesh_data, "vertices", ()) or ()) if mesh_data is not None else []
        for vert in vertices:
            co = getattr(vert, "co", vert)
            raw_points.append(_transform_point(matrix_world, co))

    if not raw_points:
        loc = getattr(face_obj, "location", (0.0, 0.0, 0.0))
        center = (float(loc[0]), float(loc[1]), float(loc[2]))
        return {
            "min": center,
            "max": center,
            "center": center,
            "extents": (0.2, 0.2, 0.2),
            "radius": 0.12,
        }

    xs = [p[0] for p in raw_points]
    ys = [p[1] for p in raw_points]
    zs = [p[2] for p in raw_points]

    min_pt = (min(xs), min(ys), min(zs))
    max_pt = (max(xs), max(ys), max(zs))
    center = (
        (min_pt[0] + max_pt[0]) * 0.5,
        (min_pt[1] + max_pt[1]) * 0.5,
        (min_pt[2] + max_pt[2]) * 0.5,
    )
    extents = (
        max(max_pt[0] - min_pt[0], 1e-4),
        max(max_pt[1] - min_pt[1], 1e-4),
        max(max_pt[2] - min_pt[2], 1e-4),
    )
    radius = max(max(extents) * 0.60, 0.05)

    return {
        "min": min_pt,
        "max": max_pt,
        "center": center,
        "extents": extents,
        "radius": radius,
    }


def _find_face_vertex_group(face_obj: Any) -> str | None:
    """Detect a face-only vertex group mask when body and face share a mesh (or an explicit mask exists)."""
    vgroups = list(getattr(face_obj, "vertex_groups", ()) or ())
    if not vgroups:
        return None

    # Highest priority: explicit face / VN face normal mask vertex groups
    for vg in vgroups:
        vname = str(getattr(vg, "name", ""))
        lower = vname.lower()
        if any(tok in lower for tok in ("vn_face", "face_normal", "face_mask")):
            return vname
    for vg in vgroups:
        vname = str(getattr(vg, "name", ""))
        if vname.lower() == "face" or "face" in vname.lower():
            return vname

    # If the object is a combined body mesh, allow masking to the head vertex group
    obj_name_lower = str(getattr(face_obj, "name", "")).lower()
    if "body" in obj_name_lower and "face" not in obj_name_lower:
        for vg in vgroups:
            vname = str(getattr(vg, "name", ""))
            lower = vname.lower()
            if lower == "head" or lower.endswith("_head"):
                return vname
    return None


def _enable_smooth_shading(obj: Any) -> None:
    """Enable smooth polygon shading and auto-smooth (when present on Blender <= 4.0)."""
    mesh_data = getattr(obj, "data", None)
    if mesh_data is None:
        return
    if hasattr(mesh_data, "use_auto_smooth"):
        mesh_data.use_auto_smooth = True
    for poly in list(getattr(mesh_data, "polygons", ()) or ()):
        if hasattr(poly, "use_smooth"):
            poly.use_smooth = True


def apply_anime_face_normal_transfer(
    bpy_module: Any = None,
    *,
    face_mesh_name: str | None = None,
    apply_modifier: bool = True,
    proxy_name: str = "VN_FaceNormalProxy",
    modifier_name: str = "VN_AnimeFaceNormals",
    offset_y_ratio: float = 0.10,
    offset_z_ratio: float = -0.08,
) -> dict[str, Any]:
    """Transfer smooth spherical normals onto the face mesh for clean front-lit VN shading.

    Creates a smooth UV sphere proxy centered on the face mesh (shifted slightly
    downward and backward to prevent nose-bridge and eye-socket shadow breaks),
    attaches a DATA_TRANSFER modifier transferring CUSTOM_NORMAL with
    POLYINTERP_NEAREST, masks to a face Vertex Group when present on shared
    meshes, applies the modifier, and removes the proxy sphere.
    """
    bpy_mod = _resolve_bpy(bpy_module)
    face_obj = find_face_mesh(bpy_mod, face_mesh_name=face_mesh_name)
    bounds = compute_face_bounds(face_obj)

    cx, cy, cz = bounds["center"]
    _, dy, dz = bounds["extents"]
    # Blender front-facing avatars look toward -Y with +Z up:
    # shift slightly backward (+Y) and downward (-Z) for clean VN cel lighting.
    proxy_center = (
        round(cx, 6),
        round(cy + dy * offset_y_ratio, 6),
        round(cz + dz * offset_z_ratio, 6),
    )
    proxy_radius = round(float(bounds["radius"]), 6)

    existing_object_ids = {
        id(o) for o in (getattr(getattr(bpy_mod, "data", None), "objects", ()) or ())
    }

    # 1. Create smooth UV sphere proxy
    mesh_ops = getattr(getattr(bpy_mod, "ops", None), "mesh", None)
    uv_sphere_op = getattr(mesh_ops, "primitive_uv_sphere_add", None)
    if not callable(uv_sphere_op):
        raise RuntimeError("bpy.ops.mesh.primitive_uv_sphere_add is unavailable.")
    uv_sphere_op(segments=32, ring_count=16, radius=proxy_radius, location=proxy_center)

    context = getattr(bpy_mod, "context", None)
    proxy_obj = getattr(context, "active_object", None) if context is not None else None
    if proxy_obj is None or proxy_obj is face_obj:
        new_objects = [
            o
            for o in (getattr(getattr(bpy_mod, "data", None), "objects", ()) or ())
            if id(o) not in existing_object_ids and getattr(o, "type", None) == "MESH"
        ]
        if new_objects:
            proxy_obj = new_objects[-1]
    if proxy_obj is None:
        raise RuntimeError("Failed to locate newly created UV sphere proxy object.")

    proxy_obj.name = proxy_name
    _enable_smooth_shading(proxy_obj)

    obj_ops = getattr(getattr(bpy_mod, "ops", None), "object", None)
    shade_smooth_op = getattr(obj_ops, "shade_smooth", None)
    if callable(shade_smooth_op):
        shade_smooth_op()

    # 2. Ensure face mesh has smooth shading / custom normal support
    _enable_smooth_shading(face_obj)

    # 3. Configure DATA_TRANSFER modifier for CUSTOM_NORMAL projection
    mod = face_obj.modifiers.new(name=modifier_name, type="DATA_TRANSFER")
    mod.object = proxy_obj
    mod.use_loop_data = True
    mod.data_types_loops = {"CUSTOM_NORMAL"}
    mod.loop_mapping = "POLYINTERP_NEAREST"
    if hasattr(mod, "mix_mode"):
        mod.mix_mode = "REPLACE"
    if hasattr(mod, "mix_factor"):
        mod.mix_factor = 1.0

    vertex_group_name = _find_face_vertex_group(face_obj)
    if vertex_group_name is not None:
        mod.vertex_group = vertex_group_name

    # 4. Apply modifier and remove temporary proxy sphere (or hide if non-destructive)
    modifier_applied = False
    proxy_removed = False
    if apply_modifier:
        select_all_op = getattr(obj_ops, "select_all", None)
        if callable(select_all_op):
            select_all_op(action="DESELECT")
        if hasattr(face_obj, "select_set"):
            face_obj.select_set(True)
        if context is not None:
            view_layer = getattr(context, "view_layer", None)
            if view_layer is not None and getattr(view_layer, "objects", None) is not None:
                view_layer.objects.active = face_obj
            if hasattr(context, "active_object"):
                try:
                    context.active_object = face_obj
                except AttributeError:
                    pass

        apply_op = getattr(obj_ops, "modifier_apply", None)
        if not callable(apply_op):
            raise RuntimeError("bpy.ops.object.modifier_apply is unavailable.")
        apply_op(modifier=mod.name)
        modifier_applied = True

        proxy_mesh = getattr(proxy_obj, "data", None)
        data_objects = getattr(getattr(bpy_mod, "data", None), "objects", None)
        if data_objects is not None and hasattr(data_objects, "remove"):
            data_objects.remove(proxy_obj, do_unlink=True)
            proxy_removed = True
        data_meshes = getattr(getattr(bpy_mod, "data", None), "meshes", None)
        if (
            proxy_removed
            and proxy_mesh is not None
            and data_meshes is not None
            and hasattr(data_meshes, "remove")
            and getattr(proxy_mesh, "users", 0) == 0
        ):
            data_meshes.remove(proxy_mesh)
    else:
        if hasattr(proxy_obj, "hide_viewport"):
            proxy_obj.hide_viewport = True
        if hasattr(proxy_obj, "hide_render"):
            proxy_obj.hide_render = True

    return {
        "applied": modifier_applied,
        "face_mesh": str(getattr(face_obj, "name", "")),
        "modifier_name": modifier_name,
        "loop_mapping": "POLYINTERP_NEAREST",
        "data_types_loops": ["CUSTOM_NORMAL"],
        "vertex_group": vertex_group_name,
        "proxy_name": proxy_name,
        "proxy_center": list(proxy_center),
        "proxy_radius": proxy_radius,
        "proxy_removed": proxy_removed,
    }


def classify_material(material_name: str) -> str:
    """Classify a material into hair, dress, skin, eye, lace_accessory, or other."""
    lower = material_name.strip().lower()

    eye_keywords = (
        "eye",
        "iris",
        "sclera",
        "cornea",
        "eyelash",
        "eyebrow",
        "eyeline",
        "lash",
        "brow",
        "pupil",
    )
    if any(tok in lower for tok in eye_keywords):
        return "eye"

    lace_accessory_keywords = (
        "tulle",
        "lace",
        "headband",
        "hairband",
        "hairpin",
        "ribbon",
        "veil",
        "choker",
        "collar",
        "rose",
        "flower",
        "frill",
        "ruffle",
        "accessory",
        "acc_",
        "_acc",
        "bow",
    )
    if any(tok in lower for tok in lace_accessory_keywords):
        return "lace_accessory"

    hair_keywords = ("hair", "bang", "ahoge", "ponytail", "braid", "strand", "scalp", "twin")
    if any(tok in lower for tok in hair_keywords):
        return "hair"

    dress_keywords = (
        "dress",
        "gown",
        "skirt",
        "bodice",
        "cloth",
        "outfit",
        "onepiece",
        "glove",
        "sleeve",
        "corset",
        "costume",
        "fabric",
        "satin",
        "silk",
        "blouse",
        "shirt",
        "tops",
        "bottom",
        "shoe",
        "heel",
        "stocking",
        "sock",
    )
    if any(tok in lower for tok in dress_keywords):
        return "dress"

    skin_keywords = (
        "skin",
        "face",
        "body",
        "head",
        "neck",
        "hand",
        "arm",
        "leg",
        "ear",
        "mouth",
        "lip",
        "tongue",
        "teeth",
        "cheek",
        "blush",
    )
    if any(tok in lower for tok in skin_keywords):
        return "skin"

    return "other"


def build_category_presets(palette: VNPaletteConfig) -> dict[str, CategoryShaderPreset]:
    """Construct per-category Visual Novel shader presets from a validated palette."""
    validated = validate_palette(palette)
    return {
        "hair": CategoryShaderPreset(
            category="hair",
            outline_hex=validated.hair_outline,
            outline_width_mode="worldCoordinates",
            outline_width=0.0018,
            rim_scale=1.0,
            rim_fresnel_power=4.2,
            rim_lift=0.15,
            shading_shift=-0.10,
            shading_toony=0.85,
            min_roughness=0.80,
            max_specular=0.10,
        ),
        "dress": CategoryShaderPreset(
            category="dress",
            outline_hex=validated.dress_outline,
            outline_width_mode="worldCoordinates",
            outline_width=0.0014,
            rim_scale=0.90,
            rim_fresnel_power=4.5,
            rim_lift=0.12,
            shading_shift=-0.08,
            shading_toony=0.80,
            min_roughness=0.84,
            max_specular=0.08,
        ),
        "lace_accessory": CategoryShaderPreset(
            category="lace_accessory",
            outline_hex=validated.dress_outline,
            outline_width_mode="worldCoordinates",
            outline_width=0.0012,
            rim_scale=0.95,
            rim_fresnel_power=4.2,
            rim_lift=0.18,
            shading_shift=-0.05,
            shading_toony=0.75,
            min_roughness=0.86,
            max_specular=0.08,
        ),
        "skin": CategoryShaderPreset(
            category="skin",
            outline_hex=validated.skin_outline,
            outline_width_mode="worldCoordinates",
            outline_width=0.0009,
            rim_scale=0.55,
            rim_fresnel_power=4.8,
            rim_lift=0.08,
            shading_shift=0.12,
            shading_toony=0.65,
            min_roughness=0.85,
            max_specular=0.08,
        ),
        "eye": CategoryShaderPreset(
            category="eye",
            outline_hex=validated.hair_outline,
            outline_width_mode="none",
            outline_width=0.0,
            rim_scale=0.25,
            rim_fresnel_power=5.0,
            rim_lift=0.05,
            shading_shift=0.18,
            shading_toony=0.50,
            min_roughness=0.78,
            max_specular=0.12,
        ),
        "other": CategoryShaderPreset(
            category="other",
            outline_hex=validated.dress_outline,
            outline_width_mode="worldCoordinates",
            outline_width=0.0014,
            rim_scale=0.70,
            rim_fresnel_power=4.5,
            rim_lift=0.10,
            shading_shift=-0.05,
            shading_toony=0.80,
            min_roughness=0.82,
            max_specular=0.10,
        ),
    }


def _assign_color_attribute(target: Any, attr_name: str, linear_rgb: tuple[float, float, float]) -> bool:
    """Assign an RGB or RGBA linear color tuple matching the target property's length."""
    if not hasattr(target, attr_name):
        return False
    existing = getattr(target, attr_name)
    if isinstance(existing, (tuple, list)) and len(existing) == 4:
        setattr(target, attr_name, (linear_rgb[0], linear_rgb[1], linear_rgb[2], 1.0))
    else:
        setattr(target, attr_name, tuple(linear_rgb))
    return True


def _resolve_mtoon1_target(material: Any) -> Any | None:
    """Return the MToon 1.0 property holder (nested vrmc_materials_mtoon or flat mtoon1)."""
    ext = getattr(material, "vrm_addon_extension", None)
    if ext is None:
        return None
    mtoon1 = getattr(ext, "mtoon1", None)
    if mtoon1 is None:
        return None
    nested = getattr(getattr(mtoon1, "extensions", None), "vrmc_materials_mtoon", None)
    if nested is not None:
        return nested
    return mtoon1


def _configure_mtoon1(
    mtoon_target: Any,
    preset: CategoryShaderPreset,
    palette: VNPaletteConfig,
) -> dict[str, Any]:
    """Configure VRM MToon 1.0 outline, rim, and cel-shading properties."""
    outline_linear = hex_to_linear_rgb(preset.outline_hex)
    rim_linear = hex_to_linear_rgb(palette.rim_color)
    effective_rim_strength = palette.rim_strength * preset.rim_scale
    scaled_rim_linear = tuple(min(1.0, max(0.0, c * effective_rim_strength)) for c in rim_linear)

    if hasattr(mtoon_target, "outline_width_mode"):
        mtoon_target.outline_width_mode = preset.outline_width_mode
    if hasattr(mtoon_target, "outline_width_factor"):
        mtoon_target.outline_width_factor = preset.outline_width
    _assign_color_attribute(mtoon_target, "outline_color_factor", outline_linear)

    _assign_color_attribute(mtoon_target, "parametric_rim_color_factor", scaled_rim_linear)
    if hasattr(mtoon_target, "parametric_rim_fresnel_power_factor"):
        mtoon_target.parametric_rim_fresnel_power_factor = preset.rim_fresnel_power
    if hasattr(mtoon_target, "parametric_rim_lift_factor"):
        mtoon_target.parametric_rim_lift_factor = preset.rim_lift
    if hasattr(mtoon_target, "shading_shift_factor"):
        mtoon_target.shading_shift_factor = preset.shading_shift
    if hasattr(mtoon_target, "shading_toony_factor"):
        mtoon_target.shading_toony_factor = preset.shading_toony

    return {
        "outline_width_mode": preset.outline_width_mode,
        "outline_width_factor": preset.outline_width,
        "outline_color_linear": list(outline_linear),
        "parametric_rim_color_linear": list(scaled_rim_linear),
        "parametric_rim_fresnel_power_factor": preset.rim_fresnel_power,
        "parametric_rim_lift_factor": preset.rim_lift,
        "shading_shift_factor": preset.shading_shift,
        "shading_toony_factor": preset.shading_toony,
    }


def _get_socket(inputs: Any, name: str) -> Any | None:
    """Safely look up a Blender node input socket by name."""
    if inputs is None:
        return None
    if hasattr(inputs, "get"):
        return inputs.get(name)
    try:
        return inputs[name]
    except (KeyError, IndexError, TypeError):
        return None


def _set_color_socket(socket: Any, linear_rgb: tuple[float, float, float]) -> None:
    """Assign an RGB or RGBA color to a shader node socket matching its default_value length."""
    current = getattr(socket, "default_value", None)
    if isinstance(current, (tuple, list)) and len(current) == 3:
        socket.default_value = (linear_rgb[0], linear_rgb[1], linear_rgb[2])
    else:
        socket.default_value = (linear_rgb[0], linear_rgb[1], linear_rgb[2], 1.0)


def _configure_principled_fallback(
    material: Any,
    preset: CategoryShaderPreset,
    palette: VNPaletteConfig,
) -> dict[str, Any] | None:
    """Kill plastic specular on Principled BSDF nodes and apply subtle VN rim tint."""
    if not getattr(material, "use_nodes", False):
        return None
    node_tree = getattr(material, "node_tree", None)
    if node_tree is None:
        return None

    nodes = list(getattr(node_tree, "nodes", ()) or ())
    principled_nodes = [
        n
        for n in nodes
        if getattr(n, "type", None) == "BSDF_PRINCIPLED"
        or getattr(n, "bl_idname", None) == "ShaderNodeBsdfPrincipled"
    ]
    if not principled_nodes:
        return None

    rim_linear = hex_to_linear_rgb(palette.rim_color)
    sheen_linear = hex_to_linear_rgb(palette.hair_sheen)
    effective_rim_strength = palette.rim_strength * preset.rim_scale
    emission_strength = round(min(0.25, max(0.0, effective_rim_strength * 0.08)), 4)

    summary_info: dict[str, Any] = {}
    for node in principled_nodes:
        inputs = getattr(node, "inputs", None)

        rough_sock = _get_socket(inputs, "Roughness")
        if rough_sock is not None:
            current_r = float(getattr(rough_sock, "default_value", 0.5))
            new_r = max(current_r, preset.min_roughness)
            rough_sock.default_value = new_r
            summary_info["roughness"] = new_r

        spec_val_applied: float | None = None
        for spec_name in ("Specular IOR Level", "Specular"):
            spec_sock = _get_socket(inputs, spec_name)
            if spec_sock is not None:
                current_s = float(getattr(spec_sock, "default_value", 0.5))
                new_s = min(current_s, preset.max_specular)
                spec_sock.default_value = new_s
                spec_val_applied = new_s
        if spec_val_applied is not None:
            summary_info["specular_ior_level"] = spec_val_applied

        metal_sock = _get_socket(inputs, "Metallic")
        if metal_sock is not None:
            metal_sock.default_value = 0.0
            summary_info["metallic"] = 0.0

        for coat_name in ("Coat Weight", "Clearcoat"):
            coat_sock = _get_socket(inputs, coat_name)
            if coat_sock is not None:
                coat_sock.default_value = 0.0

        if preset.category == "hair":
            sheen_weight = _get_socket(inputs, "Sheen Weight") or _get_socket(inputs, "Sheen")
            if sheen_weight is not None:
                sheen_weight.default_value = 0.25
            sheen_tint = _get_socket(inputs, "Sheen Tint")
            if sheen_tint is not None and not getattr(sheen_tint, "is_linked", False):
                if isinstance(getattr(sheen_tint, "default_value", None), (tuple, list)):
                    _set_color_socket(sheen_tint, sheen_linear)

        emiss_color_sock = _get_socket(inputs, "Emission Color") or _get_socket(inputs, "Emission")
        emiss_strength_sock = _get_socket(inputs, "Emission Strength")
        if emiss_color_sock is not None and not getattr(emiss_color_sock, "is_linked", False):
            _set_color_socket(emiss_color_sock, rim_linear)
            summary_info["emission_rim_color_linear"] = list(rim_linear)
        if emiss_strength_sock is not None and not getattr(emiss_strength_sock, "is_linked", False):
            emiss_strength_sock.default_value = emission_strength
            summary_info["emission_strength"] = emission_strength

    return summary_info


def validate_no_black_outlines(materials: Sequence[Any]) -> None:
    """Verify no processed material carries a pitch-black `#000000` outline."""
    offenders: list[str] = []
    for mat in materials:
        if mat is None:
            continue
        mat_name = str(getattr(mat, "name", "<unnamed>"))
        mtoon_target = _resolve_mtoon1_target(mat)
        if mtoon_target is not None and hasattr(mtoon_target, "outline_color_factor"):
            col = getattr(mtoon_target, "outline_color_factor")
            if isinstance(col, (tuple, list)) and is_pure_black_rgb(col):
                offenders.append(f"{mat_name} (MToon outline_color_factor)")

        try:
            custom_outline = mat["vn_outline_color"]
        except (KeyError, TypeError):
            custom_outline = None
        if isinstance(custom_outline, str):
            try:
                validate_non_black_outline(custom_outline, mat_name)
            except ValueError:
                offenders.append(f"{mat_name} (vn_outline_color={custom_outline})")

    if offenders:
        raise ValueError(
            "Pure black (#000000) outlines detected after VN material pass: " + ", ".join(offenders)
        )


def apply_vn_materials(
    bpy_module: Any = None,
    *,
    palette: VNPaletteConfig | None = None,
) -> dict[str, Any]:
    """Classify all scene materials and standardize MToon 1.0 + Principled BSDF VN shading."""
    bpy_mod = _resolve_bpy(bpy_module)
    validated_palette = validate_palette(palette or VNPaletteConfig())
    presets = build_category_presets(validated_palette)

    materials = [
        m for m in (getattr(getattr(bpy_mod, "data", None), "materials", ()) or ()) if m is not None
    ]
    processed_records: list[dict[str, Any]] = []
    counts_by_category: dict[str, int] = {cat: 0 for cat in presets}

    for mat in materials:
        mat_name = str(getattr(mat, "name", "<unnamed_material>"))
        category = classify_material(mat_name)
        preset = presets[category]
        counts_by_category[category] = counts_by_category.get(category, 0) + 1

        mtoon_target = _resolve_mtoon1_target(mat)
        mtoon_info: dict[str, Any] | None = None
        if mtoon_target is not None:
            mtoon_info = _configure_mtoon1(mtoon_target, preset, validated_palette)

        principled_info = _configure_principled_fallback(mat, preset, validated_palette)

        # Store standardized VN metadata as custom properties for glTF/downstream export.
        effective_rim = round(validated_palette.rim_strength * preset.rim_scale, 4)
        try:
            mat["vn_category"] = category
            mat["vn_outline_color"] = preset.outline_hex
            mat["vn_outline_width"] = preset.outline_width
            mat["vn_rim_color"] = validated_palette.rim_color
            mat["vn_rim_strength"] = effective_rim
            if category == "hair":
                mat["vn_hair_sheen_color"] = validated_palette.hair_sheen
        except TypeError:
            pass

        processed_records.append(
            {
                "name": mat_name,
                "category": category,
                "outline_color": preset.outline_hex,
                "outline_width": preset.outline_width,
                "rim_color": validated_palette.rim_color,
                "rim_strength": effective_rim,
                "mtoon1_configured": mtoon_info is not None,
                "principled_configured": principled_info is not None,
                "mtoon1": mtoon_info,
                "principled": principled_info,
            }
        )

    validate_no_black_outlines(materials)

    return {
        "material_count": len(processed_records),
        "counts_by_category": counts_by_category,
        "palette": {
            "hair_outline": validated_palette.hair_outline,
            "hair_sheen": validated_palette.hair_sheen,
            "dress_outline": validated_palette.dress_outline,
            "skin_outline": validated_palette.skin_outline,
            "rim_color": validated_palette.rim_color,
            "rim_strength": validated_palette.rim_strength,
        },
        "no_black_outlines_verified": True,
        "materials": processed_records,
    }


def export_model(output_path: str | Path, bpy_module: Any = None) -> dict[str, Any]:
    """Export the processed avatar to .vrm (if VRM add-on exporter exists) or .glb/.gltf."""
    bpy_mod = _resolve_bpy(bpy_module)
    dest = Path(output_path)
    ext = dest.suffix.lower()

    if ext not in SUPPORTED_OUTPUT_EXTENSIONS:
        supported = ", ".join(sorted(SUPPORTED_OUTPUT_EXTENSIONS))
        raise ValueError(f"Unsupported output extension '{ext}'. Supported: {supported}")

    dest.parent.mkdir(parents=True, exist_ok=True)
    export_scene = getattr(getattr(bpy_mod, "ops", None), "export_scene", None)
    if export_scene is None:
        raise RuntimeError("bpy.ops.export_scene is unavailable.")

    def _call_gltf(target_path: Path, export_format: str) -> str:
        gltf_op = getattr(export_scene, "gltf", None)
        if not callable(gltf_op):
            raise RuntimeError("bpy.ops.export_scene.gltf is unavailable.")
        try:
            gltf_op(filepath=str(target_path), export_format=export_format, export_extras=True)
        except TypeError:
            gltf_op(filepath=str(target_path))
        return "export_scene.gltf"

    if ext == ".vrm":
        vrm_op = getattr(export_scene, "vrm", None)
        if callable(vrm_op):
            try:
                vrm_op(filepath=str(dest))
                return {
                    "requested_output": str(dest),
                    "actual_output": str(dest),
                    "exporter_used": "export_scene.vrm",
                    "fallback_to_glb": False,
                }
            except (AttributeError, RuntimeError):
                pass
        glb_dest = dest.with_suffix(".glb")
        exporter = _call_gltf(glb_dest, "GLB")
        return {
            "requested_output": str(dest),
            "actual_output": str(glb_dest),
            "exporter_used": exporter,
            "fallback_to_glb": True,
        }

    fmt = "GLB" if ext == ".glb" else "GLTF_SEPARATE"
    exporter = _call_gltf(dest, fmt)
    return {
        "requested_output": str(dest),
        "actual_output": str(dest),
        "exporter_used": exporter,
        "fallback_to_glb": False,
    }


def run_vn_look_pipeline(
    input_path: str | Path,
    output_path: str | Path,
    *,
    palette: VNPaletteConfig | None = None,
    face_mesh_name: str | None = None,
    bpy_module: Any = None,
    validate_exists: bool = True,
) -> dict[str, Any]:
    """Execute the full headless Mature Visual Novel Blender post-production pipeline."""
    validated_palette = validate_palette(palette or VNPaletteConfig())

    importer_used = import_model(
        input_path,
        bpy_module=bpy_module,
        clear_existing=True,
        validate_exists=validate_exists,
    )
    normal_transfer = apply_anime_face_normal_transfer(
        bpy_module=bpy_module,
        face_mesh_name=face_mesh_name,
        apply_modifier=True,
    )
    materials_summary = apply_vn_materials(
        bpy_module=bpy_module,
        palette=validated_palette,
    )
    export_summary = export_model(output_path, bpy_module=bpy_module)

    return {
        "status": "ok",
        "input_file": str(input_path),
        "importer_used": importer_used,
        "face_normal_transfer": normal_transfer,
        "materials": materials_summary,
        "export": export_summary,
    }


def format_summary_json(summary: Mapping[str, Any]) -> str:
    """Serialize the VN pipeline modification summary to formatted JSON."""
    return json.dumps(summary, indent=2, ensure_ascii=False)


def main(argv: Sequence[str] | None = None, bpy_module: Any = None) -> int:
    """CLI entrypoint for headless Blender and mocked Python execution."""
    args = parse_args(argv)
    palette = VNPaletteConfig(
        hair_outline=args.hair_outline,
        hair_sheen=args.hair_sheen,
        dress_outline=args.dress_outline,
        skin_outline=args.skin_outline,
        rim_color=args.rim_color,
        rim_strength=args.rim_strength,
    )
    summary = run_vn_look_pipeline(
        args.input,
        args.output,
        palette=palette,
        face_mesh_name=args.face_mesh,
        bpy_module=bpy_module,
    )
    print(format_summary_json(summary))
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
