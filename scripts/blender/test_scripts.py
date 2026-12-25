#!/usr/bin/env python3
"""Mock-bpy unit test suite for the headless Blender VTuber pipeline.

Runs cleanly without Blender installed via:
    python3 -m unittest discover -s scripts/blender -v
    python3 -m unittest discover scripts/blender
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Iterable, Sequence

# Ensure scripts/blender is importable regardless of working directory or discovery mode.
SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import apply_vn_look  # noqa: E402
import inspect_vrm  # noqa: E402


# ---------------------------------------------------------------------------
# Realistic Mock mathutils & Blender (bpy) Object Hierarchy
# ---------------------------------------------------------------------------


class FakeVector:
    """Minimal mathutils.Vector substitute supporting indexing and arithmetic."""

    def __init__(self, coords: Sequence[float]) -> None:
        self._coords = (float(coords[0]), float(coords[1]), float(coords[2]))

    def __getitem__(self, idx: int) -> float:
        return self._coords[idx]

    def __len__(self) -> int:
        return 3

    def __iter__(self):
        return iter(self._coords)

    def __repr__(self) -> str:
        return f"FakeVector({self._coords!r})"


class FakeMatrix:
    """Minimal 4x4 mathutils.Matrix substitute supporting `@` point transforms."""

    def __init__(self, rows: Sequence[Sequence[float]] | None = None) -> None:
        if rows is None:
            self._rows = (
                (1.0, 0.0, 0.0, 0.0),
                (0.0, 1.0, 0.0, 0.0),
                (0.0, 0.0, 1.0, 0.0),
                (0.0, 0.0, 0.0, 1.0),
            )
        else:
            self._rows = tuple(tuple(float(v) for v in row) for row in rows)

    @classmethod
    def translation(cls, tx: float, ty: float, tz: float) -> "FakeMatrix":
        return cls(
            (
                (1.0, 0.0, 0.0, tx),
                (0.0, 1.0, 0.0, ty),
                (0.0, 0.0, 1.0, tz),
                (0.0, 0.0, 0.0, 1.0),
            )
        )

    def __iter__(self):
        return iter(self._rows)

    def __matmul__(self, point: Sequence[float]) -> FakeVector:
        x, y, z = float(point[0]), float(point[1]), float(point[2])
        r = self._rows
        return FakeVector(
            (
                r[0][0] * x + r[0][1] * y + r[0][2] * z + r[0][3],
                r[1][0] * x + r[1][1] * y + r[1][2] * z + r[1][3],
                r[2][0] * x + r[2][1] * y + r[2][2] * z + r[2][3],
            )
        )


class FakePolygon:
    """Fake Blender MeshPolygon."""

    def __init__(self, vertex_count: int = 3, use_smooth: bool = False) -> None:
        self.vertices = tuple(range(vertex_count))
        self.loop_total = vertex_count
        self.use_smooth = use_smooth


class FakeVertex:
    """Fake Blender MeshVertex."""

    def __init__(self, x: float, y: float, z: float) -> None:
        self.co = FakeVector((x, y, z))


class FakeShapeKeyBlock:
    """Fake Blender ShapeKey entry."""

    def __init__(self, name: str, value: float = 0.0) -> None:
        self.name = name
        self.value = value


class FakeShapeKeys:
    """Fake Blender Key container holding key_blocks."""

    def __init__(self, names: Iterable[str]) -> None:
        self.key_blocks = [FakeShapeKeyBlock(n) for n in names]


class FakeModifier:
    """Fake Blender Object Modifier (supporting DATA_TRANSFER attributes)."""

    def __init__(self, name: str, mod_type: str) -> None:
        self.name = name
        self.type = mod_type
        self.object: Any = None
        self.use_loop_data: bool = False
        self.data_types_loops: set[str] = set()
        self.loop_mapping: str = ""
        self.vertex_group: str = ""
        self.mix_mode: str = "REPLACE"
        self.mix_factor: float = 1.0


class FakeModifiers(list):
    """Fake Blender Object.modifiers collection."""

    def new(self, name: str, type: str) -> FakeModifier:  # noqa: A002
        mod = FakeModifier(name=name, mod_type=type)
        self.append(mod)
        return mod

    def remove(self, mod: FakeModifier) -> None:
        super().remove(mod)

    def get(self, name: str) -> FakeModifier | None:
        for mod in self:
            if mod.name == name:
                return mod
        return None


class FakeVertexGroup:
    """Fake Blender VertexGroup."""

    def __init__(self, name: str) -> None:
        self.name = name


class FakeNodeInput:
    """Fake Blender ShaderNode input socket."""

    def __init__(self, name: str, default_value: Any, is_linked: bool = False) -> None:
        self.name = name
        self.default_value = default_value
        self.is_linked = is_linked


class FakeNodeInputs(dict):
    """Dict-like socket collection matching Blender's node.inputs."""

    def __init__(self, sockets: Iterable[FakeNodeInput]) -> None:
        super().__init__({s.name: s for s in sockets})


class FakePrincipledNode:
    """Fake Blender ShaderNodeBsdfPrincipled."""

    def __init__(
        self,
        *,
        roughness: float = 0.25,
        specular: float = 0.5,
        metallic: float = 0.3,
        coat_weight: float = 0.2,
        emission_linked: bool = False,
    ) -> None:
        self.name = "Principled BSDF"
        self.type = "BSDF_PRINCIPLED"
        self.bl_idname = "ShaderNodeBsdfPrincipled"
        self.inputs = FakeNodeInputs(
            [
                FakeNodeInput("Base Color", (0.8, 0.8, 0.8, 1.0)),
                FakeNodeInput("Metallic", metallic),
                FakeNodeInput("Roughness", roughness),
                FakeNodeInput("Specular IOR Level", specular),
                FakeNodeInput("Coat Weight", coat_weight),
                FakeNodeInput("Sheen Weight", 0.0),
                FakeNodeInput("Sheen Tint", (1.0, 1.0, 1.0, 1.0)),
                FakeNodeInput("Emission Color", (0.0, 0.0, 0.0, 1.0), is_linked=emission_linked),
                FakeNodeInput("Emission Strength", 0.0, is_linked=emission_linked),
            ]
        )


class FakeNodeTree:
    """Fake Blender material NodeTree."""

    def __init__(self, nodes: Iterable[Any]) -> None:
        self.nodes = list(nodes)
        self.links: list[Any] = []


class FakeMToon1Properties:
    """Fake VRM MToon 1.0 shader properties."""

    def __init__(self) -> None:
        self.enabled = True
        self.outline_width_mode = "worldCoordinates"
        self.outline_width_factor = 0.005
        self.outline_color_factor = (0.0, 0.0, 0.0)
        self.parametric_rim_color_factor = (0.0, 0.0, 0.0)
        self.parametric_rim_fresnel_power_factor = 1.0
        self.parametric_rim_lift_factor = 0.0
        self.shading_shift_factor = 0.0
        self.shading_toony_factor = 0.9


class FakeMaterial:
    """Fake Blender Material supporting custom ID properties, Principled BSDF, and MToon 1.0."""

    def __init__(
        self,
        name: str,
        *,
        with_mtoon1: bool = True,
        nested_mtoon1: bool = False,
        with_principled: bool = True,
        roughness: float = 0.25,
        specular: float = 0.5,
        metallic: float = 0.3,
    ) -> None:
        self.name = name
        self._custom_props: dict[str, Any] = {}
        self.use_nodes = with_principled
        self.node_tree = (
            FakeNodeTree([FakePrincipledNode(roughness=roughness, specular=specular, metallic=metallic)])
            if with_principled
            else None
        )
        if with_mtoon1:
            props = FakeMToon1Properties()
            if nested_mtoon1:
                mtoon1 = SimpleNamespace(
                    enabled=True,
                    extensions=SimpleNamespace(vrmc_materials_mtoon=props),
                )
            else:
                mtoon1 = props
            self.vrm_addon_extension = SimpleNamespace(mtoon1=mtoon1)
        else:
            self.vrm_addon_extension = None

    def __getitem__(self, key: str) -> Any:
        return self._custom_props[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self._custom_props[key] = value

    def get(self, key: str, default: Any = None) -> Any:
        return self._custom_props.get(key, default)


class FakeMeshData:
    """Fake Blender Mesh datablock."""

    def __init__(
        self,
        name: str,
        *,
        polygons: Sequence[FakePolygon] = (),
        vertices: Sequence[FakeVertex] = (),
        materials: Sequence[FakeMaterial] = (),
        shape_key_names: Sequence[str] = (),
    ) -> None:
        self.name = name
        self.polygons = list(polygons)
        self.vertices = list(vertices)
        self.materials = list(materials)
        self.shape_keys = FakeShapeKeys(shape_key_names) if shape_key_names else None
        self.use_auto_smooth = False
        self.loop_triangles: list[Any] = []
        self.users = 1


class FakeBone:
    """Fake Blender Bone."""

    def __init__(self, name: str) -> None:
        self.name = name


class FakeArmatureData:
    """Fake Blender Armature datablock with optional VRM SpringBone metadata."""

    def __init__(
        self,
        name: str,
        bone_names: Sequence[str],
        *,
        vrm_addon_extension: Any = None,
    ) -> None:
        self.name = name
        self.bones = [FakeBone(b) for b in bone_names]
        self.vrm_addon_extension = vrm_addon_extension


class FakeObject:
    """Fake Blender Object (MESH, ARMATURE, EMPTY)."""

    def __init__(
        self,
        name: str,
        obj_type: str,
        data: Any = None,
        *,
        bound_box: Sequence[Sequence[float]] | None = None,
        matrix_world: FakeMatrix | None = None,
        location: Sequence[float] = (0.0, 0.0, 0.0),
        vertex_group_names: Sequence[str] = (),
        parent_bone: str = "",
    ) -> None:
        self.name = name
        self.type = obj_type
        self.data = data
        self.bound_box = list(bound_box) if bound_box is not None else []
        self.matrix_world = matrix_world or FakeMatrix()
        self.location = FakeVector(location)
        self.modifiers = FakeModifiers()
        self.vertex_groups = [FakeVertexGroup(vg) for vg in vertex_group_names]
        self.parent_bone = parent_bone
        self.selected = False
        self.hide_viewport = False
        self.hide_render = False

    def select_set(self, state: bool) -> None:
        self.selected = bool(state)


class FakeDataCollection(list):
    """Fake bpy.data.<collection> supporting remove(item, do_unlink=True)."""

    def remove(self, item: Any, do_unlink: bool = True) -> None:  # noqa: ARG002
        if item in self:
            if hasattr(item, "data") and hasattr(item.data, "users"):
                item.data.users = max(0, item.data.users - 1)
            super().remove(item)


class FakeBpy:
    """Realistic mock bpy module recording operator invocations and managing scene state."""

    def __init__(
        self,
        *,
        has_vrm_importer: bool = True,
        has_vrm_exporter: bool = True,
        on_import: Callable[["FakeBpy", str], None] | None = None,
    ) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.applied_modifiers: list[dict[str, Any]] = []
        self.created_proxies: list[FakeObject] = []
        self._on_import = on_import

        self.data = SimpleNamespace(
            objects=FakeDataCollection(),
            meshes=FakeDataCollection(),
            materials=FakeDataCollection(),
            armatures=FakeDataCollection(),
        )
        self._view_layer_objects = SimpleNamespace(active=None)
        self.context = SimpleNamespace(
            active_object=None,
            view_layer=SimpleNamespace(objects=self._view_layer_objects),
            scene=SimpleNamespace(objects=self.data.objects),
        )

        # Build ops namespaces
        import_scene = SimpleNamespace(
            gltf=self._op_import_gltf,
            fbx=self._op_import_fbx,
        )
        if has_vrm_importer:
            import_scene.vrm = self._op_import_vrm
        else:
            import_scene.vrm = self._op_missing_vrm_importer

        export_scene = SimpleNamespace(
            gltf=self._op_export_gltf,
        )
        if has_vrm_exporter:
            export_scene.vrm = self._op_export_vrm
        else:
            export_scene.vrm = self._op_missing_vrm_exporter

        self.ops = SimpleNamespace(
            wm=SimpleNamespace(read_factory_settings=self._op_read_factory_settings),
            import_scene=import_scene,
            export_scene=export_scene,
            mesh=SimpleNamespace(primitive_uv_sphere_add=self._op_primitive_uv_sphere_add),
            object=SimpleNamespace(
                select_all=self._op_select_all,
                shade_smooth=self._op_shade_smooth,
                modifier_apply=self._op_modifier_apply,
            ),
        )

    def add_object(self, obj: FakeObject) -> FakeObject:
        self.data.objects.append(obj)
        if obj.type == "MESH" and obj.data is not None:
            if obj.data not in self.data.meshes:
                self.data.meshes.append(obj.data)
            for mat in getattr(obj.data, "materials", ()):
                if mat is not None and mat not in self.data.materials:
                    self.data.materials.append(mat)
        elif obj.type == "ARMATURE" and obj.data is not None:
            if obj.data not in self.data.armatures:
                self.data.armatures.append(obj.data)
        return obj

    def _op_read_factory_settings(self, use_empty: bool = True) -> set[str]:
        self.calls.append(("wm.read_factory_settings", {"use_empty": use_empty}))
        self.data.objects.clear()
        self.data.meshes.clear()
        self.data.materials.clear()
        self.data.armatures.clear()
        self.context.active_object = None
        self.context.view_layer.objects.active = None
        return {"FINISHED"}

    def _op_import_vrm(self, filepath: str) -> set[str]:
        self.calls.append(("import_scene.vrm", {"filepath": filepath}))
        if self._on_import is not None:
            self._on_import(self, filepath)
        return {"FINISHED"}

    def _op_missing_vrm_importer(self, filepath: str) -> set[str]:  # noqa: ARG002
        raise AttributeError('Calling operator "bpy.ops.import_scene.vrm" error, could not be found')

    def _op_import_gltf(self, filepath: str) -> set[str]:
        self.calls.append(("import_scene.gltf", {"filepath": filepath}))
        if self._on_import is not None:
            self._on_import(self, filepath)
        return {"FINISHED"}

    def _op_import_fbx(self, filepath: str) -> set[str]:
        self.calls.append(("import_scene.fbx", {"filepath": filepath}))
        if self._on_import is not None:
            self._on_import(self, filepath)
        return {"FINISHED"}

    def _op_export_vrm(self, filepath: str) -> set[str]:
        self.calls.append(("export_scene.vrm", {"filepath": filepath}))
        Path(filepath).write_bytes(b"MOCK_VRM_BINARY")
        return {"FINISHED"}

    def _op_missing_vrm_exporter(self, filepath: str) -> set[str]:  # noqa: ARG002
        raise AttributeError('Calling operator "bpy.ops.export_scene.vrm" error, could not be found')

    def _op_export_gltf(self, filepath: str, **kwargs: Any) -> set[str]:
        self.calls.append(("export_scene.gltf", {"filepath": filepath, **kwargs}))
        Path(filepath).write_bytes(b"MOCK_GLB_BINARY")
        return {"FINISHED"}

    def _op_primitive_uv_sphere_add(
        self,
        segments: int = 32,
        ring_count: int = 16,
        radius: float = 1.0,
        location: Sequence[float] = (0.0, 0.0, 0.0),
    ) -> set[str]:
        self.calls.append(
            (
                "mesh.primitive_uv_sphere_add",
                {
                    "segments": segments,
                    "ring_count": ring_count,
                    "radius": radius,
                    "location": tuple(location),
                },
            )
        )
        sphere_mesh = FakeMeshData(
            "Sphere",
            polygons=[FakePolygon(4, use_smooth=False) for _ in range(12)],
            vertices=[FakeVertex(0.0, 0.0, 0.0)],
        )
        sphere_obj = FakeObject("Sphere", "MESH", sphere_mesh, location=location)
        self.add_object(sphere_obj)
        self.context.active_object = sphere_obj
        self.context.view_layer.objects.active = sphere_obj
        self.created_proxies.append(sphere_obj)
        return {"FINISHED"}

    def _op_select_all(self, action: str = "DESELECT") -> set[str]:
        self.calls.append(("object.select_all", {"action": action}))
        for obj in self.data.objects:
            obj.select_set(action == "SELECT")
        return {"FINISHED"}

    def _op_shade_smooth(self) -> set[str]:
        self.calls.append(("object.shade_smooth", {}))
        active = self.context.active_object
        if active is not None and getattr(active, "data", None) is not None:
            for poly in getattr(active.data, "polygons", ()):
                poly.use_smooth = True
        return {"FINISHED"}

    def _op_modifier_apply(self, modifier: str) -> set[str]:
        self.calls.append(("object.modifier_apply", {"modifier": modifier}))
        active = self.context.view_layer.objects.active or self.context.active_object
        if active is None:
            raise RuntimeError("No active object for modifier_apply")
        mod = active.modifiers.get(modifier)
        if mod is None:
            raise RuntimeError(f"Modifier '{modifier}' not found on '{active.name}'")
        self.applied_modifiers.append(
            {
                "object_name": active.name,
                "modifier_name": mod.name,
                "type": mod.type,
                "target_object": getattr(mod.object, "name", None),
                "use_loop_data": mod.use_loop_data,
                "data_types_loops": set(mod.data_types_loops),
                "loop_mapping": mod.loop_mapping,
                "vertex_group": mod.vertex_group,
            }
        )
        active.modifiers.remove(mod)
        return {"FINISHED"}


# ---------------------------------------------------------------------------
# Fixtures for Realistic Mature VN VTuber Avatar Scenes
# ---------------------------------------------------------------------------


VROID_CORE_BONES: tuple[str, ...] = (
    "J_Bip_C_Hips",
    "J_Bip_C_Spine",
    "J_Bip_C_Chest",
    "J_Bip_C_UpperChest",
    "J_Bip_C_Neck",
    "J_Bip_C_Head",
    "J_Bip_L_Shoulder",
    "J_Bip_L_UpperArm",
    "J_Bip_L_LowerArm",
    "J_Bip_L_Hand",
    "J_Bip_R_Shoulder",
    "J_Bip_R_UpperArm",
    "J_Bip_R_LowerArm",
    "J_Bip_R_Hand",
    "J_Bip_L_UpperLeg",
    "J_Bip_L_LowerLeg",
    "J_Bip_L_Foot",
    "J_Bip_R_UpperLeg",
    "J_Bip_R_LowerLeg",
    "J_Bip_R_Foot",
    "J_Adj_L_FaceEye",
    "J_Adj_R_FaceEye",
    "J_Sec_HairBack_01",
    "J_Sec_TulleAccessory_R_01",
)


def make_box_corners(
    x0: float, y0: float, z0: float, x1: float, y1: float, z1: float
) -> list[tuple[float, float, float]]:
    return [
        (x0, y0, z0),
        (x0, y0, z1),
        (x0, y1, z0),
        (x0, y1, z1),
        (x1, y0, z0),
        (x1, y0, z1),
        (x1, y1, z0),
        (x1, y1, z1),
    ]


def build_spring_bone1_ext(
    collider_bones: Sequence[str],
    springs: Sequence[tuple[str, Sequence[str], int]],
) -> Any:
    """Create a realistic VRM 1.0 spring_bone1 metadata mock."""
    collider_objs = [
        SimpleNamespace(
            name=f"{bone}_Collider",
            shape_type="Sphere",
            node=SimpleNamespace(bone_name=bone),
            bpy_object=SimpleNamespace(name=f"{bone}_Collider"),
        )
        for bone in collider_bones
    ]
    spring_objs = [
        SimpleNamespace(
            vrm_name=sname,
            joints=[SimpleNamespace(node=SimpleNamespace(bone_name=j)) for j in joints],
            collider_groups=[SimpleNamespace(name=f"cg_{i}") for i in range(cg_count)],
        )
        for sname, joints, cg_count in springs
    ]
    return SimpleNamespace(
        spring_bone1=SimpleNamespace(
            colliders=collider_objs,
            springs=spring_objs,
            collider_groups=[SimpleNamespace(vrm_name="HairAntiClip")],
        )
    )


def populate_vn_avatar_scene(
    fake_bpy: FakeBpy,
    *,
    collider_bones: Sequence[str] = (
        "J_Bip_C_Head",
        "J_Bip_C_Neck",
        "J_Bip_C_Chest",
        "J_Bip_C_UpperChest",
        "J_Bip_L_Shoulder",
        "J_Bip_R_Shoulder",
    ),
    include_all_arkit: bool = True,
    nested_mtoon1: bool = False,
) -> None:
    """Populate a FakeBpy scene with a Mature VN avatar (Armature + Face/Hair/Dress/Lace/Eye meshes)."""
    mat_face = FakeMaterial("N00_000_00_Face_00_SKIN", with_mtoon1=True, nested_mtoon1=nested_mtoon1)
    mat_eye = FakeMaterial("N00_000_00_EyeIris_00_EYE", with_mtoon1=True, nested_mtoon1=nested_mtoon1)
    mat_hair = FakeMaterial("N00_000_00_HairBack_00_HAIR", with_mtoon1=True, nested_mtoon1=nested_mtoon1)
    mat_dress = FakeMaterial("White_Concert_Gown_Dress", with_mtoon1=True, nested_mtoon1=nested_mtoon1)
    mat_tulle = FakeMaterial("Right_Tulle_Lace_Headband", with_mtoon1=False, with_principled=True)
    mat_prop = FakeMaterial("Stage_Brooch_Trim", with_mtoon1=True, nested_mtoon1=nested_mtoon1)

    shape_keys: list[str] = ["Basis"]
    if include_all_arkit:
        shape_keys.extend(inspect_vrm.ARKIT_52_BLENDSHAPES)
    else:
        shape_keys.extend(["eyeBlinkLeft", "eyeBlinkRight", "jawOpen", "mouthSmileLeft"])
    shape_keys.extend(["A", "I", "U", "E", "O", "Blink", "Blink_L", "Blink_R", "Joy", "Sorrow", "Fun"])

    # Face mesh: 200 quads -> 400 tris
    face_mesh = FakeMeshData(
        "Face",
        polygons=[FakePolygon(4) for _ in range(200)],
        vertices=[FakeVertex(0.0, -0.05, 1.55) for _ in range(240)],
        materials=[mat_face, mat_eye],
        shape_key_names=shape_keys,
    )
    face_obj = FakeObject(
        "Face",
        "MESH",
        face_mesh,
        bound_box=make_box_corners(-0.08, -0.10, 1.45, 0.08, 0.06, 1.67),
    )

    # Hair mesh: 500 tris + 100 quads -> 700 tris
    hair_mesh = FakeMeshData(
        "Long_BlackViolet_Hair",
        polygons=[FakePolygon(3) for _ in range(500)] + [FakePolygon(4) for _ in range(100)],
        vertices=[FakeVertex(0.0, 0.02, 1.30) for _ in range(420)],
        materials=[mat_hair],
    )
    hair_obj = FakeObject("Long_BlackViolet_Hair", "MESH", hair_mesh)

    # Dress + Tulle mesh: 1000 tris + 2 pentagons (n-gons = 6 tris) -> 1006 tris
    dress_mesh = FakeMeshData(
        "White_Formal_Dress",
        polygons=[FakePolygon(3) for _ in range(1000)] + [FakePolygon(5), FakePolygon(5)],
        vertices=[FakeVertex(0.0, 0.0, 0.90) for _ in range(600)],
        materials=[mat_dress, mat_tulle, mat_prop],
    )
    dress_obj = FakeObject("White_Formal_Dress", "MESH", dress_mesh)

    sb_ext = build_spring_bone1_ext(
        collider_bones=collider_bones,
        springs=[
            ("LongHair_Back", ["J_Sec_HairBack_01"], 1),
            ("RightTulle_Headband", ["J_Sec_TulleAccessory_R_01"], 1),
        ],
    )
    arm_data = FakeArmatureData("Armature", VROID_CORE_BONES, vrm_addon_extension=sb_ext)
    arm_obj = FakeObject("Armature", "ARMATURE", arm_data)

    for obj in (arm_obj, face_obj, hair_obj, dress_obj):
        fake_bpy.add_object(obj)


# ---------------------------------------------------------------------------
# Unit Test Cases
# ---------------------------------------------------------------------------


class TestCliAndColorUtilities(unittest.TestCase):
    """Tests module importability, CLI parsing after `--`, and hex/linear color validation."""

    def test_modules_import_cleanly_without_blender(self) -> None:
        self.assertIsNone(inspect_vrm.bpy)
        self.assertIsNone(apply_vn_look.bpy)

    def test_inspect_vrm_cli_parsing_after_double_dash(self) -> None:
        blender_argv = [
            "blender",
            "--background",
            "--python",
            "scripts/blender/inspect_vrm.py",
            "--",
            "--input",
            "assets/models/avatar.vrm",
            "--format",
            "markdown",
            "--output",
            "report.md",
        ]
        args = inspect_vrm.parse_args(blender_argv)
        self.assertEqual(args.input, "assets/models/avatar.vrm")
        self.assertEqual(args.format, "markdown")
        self.assertEqual(args.output, "report.md")
        self.assertEqual(args.polycount_budget, 70_000)

    def test_inspect_vrm_cli_defaults_without_double_dash(self) -> None:
        args = inspect_vrm.parse_args(["--input", "model.glb"])
        self.assertEqual(args.input, "model.glb")
        self.assertEqual(args.format, "json")
        self.assertIsNone(args.output)
        self.assertEqual(args.polycount_budget, 70_000)

    def test_apply_vn_look_cli_parsing_and_defaults(self) -> None:
        blender_argv = [
            "blender",
            "--background",
            "--python",
            "scripts/blender/apply_vn_look.py",
            "--",
            "--input",
            "in.vrm",
            "--output",
            "out.vrm",
        ]
        args = apply_vn_look.parse_args(blender_argv)
        self.assertEqual(args.input, "in.vrm")
        self.assertEqual(args.output, "out.vrm")
        self.assertEqual(args.hair_outline, "#1E1533")
        self.assertEqual(args.dress_outline, "#9BA8CC")
        self.assertEqual(args.rim_color, "#7A8CFF")
        self.assertIsNone(args.face_mesh)
        self.assertAlmostEqual(args.rim_strength, 0.65)

        custom = apply_vn_look.parse_args(
            [
                "--input",
                "in.fbx",
                "--output",
                "out.glb",
                "--hair-outline",
                "#241A3D",
                "--dress-outline",
                "#A2B0D4",
                "--rim-color",
                "#8899FF",
                "--face-mesh",
                "Head_Mesh",
                "--rim-strength",
                "0.8",
            ]
        )
        self.assertEqual(custom.hair_outline, "#241A3D")
        self.assertEqual(custom.dress_outline, "#A2B0D4")
        self.assertEqual(custom.rim_color, "#8899FF")
        self.assertEqual(custom.face_mesh, "Head_Mesh")
        self.assertAlmostEqual(custom.rim_strength, 0.8)

    def test_hex_color_parsing_and_srgb_to_linear(self) -> None:
        r, g, b = apply_vn_look.parse_hex_color("#1E1533")
        self.assertAlmostEqual(r, 0x1E / 255.0, places=6)
        self.assertAlmostEqual(g, 0x15 / 255.0, places=6)
        self.assertAlmostEqual(b, 0x33 / 255.0, places=6)

        # Without '#' and lowercase should also parse identically
        self.assertEqual(apply_vn_look.parse_hex_color("9ba8cc"), apply_vn_look.parse_hex_color("#9BA8CC"))

        # Verify IEC 61966-2-1 linear transfer curve (both low linear segment and gamma segment)
        self.assertAlmostEqual(apply_vn_look.srgb_to_linear_channel(0.02), 0.02 / 12.92, places=7)
        self.assertAlmostEqual(
            apply_vn_look.srgb_to_linear_channel(0.5),
            ((0.5 + 0.055) / 1.055) ** 2.4,
            places=7,
        )
        lin_rim = apply_vn_look.hex_to_linear_rgb("#7A8CFF")
        self.assertAlmostEqual(lin_rim[0], ((0x7A / 255.0 + 0.055) / 1.055) ** 2.4, places=6)
        self.assertAlmostEqual(lin_rim[2], 1.0, places=6)

    def test_invalid_hex_and_pitch_black_outline_rejected(self) -> None:
        with self.assertRaises(ValueError):
            apply_vn_look.parse_hex_color("#XYZ123")
        with self.assertRaises(ValueError):
            apply_vn_look.parse_hex_color("#123")
        with self.assertRaises(ValueError):
            apply_vn_look.validate_non_black_outline("#000000", "hair_outline")
        with self.assertRaises(ValueError):
            apply_vn_look.validate_non_black_outline("000000", "dress_outline")

        # Valid tinted dark violet is allowed
        self.assertEqual(apply_vn_look.validate_non_black_outline("#1e1533"), "#1E1533")


class TestInspectVrm(unittest.TestCase):
    """Tests geometry, humanoid rig, ARKit 52/VRM blendshapes, SpringBones, and report outputs."""

    def test_geometry_metrics_and_budget_thresholds(self) -> None:
        fake_bpy = FakeBpy()
        populate_vn_avatar_scene(fake_bpy)
        meshes = [o for o in fake_bpy.data.objects if o.type == "MESH"]

        geom = inspect_vrm.analyze_geometry(meshes, polycount_budget=70_000)
        # Face: 200 quads (400 tris), Hair: 500 tris + 100 quads (700 tris), Dress: 1000 tris + 2 pentagons (1006 tris)
        self.assertEqual(geom["mesh_count"], 3)
        self.assertEqual(geom["total_triangles"], 2106)
        self.assertEqual(geom["total_polygons"], 1802)
        self.assertEqual(geom["total_vertices"], 1260)
        self.assertEqual(geom["total_ngons"], 2)
        self.assertEqual(geom["unique_material_count"], 6)
        self.assertTrue(geom["within_budget"])
        self.assertEqual(geom["budget_status"], "within_budget")

        # Test over-budget detection
        over = inspect_vrm.analyze_geometry(meshes, polycount_budget=1500)
        self.assertFalse(over["within_budget"])
        self.assertEqual(over["budget_status"], "over_budget")

    def test_humanoid_rig_aliases_and_missing_bones(self) -> None:
        # 1. Full VRoid rig passes all 17 required core bones
        vroid_arm = FakeObject("VRoidArm", "ARMATURE", FakeArmatureData("VRoidArm", VROID_CORE_BONES))
        res_vroid = inspect_vrm.audit_humanoid_rig([vroid_arm])
        self.assertTrue(res_vroid["required"]["complete"])
        self.assertEqual(res_vroid["required"]["present_count"], 17)
        self.assertEqual(res_vroid["required"]["missing"], [])
        self.assertIn("leftEye", res_vroid["optional"]["present"])
        self.assertIn("upperChest", res_vroid["optional"]["present"])

        # 2. Mixamo + Blender .L/.R hybrid naming with intentional missing bones
        partial_bones = [
            "mixamorig:Hips",
            "mixamorig:Spine",
            "mixamorig:Spine1",
            "mixamorig:Head",
            "upper_arm.L",
            "forearm.L",
            "hand.L",
            "upper_arm.R",
            "forearm.R",
            # missing neck, rightHand, and all legs
        ]
        mix_arm = FakeObject("MixamoRig", "ARMATURE", FakeArmatureData("MixamoRig", partial_bones))
        res_partial = inspect_vrm.audit_humanoid_rig([mix_arm])
        self.assertFalse(res_partial["required"]["complete"])
        self.assertIn("neck", res_partial["required"]["missing"])
        self.assertIn("rightHand", res_partial["required"]["missing"])
        self.assertIn("leftFoot", res_partial["required"]["missing"])
        self.assertEqual(res_partial["required"]["matched_bones"]["hips"], "mixamorig:Hips")
        self.assertEqual(res_partial["required"]["matched_bones"]["leftUpperArm"], "upper_arm.L")
        self.assertEqual(res_partial["required"]["matched_bones"]["leftLowerArm"], "forearm.L")

    def test_blendshape_arkit_52_and_vrm_expression_audit(self) -> None:
        # Full ARKit 52 + VRM 0.x aliases
        full_keys = ["Basis", *inspect_vrm.ARKIT_52_BLENDSHAPES, "A", "I", "U", "E", "O", "Blink", "Blink_L", "Blink_R", "Joy", "Sorrow", "Fun", "Angry", "Surprised", "Neutral", "LookUp", "LookDown", "LookLeft", "LookRight"]
        mesh = FakeObject("Face", "MESH", FakeMeshData("Face", shape_key_names=full_keys))
        audit_full = inspect_vrm.audit_blendshapes([mesh])
        self.assertEqual(audit_full["arkit_52"]["present_count"], 52)
        self.assertEqual(audit_full["arkit_52"]["coverage_pct"], 100.0)
        self.assertEqual(audit_full["vrm_expressions"]["present_count"], 18)
        self.assertEqual(audit_full["vrm_expressions"]["coverage_pct"], 100.0)
        self.assertEqual(audit_full["vrm_expressions"]["matched"]["aa"], "A")
        self.assertEqual(audit_full["vrm_expressions"]["matched"]["happy"], "Joy")
        self.assertEqual(audit_full["vrm_expressions"]["matched"]["sad"], "Sorrow")
        self.assertEqual(audit_full["vrm_expressions"]["matched"]["relaxed"], "Fun")

        # Partial set: Basis excluded, missing ARKit & VRM keys reported
        partial_mesh = FakeObject(
            "FacePartial",
            "MESH",
            FakeMeshData("FacePartial", shape_key_names=["Basis", "jawOpen", "A", "Blink_L", "CustomBlush"]),
        )
        audit_partial = inspect_vrm.audit_blendshapes([partial_mesh])
        self.assertEqual(audit_partial["total_shape_keys"], 4)
        self.assertEqual(audit_partial["arkit_52"]["present"], ["jawOpen"])
        self.assertEqual(audit_partial["arkit_52"]["missing_count"], 51)
        self.assertIn("aa", audit_partial["vrm_expressions"]["present"])
        self.assertIn("blinkLeft", audit_partial["vrm_expressions"]["present"])
        self.assertIn("oh", audit_partial["vrm_expressions"]["missing"])
        self.assertIn("CustomBlush", audit_partial["unmatched_shape_keys"])

    def test_springbone_collider_audit_detects_missing_shoulder_and_chest_colliders(self) -> None:
        # Case A: Full colliders present -> no missing critical zones
        sb_full = build_spring_bone1_ext(
            collider_bones=(
                "J_Bip_C_Head",
                "J_Bip_C_Neck",
                "J_Bip_C_Chest",
                "J_Bip_C_UpperChest",
                "J_Bip_L_Shoulder",
                "J_Bip_R_Shoulder",
            ),
            springs=[
                ("LongHair_Back", ["J_Sec_HairBack_01"], 1),
                ("Tulle_Headband_R", ["J_Sec_Tulle_R_01"], 1),
            ],
        )
        arm_full = FakeObject("Armature", "ARMATURE", FakeArmatureData("Armature", VROID_CORE_BONES, vrm_addon_extension=sb_full))
        res_full = inspect_vrm.audit_springbones([arm_full], [arm_full])
        self.assertEqual(res_full["springbone_spec"], "vrm1")
        self.assertEqual(res_full["critical_collider_zones"]["missing"], [])
        self.assertFalse(res_full["critical_collider_zones"]["missing_chest_protection"])
        self.assertEqual(res_full["critical_collider_zones"]["missing_shoulder_colliders"], [])
        self.assertEqual(res_full["hair_chains"], ["LongHair_Back"])
        self.assertEqual(res_full["tulle_accessory_chains"], ["Tulle_Headband_R"])

        # Case B: Only head collider exists -> flags missing chest & shoulders explicitly
        sb_missing = build_spring_bone1_ext(
            collider_bones=("J_Bip_C_Head",),
            springs=[("LongHair_Back", ["J_Sec_HairBack_01"], 0)],
        )
        arm_missing = FakeObject(
            "Armature",
            "ARMATURE",
            FakeArmatureData("Armature", VROID_CORE_BONES, vrm_addon_extension=sb_missing),
        )
        res_missing = inspect_vrm.audit_springbones([arm_missing], [arm_missing])
        self.assertTrue(res_missing["critical_collider_zones"]["missing_chest_protection"])
        self.assertEqual(
            res_missing["critical_collider_zones"]["missing_shoulder_colliders"],
            ["leftShoulder", "rightShoulder"],
        )
        recs_joined = " ".join(res_missing["recommendations"]).lower()
        self.assertIn("shoulder", recs_joined)
        self.assertIn("chest", recs_joined)
        self.assertIn("tulle", recs_joined)

        # Case C: VRM 0.x secondary_animation + scene Empty collider fallback
        vrm0_ext = SimpleNamespace(
            vrm0=SimpleNamespace(
                secondary_animation=SimpleNamespace(
                    bone_groups=[
                        SimpleNamespace(
                            comment="Hair_Long",
                            bones=[SimpleNamespace(bone_name="J_Sec_HairBack_01")],
                            collider_groups=[SimpleNamespace()],
                        )
                    ],
                    collider_groups=[
                        SimpleNamespace(
                            node=SimpleNamespace(bone_name="J_Bip_C_Head"),
                            colliders=[SimpleNamespace(name="HeadCol")],
                        )
                    ],
                )
            )
        )
        arm_vrm0 = FakeObject("Arm0", "ARMATURE", FakeArmatureData("Arm0", VROID_CORE_BONES, vrm_addon_extension=vrm0_ext))
        empty_shoulder = FakeObject("Collider_Shoulder_L", "EMPTY", parent_bone="J_Bip_L_Shoulder")
        res_vrm0 = inspect_vrm.audit_springbones([arm_vrm0], [arm_vrm0, empty_shoulder])
        self.assertEqual(res_vrm0["springbone_spec"], "vrm0")
        self.assertIn("head", res_vrm0["critical_collider_zones"]["present"])
        self.assertIn("leftShoulder", res_vrm0["critical_collider_zones"]["present"])
        self.assertIn("rightShoulder", res_vrm0["critical_collider_zones"]["missing"])

    def test_vrm_importer_fallback_to_gltf_and_report_writing(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            model_file = Path(tmpdir) / "avatar.vrm"
            model_file.write_bytes(b"FAKE_VRM")
            json_out = Path(tmpdir) / "reports" / "audit.json"
            md_out = Path(tmpdir) / "reports" / "audit.md"

            fake_bpy = FakeBpy(
                has_vrm_importer=False,
                on_import=lambda b, _p: populate_vn_avatar_scene(b),
            )
            exit_code_json = inspect_vrm.main(
                ["--", "--input", str(model_file), "--format", "json", "--output", str(json_out)],
                bpy_module=fake_bpy,
            )
            self.assertEqual(exit_code_json, 0)
            self.assertTrue(json_out.is_file())
            parsed = json.loads(json_out.read_text(encoding="utf-8"))
            self.assertEqual(parsed["importer_used"], "import_scene.gltf")
            self.assertTrue(parsed["summary"]["ready_for_streaming"])
            self.assertEqual(parsed["geometry"]["total_triangles"], 2106)

            exit_code_md = inspect_vrm.main(
                ["--", "--input", str(model_file), "--format", "markdown", "--output", str(md_out)],
                bpy_module=fake_bpy,
            )
            self.assertEqual(exit_code_md, 0)
            md_text = md_out.read_text(encoding="utf-8")
            self.assertIn("# VRM Avatar Inspection Report", md_text)
            self.assertIn("## 1. Geometry & Polycount Budget", md_text)
            self.assertIn("## 4. SpringBone & Hair/Tulle Collider Audit", md_text)
            self.assertIn("`leftShoulder` | **OK**", md_text)

    def test_arkit_and_vrm_canonical_sets_and_stdout_fbx_import(self) -> None:
        self.assertEqual(len(inspect_vrm.ARKIT_52_BLENDSHAPES), 52)
        self.assertEqual(len(set(inspect_vrm.ARKIT_52_BLENDSHAPES)), 52)
        self.assertEqual(len(inspect_vrm.VRM_EXPRESSION_ALIASES), 18)

        with tempfile.TemporaryDirectory() as tmpdir:
            fbx_file = Path(tmpdir) / "avatar.fbx"
            fbx_file.write_bytes(b"FAKE_FBX")
            fake_bpy = FakeBpy(on_import=lambda b, _p: populate_vn_avatar_scene(b))

            stdout_buf = io.StringIO()
            with contextlib.redirect_stdout(stdout_buf):
                code = inspect_vrm.main(["--input", str(fbx_file)], bpy_module=fake_bpy)
            self.assertEqual(code, 0)
            report = json.loads(stdout_buf.getvalue())
            self.assertEqual(report["importer_used"], "import_scene.fbx")

            bad_file = Path(tmpdir) / "avatar.obj"
            bad_file.write_bytes(b"OBJ")
            with self.assertRaises(ValueError):
                inspect_vrm.import_model(bad_file, bpy_module=fake_bpy)


class TestApplyVnLook(unittest.TestCase):
    """Tests Anime Face Normal Transfer, VN material classification/shading, export, and main()."""

    def test_anime_face_normal_transfer_setup_apply_and_cleanup(self) -> None:
        fake_bpy = FakeBpy()
        populate_vn_avatar_scene(fake_bpy)

        result = apply_vn_look.apply_anime_face_normal_transfer(bpy_module=fake_bpy)
        self.assertTrue(result["applied"])
        self.assertEqual(result["face_mesh"], "Face")
        self.assertEqual(result["loop_mapping"], "POLYINTERP_NEAREST")
        self.assertEqual(result["data_types_loops"], ["CUSTOM_NORMAL"])
        self.assertTrue(result["proxy_removed"])

        # Bounding box center was (0.0, -0.02, 1.56), extents (0.16, 0.16, 0.22):
        # Verify proxy shifted slightly backward (+Y) and downward (-Z)
        self.assertGreater(result["proxy_center"][1], -0.02)
        self.assertLess(result["proxy_center"][2], 1.56)

        # Verify DATA_TRANSFER modifier parameters captured at apply time
        self.assertEqual(len(fake_bpy.applied_modifiers), 1)
        applied = fake_bpy.applied_modifiers[0]
        self.assertEqual(applied["object_name"], "Face")
        self.assertEqual(applied["type"], "DATA_TRANSFER")
        self.assertTrue(applied["use_loop_data"])
        self.assertEqual(applied["data_types_loops"], {"CUSTOM_NORMAL"})
        self.assertEqual(applied["loop_mapping"], "POLYINTERP_NEAREST")
        self.assertEqual(applied["target_object"], "VN_FaceNormalProxy")

        # Verify proxy sphere was smoothly shaded and then completely removed from scene
        self.assertEqual(len(fake_bpy.created_proxies), 1)
        self.assertTrue(all(p.use_smooth for p in fake_bpy.created_proxies[0].data.polygons))
        remaining_names = [o.name for o in fake_bpy.data.objects]
        self.assertNotIn("VN_FaceNormalProxy", remaining_names)

    def test_anime_face_normal_transfer_uses_vertex_group_on_shared_body_mesh(self) -> None:
        fake_bpy = FakeBpy()
        shared_mesh = FakeMeshData(
            "Body",
            polygons=[FakePolygon(4) for _ in range(10)],
            vertices=[FakeVertex(0.0, 0.0, 1.5)],
            shape_key_names=["Basis", "eyeBlinkLeft", "jawOpen"],
        )
        shared_obj = FakeObject(
            "Body",
            "MESH",
            shared_mesh,
            bound_box=make_box_corners(-0.2, -0.15, 0.0, 0.2, 0.15, 1.7),
            vertex_group_names=["Spine", "Face", "Dress"],
        )
        fake_bpy.add_object(shared_obj)

        result = apply_vn_look.apply_anime_face_normal_transfer(bpy_module=fake_bpy)
        self.assertEqual(result["face_mesh"], "Body")
        self.assertEqual(result["vertex_group"], "Face")
        self.assertEqual(fake_bpy.applied_modifiers[0]["vertex_group"], "Face")

    def test_explicit_face_mesh_and_world_matrix_bounds(self) -> None:
        fake_bpy = FakeBpy()
        custom_mesh = FakeMeshData(
            "CustomHeadGeo",
            polygons=[FakePolygon(4)],
            vertices=[FakeVertex(-0.1, -0.1, -0.1), FakeVertex(0.1, 0.1, 0.1)],
        )
        custom_obj = FakeObject(
            "CustomHeadGeo",
            "MESH",
            custom_mesh,
            matrix_world=FakeMatrix.translation(0.0, 0.0, 1.6),
        )
        fake_bpy.add_object(custom_obj)

        result = apply_vn_look.apply_anime_face_normal_transfer(
            bpy_module=fake_bpy,
            face_mesh_name="CustomHeadGeo",
        )
        self.assertEqual(result["face_mesh"], "CustomHeadGeo")
        # World center was (0, 0, 1.6), extents (0.2, 0.2, 0.2) -> shifted +0.02 Y and -0.016 Z
        self.assertAlmostEqual(result["proxy_center"][1], 0.02, places=5)
        self.assertAlmostEqual(result["proxy_center"][2], 1.584, places=5)

        with self.assertRaises(LookupError):
            apply_vn_look.apply_anime_face_normal_transfer(
                bpy_module=fake_bpy,
                face_mesh_name="NonExistentFace",
            )

    def test_material_classification_heuristics(self) -> None:
        cases = {
            "N00_000_00_HairBack_00_HAIR": "hair",
            "Long_Bangs_Mat": "hair",
            "White_Concert_Gown_Dress": "dress",
            "Opera_Gloves_Cloth": "dress",
            "Right_Tulle_Headband": "lace_accessory",
            "Hair_Headband_Lace": "lace_accessory",
            "High_Lace_Collar": "lace_accessory",
            "N00_000_00_Face_00_SKIN": "skin",
            "Neck_Body_Skin": "skin",
            "N00_000_00_EyeIris_00_EYE": "eye",
            "N00_000_00_FaceEyelash_00_EYE": "eye",
            "Stage_Brooch_Trim": "other",
        }
        for name, expected in cases.items():
            with self.subTest(material_name=name):
                self.assertEqual(apply_vn_look.classify_material(name), expected)

    def test_mtoon1_and_principled_vn_standardization(self) -> None:
        for nested in (False, True):
            with self.subTest(nested_mtoon1=nested):
                fake_bpy = FakeBpy()
                populate_vn_avatar_scene(fake_bpy, nested_mtoon1=nested)

                summary = apply_vn_look.apply_vn_materials(bpy_module=fake_bpy)
                self.assertEqual(summary["material_count"], 6)
                self.assertTrue(summary["no_black_outlines_verified"])

                mats = {m.name: m for m in fake_bpy.data.materials}

                # 1. Hair material: #1E1533 outline, #3E2B6B sheen, #7A8CFF rim scaled by 0.65
                hair_mat = mats["N00_000_00_HairBack_00_HAIR"]
                hair_mtoon = apply_vn_look._resolve_mtoon1_target(hair_mat)
                expected_hair_lin = apply_vn_look.hex_to_linear_rgb("#1E1533")
                expected_rim_lin = tuple(c * 0.65 for c in apply_vn_look.hex_to_linear_rgb("#7A8CFF"))
                for got, exp in zip(hair_mtoon.outline_color_factor, expected_hair_lin):
                    self.assertAlmostEqual(got, exp, places=6)
                for got, exp in zip(hair_mtoon.parametric_rim_color_factor, expected_rim_lin):
                    self.assertAlmostEqual(got, exp, places=6)
                self.assertAlmostEqual(hair_mtoon.outline_width_factor, 0.0018, places=6)
                self.assertGreaterEqual(hair_mtoon.parametric_rim_fresnel_power_factor, 4.0)
                self.assertLessEqual(hair_mtoon.parametric_rim_fresnel_power_factor, 5.0)
                self.assertEqual(hair_mat["vn_outline_color"], "#1E1533")
                self.assertEqual(hair_mat["vn_hair_sheen_color"], "#3E2B6B")
                self.assertEqual(hair_mat["vn_rim_color"], "#7A8CFF")

                # 2. White dress material: #9BA8CC outline, width 0.0014
                dress_mat = mats["White_Concert_Gown_Dress"]
                dress_mtoon = apply_vn_look._resolve_mtoon1_target(dress_mat)
                expected_dress_lin = apply_vn_look.hex_to_linear_rgb("#9BA8CC")
                for got, exp in zip(dress_mtoon.outline_color_factor, expected_dress_lin):
                    self.assertAlmostEqual(got, exp, places=6)
                self.assertAlmostEqual(dress_mtoon.outline_width_factor, 0.0014, places=6)
                self.assertEqual(dress_mat["vn_outline_color"], "#9BA8CC")

                # 3. Skin material: soft rose-taupe #8E7370, ultra-thin 0.0009, positive shading shift
                skin_mat = mats["N00_000_00_Face_00_SKIN"]
                skin_mtoon = apply_vn_look._resolve_mtoon1_target(skin_mat)
                self.assertEqual(skin_mat["vn_outline_color"], "#8E7370")
                self.assertAlmostEqual(skin_mtoon.outline_width_factor, 0.0009, places=6)
                self.assertGreater(skin_mtoon.shading_shift_factor, 0.0)

                # 4. Principled BSDF fallback on lace/tulle (no MToon): kills harsh plastic specular
                tulle_mat = mats["Right_Tulle_Lace_Headband"]
                p_node = tulle_mat.node_tree.nodes[0]
                self.assertGreaterEqual(p_node.inputs["Roughness"].default_value, 0.78)
                self.assertLessEqual(p_node.inputs["Specular IOR Level"].default_value, 0.12)
                self.assertEqual(p_node.inputs["Metallic"].default_value, 0.0)
                self.assertGreater(p_node.inputs["Emission Strength"].default_value, 0.0)
                self.assertEqual(tulle_mat["vn_outline_color"], "#9BA8CC")
                self.assertEqual(tulle_mat["vn_rim_color"], "#7A8CFF")

                # 5. Eye material disables outline width while keeping non-black outline color
                eye_mat = mats["N00_000_00_EyeIris_00_EYE"]
                eye_mtoon = apply_vn_look._resolve_mtoon1_target(eye_mat)
                self.assertEqual(eye_mtoon.outline_width_mode, "none")
                self.assertFalse(apply_vn_look.is_pure_black_rgb(eye_mtoon.outline_color_factor))

    def test_validate_no_black_outlines_catches_rogue_black_material(self) -> None:
        bad_mat = FakeMaterial("RogueMat", with_mtoon1=True)
        bad_mat.vrm_addon_extension.mtoon1.outline_color_factor = (0.0, 0.0, 0.0)
        with self.assertRaises(ValueError):
            apply_vn_look.validate_no_black_outlines([bad_mat])

    def test_end_to_end_main_with_vrm_export_and_glb_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = Path(tmpdir) / "avatar.vrm"
            in_path.write_bytes(b"FAKE_INPUT_VRM")
            out_vrm = Path(tmpdir) / "out" / "avatar_vn.vrm"

            # 1. With VRM exporter available
            fake_bpy_vrm = FakeBpy(
                has_vrm_importer=True,
                has_vrm_exporter=True,
                on_import=lambda b, _p: populate_vn_avatar_scene(b),
            )
            stdout_buf = io.StringIO()
            with contextlib.redirect_stdout(stdout_buf):
                code = apply_vn_look.main(
                    [
                        "--",
                        "--input",
                        str(in_path),
                        "--output",
                        str(out_vrm),
                        "--rim-strength",
                        "0.7",
                    ],
                    bpy_module=fake_bpy_vrm,
                )
            self.assertEqual(code, 0)
            self.assertTrue(out_vrm.is_file())
            summary = json.loads(stdout_buf.getvalue())
            self.assertEqual(summary["status"], "ok")
            self.assertEqual(summary["importer_used"], "import_scene.vrm")
            self.assertEqual(summary["export"]["exporter_used"], "export_scene.vrm")
            self.assertFalse(summary["export"]["fallback_to_glb"])
            self.assertTrue(summary["face_normal_transfer"]["applied"])
            self.assertTrue(summary["face_normal_transfer"]["proxy_removed"])
            self.assertTrue(summary["materials"]["no_black_outlines_verified"])

            # 2. Without VRM exporter -> falls back cleanly to .glb via export_scene.gltf
            out_vrm_fallback = Path(tmpdir) / "fallback" / "avatar_vn.vrm"
            fake_bpy_glb = FakeBpy(
                has_vrm_importer=False,
                has_vrm_exporter=False,
                on_import=lambda b, _p: populate_vn_avatar_scene(b),
            )
            stdout_buf2 = io.StringIO()
            with contextlib.redirect_stdout(stdout_buf2):
                code2 = apply_vn_look.main(
                    ["--", "--input", str(in_path), "--output", str(out_vrm_fallback)],
                    bpy_module=fake_bpy_glb,
                )
            self.assertEqual(code2, 0)
            summary2 = json.loads(stdout_buf2.getvalue())
            self.assertEqual(summary2["export"]["exporter_used"], "export_scene.gltf")
            self.assertTrue(summary2["export"]["fallback_to_glb"])
            self.assertTrue(Path(summary2["export"]["actual_output"]).is_file())
            self.assertTrue(summary2["export"]["actual_output"].endswith(".glb"))

            # 3. Passing #000000 outline via CLI is strictly rejected
            with self.assertRaises(ValueError):
                apply_vn_look.main(
                    [
                        "--",
                        "--input",
                        str(in_path),
                        "--output",
                        str(out_vrm),
                        "--hair-outline",
                        "#000000",
                    ],
                    bpy_module=fake_bpy_vrm,
                )


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
