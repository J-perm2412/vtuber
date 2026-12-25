"""Automated unit & integration test suite for the 2.5D VTuber slicing, inpainting & export pipeline."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image
from psd_tools import PSDImage

from pipeline.upscale_and_matte import decontaminate_edges

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "assets" / "layers" / "layer_manifest.json"
ASSETS_LAYERS_DIR = REPO_ROOT / "assets" / "layers"
RIG_DATA_PATH = ASSETS_LAYERS_DIR / "rig_data.json"
PUBLIC_CHAR_DIR = REPO_ROOT / "app" / "public" / "character"
PSD_PATH = REPO_ROOT / "assets" / "exports" / "character_live2d_ready.psd"
INOCHI_PATH = REPO_ROOT / "assets" / "exports" / "inochi_template.json"


def _luma(rgb: np.ndarray) -> np.ndarray:
    f = rgb.astype(np.float32)
    return 0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2]


def test_rig_data_schema_and_public_sync() -> None:
    assert MANIFEST_PATH.exists(), "layer_manifest.json must exist"
    assert RIG_DATA_PATH.exists(), "assets/layers/rig_data.json must exist"

    pub_rig_path = PUBLIC_CHAR_DIR / "rig_data.json"
    assert pub_rig_path.exists(), "app/public/character/rig_data.json must exist"

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    pub_rig = json.loads(pub_rig_path.read_text(encoding="utf-8"))

    assert rig_data == pub_rig, "app/public/character/rig_data.json must be synced with assets/layers/rig_data.json"
    assert rig_data["canvas_size"]["height"] >= 2048, "Canvas height must be >= 2048px per AGENTS.md"
    assert rig_data["canvas_size"] == manifest["canvas_size"]

    expected_ids = [layer["id"] for layer in sorted(manifest["layers"], key=lambda l: l["z_index"])]
    actual_ids = [layer["id"] for layer in rig_data["layers"]]
    assert actual_ids == expected_ids, f"Layer IDs mismatch: {actual_ids} vs {expected_ids}"
    assert len(rig_data["layers"]) == 28

    # Verify ascending z_index & required fields on every layer
    prev_z = -999
    by_id = {}
    for layer in rig_data["layers"]:
        by_id[layer["id"]] = layer
        assert layer["z_index"] >= prev_z
        prev_z = layer["z_index"]

        for key in (
            "id",
            "name",
            "group",
            "parent",
            "z_index",
            "file",
            "bbox",
            "pivot",
            "parallax",
            "mask_by",
            "mesh_grid",
            "physics",
            "default_opacity",
        ):
            assert key in layer, f"Layer {layer['id']} missing field '{key}'"

        bbox = layer["bbox"]
        assert bbox["width"] > 0 and bbox["height"] > 0
        assert 0 <= bbox["x"] < rig_data["canvas_size"]["width"]
        assert 0 <= bbox["y"] < rig_data["canvas_size"]["height"]

        pivot = layer["pivot"]
        assert "x" in pivot and "y" in pivot and "localX" in pivot and "localY" in pivot

    # Verify eye clipping masks
    assert by_id["iris_l"]["mask_by"] == "eye_white_l"
    assert by_id["iris_r"]["mask_by"] == "eye_white_r"


def test_all_layer_pngs_valid_rgba_and_synced() -> None:
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    for layer in rig_data["layers"]:
        lid = layer["id"]
        bbox = layer["bbox"]
        asset_png = ASSETS_LAYERS_DIR / f"{lid}.png"
        public_png = PUBLIC_CHAR_DIR / "layers" / f"{lid}.png"

        assert asset_png.exists(), f"Missing {asset_png}"
        assert public_png.exists(), f"Missing synced {public_png}"

        img = Image.open(asset_png)
        assert img.mode == "RGBA", f"Layer {lid} must be RGBA, got {img.mode}"
        assert img.size == (bbox["width"], bbox["height"]), (
            f"Layer {lid} PNG size {img.size} != bbox {(bbox['width'], bbox['height'])}"
        )

        arr = np.array(img)
        alpha = arr[..., 3]
        assert int(alpha.max()) >= 120, f"Layer {lid} has weak/empty alpha (max={alpha.max()})"
        assert int((alpha > 0).sum()) >= 16, f"Layer {lid} has too few visible pixels"

        pub_img = Image.open(public_png)
        assert pub_img.size == img.size and pub_img.mode == "RGBA"


def test_zero_white_halo_on_hair_layers() -> None:
    """Regression guard: jet-black/deep-navy hair edges MUST NOT carry white/grey halos."""
    hair_ids = [
        "bg_hair_back",
        "hair_sidelock_l",
        "hair_sidelock_r",
        "hair_bangs_l",
        "hair_bangs_r",
        "hair_bangs_center",
    ]
    for hid in hair_ids:
        arr = np.array(Image.open(ASSETS_LAYERS_DIR / f"{hid}.png").convert("RGBA"))
        a = arr[..., 3]
        edge = (a > 12) & (a < 230)
        assert np.any(edge), f"Hair layer {hid} should have antialiased edge pixels"
        edge_luma = _luma(arr[..., :3][edge])
        mean_l = float(edge_luma.mean())
        p95_l = float(np.percentile(edge_luma, 95))
        assert mean_l < 80.0, f"White/bright halo detected on {hid}: mean edge luma={mean_l:.1f}"
        assert p95_l < 135.0, f"Bright fringe detected on {hid}: p95 edge luma={p95_l:.1f}"


def test_zero_eye_ghosting_on_head_base() -> None:
    """Regression guard: head_base MUST have spotless bright VN skin across both eye sockets."""
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    by_id = {l["id"]: l for l in rig_data["layers"]}
    hb = by_id["head_base"]
    arr = np.array(Image.open(ASSETS_LAYERS_DIR / "head_base.png").convert("RGBA"))
    bx, by = hb["bbox"]["x"], hb["bbox"]["y"]

    for eye_key in ("eye_l_center", "eye_r_center"):
        lm = rig_data["landmarks"][eye_key]["canvas_px"]
        lx = int(lm["x"]) - bx
        ly = int(lm["y"]) - by
        patch = arr[max(0, ly - 24) : ly + 25, max(0, lx - 30) : lx + 31]
        assert patch.size > 0
        # All pixels in eye socket on head_base must be opaque bright skin (no dark ghost iris/lash!)
        assert float(patch[..., 3].min()) >= 240.0, f"Hole in head_base at {eye_key}"
        patch_luma = _luma(patch[..., :3])
        assert float(patch_luma.min()) >= 195.0, (
            f"Dark eye ghosting detected on head_base at {eye_key}: min_luma={patch_luma.min():.1f}"
        )


def test_zero_ghost_iris_on_eye_white() -> None:
    """Regression guard: eye_white_l/r MUST have clean bright sclera with zero dark iris residue."""
    for eid in ("eye_white_l", "eye_white_r"):
        arr = np.array(Image.open(ASSETS_LAYERS_DIR / f"{eid}.png").convert("RGBA"))
        opaque = arr[..., 3] >= 220
        assert int(opaque.sum()) > 1000
        luma_vals = _luma(arr[..., :3][opaque])
        assert float(luma_vals.min()) >= 155.0, (
            f"Dark iris ghosting detected in {eid}: min opaque luma={luma_vals.min():.1f}"
        )
        assert float(luma_vals.mean()) >= 220.0, (
            f"Sclera too dark in {eid}: mean opaque luma={luma_vals.mean():.1f}"
        )


def test_white_shirt_inpainted_behind_sidelocks() -> None:
    """Regression guard: body_torso MUST have clean white shirt inpainted behind both sidelocks."""
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    by_id = {l["id"]: l for l in rig_data["layers"]}
    torso = by_id["body_torso"]
    arr = np.array(Image.open(ASSETS_LAYERS_DIR / "body_torso.png").convert("RGBA"))
    bx, by = torso["bbox"]["x"], torso["bbox"]["y"]

    for sl_key in ("sidelock_l_mid", "sidelock_r_mid"):
        lm = rig_data["landmarks"][sl_key]["canvas_px"]
        lx = int(lm["x"]) - bx
        ly = int(lm["y"]) - by
        patch = arr[max(0, ly - 30) : ly + 30, max(0, lx - 12) : lx + 12]
        assert patch.size > 0
        opaque = patch[..., 3] >= 200
        assert np.any(opaque), f"Missing white shirt chunk in body_torso behind {sl_key}"
        patch_luma = _luma(patch[..., :3][opaque])
        assert float(patch_luma.mean()) >= 180.0, (
            f"Dark sidelock streak left on white shirt behind {sl_key}: mean_luma={patch_luma.mean():.1f}"
        )


def test_psd_export_readback_with_psd_tools() -> None:
    assert PSD_PATH.exists(), "character_live2d_ready.psd must exist"
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    expected_w = rig_data["canvas_size"]["width"]
    expected_h = rig_data["canvas_size"]["height"]
    expected_ids = {l["id"] for l in rig_data["layers"]}

    psd = PSDImage.open(str(PSD_PATH))
    assert psd.size == (expected_w, expected_h)

    groups = {}
    found_layers = {}
    for node in psd:
        if node.is_group():
            groups[node.name] = [child.name for child in node]
            for child in node:
                arr = child.numpy()
                assert arr is not None and arr.ndim == 3 and arr.shape[2] == 4
                assert float(arr[..., 3].max()) > 0.0, f"Empty PSD layer: {child.name}"
                found_layers[child.name] = child.bbox

    # All 5 canonical Live2D groups MUST exist
    for required_group in ("Hair", "Head", "Eyes", "Mouth", "Body"):
        assert required_group in groups, f"PSD missing group '{required_group}' (got {list(groups.keys())})"

    assert set(found_layers.keys()) == expected_ids, (
        f"PSD layer set mismatch: missing={expected_ids - set(found_layers.keys())}, "
        f"extra={set(found_layers.keys()) - expected_ids}"
    )


def test_inochi_template_valid() -> None:
    assert INOCHI_PATH.exists(), "inochi_template.json must exist"
    tpl = json.loads(INOCHI_PATH.read_text(encoding="utf-8"))
    assert tpl["meta"]["format"] == "Inochi2D-Template"
    assert tpl["meta"]["layer_count"] == 28
    assert tpl["meta"]["canvas_size"]["height"] >= 2048
    assert len(tpl["parameters"]) >= 8
    assert len(tpl["physics"]["chains"]) >= 5

    # Walk node tree and collect all Part nodes
    parts = {}

    def walk(node: dict) -> None:
        if node.get("type") == "Part":
            parts[node["name"]] = node
        for child in node.get("children", []):
            walk(child)

    walk(tpl["nodes"])
    assert len(parts) == 28
    assert parts["iris_l"]["masks"][0]["source_name"] == "eye_white_l"
    assert parts["iris_r"]["masks"][0]["source_name"] == "eye_white_r"


def test_decontaminate_edges_unit() -> None:
    """Unit test: synthetic dark-hair-on-white fringe gets decontaminated to dark RGB."""
    rgba = np.zeros((20, 20, 4), dtype=np.uint8)
    # Dark solid core (#0B1021)
    rgba[5:15, 5:15, :3] = [11, 16, 33]
    rgba[5:15, 5:15, 3] = 255
    # Contaminated whitish semi-transparent fringe around border
    rgba[4, 5:15, :3] = [180, 185, 195]
    rgba[4, 5:15, 3] = 128

    clean = decontaminate_edges(rgba)
    fringe_luma = float(_luma(clean[4, 5:15, :3]).mean())
    assert fringe_luma < 45.0, f"Decontamination failed to remove white fringe (luma={fringe_luma:.1f})"


def test_bg_hair_back_crack_free_and_dark_navy() -> None:
    """Regression guard (QA Round 1 #1): zero hairline cracks or pale gray wash inside bg_hair_back."""
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    by_id = {l["id"]: l for l in rig_data["layers"]}
    bg = by_id["bg_hair_back"]
    arr = np.array(Image.open(ASSETS_LAYERS_DIR / "bg_hair_back.png").convert("RGBA"))
    bx, by = bg["bbox"]["x"], bg["bbox"]["y"]

    # Check behind-head / neck / shoulders / upper-torso interior (must be 100% solid opaque!)
    patch = arr[max(0, 320 - by) : 1400 - by, max(0, 500 - bx) : 1020 - bx]
    assert patch.size > 0
    min_a = int(patch[..., 3].min())
    assert min_a >= 250, f"Transparent hairline crack detected inside bg_hair_back interior (min_alpha={min_a})"

    # Check behind shoulders/collar has dark-navy shading (no white/pale-gray shirt bleed wash!)
    sh_patch = arr[max(0, 740 - by) : 1060 - by, max(0, 480 - bx) : 1040 - bx]
    mean_sh_luma = float(_luma(sh_patch[..., :3]).mean())
    assert mean_sh_luma < 50.0, f"Pale gray wash detected behind shoulders in bg_hair_back (mean_luma={mean_sh_luma:.1f})"


def test_head_base_pointed_vline_chin_and_compact_ears() -> None:
    """Regression guard (QA Round 1 #2 & #3): sharp V-line chin tip and sleek non-boxy ears."""
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    by_id = {l["id"]: l for l in rig_data["layers"]}

    # Pointed V-line chin: 4px above lowest opaque row of head_base should be narrow (< 36px wide)
    hb = np.array(Image.open(ASSETS_LAYERS_DIR / "head_base.png").convert("RGBA"))
    ys_hb = np.where(hb[..., 3] >= 128)[0]
    y_bot = int(ys_hb.max())
    row_near_tip = np.where(hb[max(0, y_bot - 4), :, 3] >= 128)[0]
    tip_width = int(row_near_tip[-1] - row_near_tip[0] + 1)
    assert tip_width <= 36, f"head_base chin tip is too flat/blunt (width={tip_width}px at y_bot-4)"

    # Compact organic ears (no tall square lower tabs hanging beneath cheeks!)
    for eid in ("ear_l", "ear_r"):
        e_h = by_id[eid]["bbox"]["height"]
        assert e_h <= 122, f"{eid} is too tall/boxy (height={e_h}px)"


def test_crown_parting_sealed_between_bangs() -> None:
    """Regression guard (QA Round 1 #5): top-center crown parting across bangs_l + bangs_r is sealed."""
    rig_data = json.loads(RIG_DATA_PATH.read_text(encoding="utf-8"))
    W, H = rig_data["canvas_size"]["width"], rig_data["canvas_size"]["height"]
    by_id = {l["id"]: l for l in rig_data["layers"]}
    alpha_sum = np.zeros((H, W), dtype=np.float32)
    for lid in ("hair_bangs_l", "hair_bangs_r", "hair_bangs_center"):
        l = by_id[lid]
        im = np.array(Image.open(ASSETS_LAYERS_DIR / f"{lid}.png").convert("RGBA"))
        x, y, bw, bh = l["bbox"]["x"], l["bbox"]["y"], l["bbox"]["width"], l["bbox"]["height"]
        a = im[..., 3].astype(np.float32) / 255.0
        alpha_sum[y : y + bh, x : x + bw] = 1.0 - (1.0 - alpha_sum[y : y + bh, x : x + bw]) * (1.0 - a)

    crown_mid = alpha_sum[45:130, 765:795]
    assert float(crown_mid.min()) >= 0.96, (
        f"Crown parting transparent gap detected in bangs (min combined alpha={crown_mid.min():.3f})"
    )

