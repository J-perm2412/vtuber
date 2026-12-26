"""Pytest regression suite for the lossless 3-mode 2.5D VTuber pipeline."""

from __future__ import annotations

import inspect
import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from psd_tools import PSDImage
from skimage.metrics import structural_similarity as ssim

from pipeline import export_cubism_template_psd, slice_and_inpaint, upscale_and_matte
from pipeline.export_cubism_template_psd import CUBISM_EXPECTED_LAYERS, CUBISM_GROUP_ORDER
from pipeline.export_psd import export_psd
from pipeline.run_all import INOCHI_OUTPUT, PSD_OUTPUT, run_pipeline

REPO_ROOT = Path(__file__).resolve().parent.parent
LAYERS_DIR = REPO_ROOT / "assets" / "layers"
PUBLIC_DIR = REPO_ROOT / "app" / "public" / "character"


def test_no_synthetic_drawing_functions_remain() -> None:
    """Hard ban on synthetic skin/sclera/eyelash drawing & repeated bilateral smudging."""
    src_slice = inspect.getsource(slice_and_inpaint)
    src_up = inspect.getsource(upscale_and_matte)
    src_cubism = inspect.getsource(export_cubism_template_psd)
    for forbidden in ("fit_smooth_skin_field", "cv2.polylines", "bilateralFilter", "top_fade_c"):
        assert forbidden not in src_slice, f"Forbidden synthetic pattern found in slice_and_inpaint: {forbidden}"
        assert forbidden not in src_up, f"Forbidden smudging pattern found in upscale_and_matte: {forbidden}"
        assert forbidden not in src_cubism, f"Forbidden synthetic pattern found in export_cubism_template_psd: {forbidden}"


def test_bindings_json_schema_and_public_sync() -> None:
    bindings_path = LAYERS_DIR / "bindings.json"
    pub_bindings_path = PUBLIC_DIR / "bindings.json"
    assert bindings_path.is_file()
    assert pub_bindings_path.is_file()

    bindings = json.loads(bindings_path.read_text(encoding="utf-8"))
    assert bindings["schema_version"] == "2.0.0"
    assert bindings["ingestion_mode"] in ("expressions", "psd", "minimal_cut")
    assert bindings["canvas_size"]["height"] >= 2048
    assert "deformer_tree" in bindings
    assert "head_xy_warp" in bindings["deformer_tree"]
    assert bindings["deformer_tree"]["head_xy_warp"]["cols"] >= 4
    assert bindings["deformer_tree"]["head_xy_warp"]["rows"] >= 4
    assert len(bindings["physics"]) >= 4

    part_ids = {p["id"] for p in bindings["parts"]}
    for required in ("BackHair", "BodyTorso", "HeadUnified", "SideHairL", "SideHairR", "BlinkOverlayL", "BlinkOverlayR", "MouthOverlay"):
        assert required in part_ids, f"Missing required part: {required}"

    # Verify every PNG exists in both assets/layers/ and app/public/character/layers/
    for part in bindings["parts"]:
        a_png = LAYERS_DIR / f"{part['id']}.png"
        p_png = PUBLIC_DIR / "layers" / f"{part['id']}.png"
        assert a_png.is_file(), f"Missing {a_png}"
        assert p_png.is_file(), f"Missing {p_png}"
        img = Image.open(a_png).convert("RGBA")
        assert img.size == (part["bbox"]["width"], part["bbox"]["height"])
        assert np.any(np.array(img)[..., 3] > 10), f"Empty alpha on {part['id']}"


def test_neutral_reassembly_ssim_high_fidelity() -> None:
    """Reassembling default_opacity==1.0 parts at neutral MUST match upscaled source with SSIM >= 0.98."""
    bindings = json.loads((LAYERS_DIR / "bindings.json").read_text(encoding="utf-8"))
    ref_path = LAYERS_DIR / "_source_neutral_ref.png"
    assert ref_path.is_file()

    ref_img = Image.open(ref_path).convert("RGBA")
    w, h = ref_img.size
    composed = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for part in sorted(bindings["parts"], key=lambda p: p["z_index"]):
        if part.get("default_opacity", 1.0) <= 0.0:
            continue
        p_img = Image.open(LAYERS_DIR / f"{part['id']}.png").convert("RGBA")
        composed.alpha_composite(p_img, (part["bbox"]["x"], part["bbox"]["y"]))

    # Composite both over clean neutral gray background and compute SSIM on face_roi
    bg_ref = Image.new("RGB", (w, h), (18, 24, 42))
    bg_ref.paste(ref_img, mask=ref_img.split()[3])
    bg_cmp = Image.new("RGB", (w, h), (18, 24, 42))
    bg_cmp.paste(composed, mask=composed.split()[3])

    roi = bindings["face_roi"]
    x0, y0 = roi["x"], roi["y"]
    x1, y1 = min(w, x0 + roi["width"]), min(h, y0 + roi["height"])
    arr_ref = np.array(bg_ref)[y0:y1, x0:x1]
    arr_cmp = np.array(bg_cmp)[y0:y1, x0:x1]
    score = float(ssim(arr_ref, arr_cmp, channel_axis=2, data_range=255))
    assert score >= 0.98, f"Neutral face_roi reassembly SSIM too low: {score:.4f}"


def test_psd_export_readable_via_psd_tools() -> None:
    assert PSD_OUTPUT.is_file()
    psd = PSDImage.open(str(PSD_OUTPUT))
    assert psd.height >= 2048
    groups = [layer.name for layer in psd if layer.is_group()]
    assert groups == CUBISM_GROUP_ORDER, f"Expected Cubism groups {CUBISM_GROUP_ORDER}, got {groups}"

    layers_by_name = {
        layer.name: layer for layer in psd.descendants() if not layer.is_group()
    }
    expected_all = [
        name for g in CUBISM_GROUP_ORDER for name in CUBISM_EXPECTED_LAYERS[g]
    ]
    assert len(layers_by_name) == len(expected_all)

    for req_name in expected_all:
        assert req_name in layers_by_name, f"Missing Cubism Template PSD layer: {req_name}"
        arr = layers_by_name[req_name].numpy()
        assert arr is not None and arr.ndim == 3 and arr.shape[2] == 4
        assert float(arr[..., 3].max()) > 0.0, f"Empty alpha on Cubism PSD layer: {req_name}"

    # Blush should default to 0% opacity in the PSD so artists can toggle it in Cubism Editor
    assert layers_by_name["Blush"].opacity == 0


def test_inochi_template_valid() -> None:
    assert INOCHI_OUTPUT.is_file()
    data = json.loads(INOCHI_OUTPUT.read_text(encoding="utf-8"))
    assert len(data["nodes"]) >= 8
    param_names = {p["name"] for p in data["parameters"]}
    for req in ("ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamEyeLOpen", "ParamEyeROpen", "ParamMouthOpenY"):
        assert req in param_names


def test_minimal_cut_mode_runs_cleanly(tmp_path: Path) -> None:
    """Verify Mode 3 (minimal_cut) runs cleanly on sprite_shirt_front.png into an isolated temp dir."""
    layers_tmp = tmp_path / "layers"
    pub_tmp = tmp_path / "public"
    psd_tmp = tmp_path / "out.psd"
    inochi_tmp = tmp_path / "inochi.json"

    summary = run_pipeline(
        mode="minimal_cut",
        layers_dir=layers_tmp,
        public_dir=pub_tmp,
        psd_output=psd_tmp,
        inochi_output=inochi_tmp,
        min_height=2048,
    )
    assert summary["mode"] == "minimal_cut"
    assert summary["part_count"] >= 8
    assert summary["psd_verified"]
    assert summary["psd_verified"]["found_layer_count"] == summary["part_count"]
    assert psd_tmp.is_file()


def test_psd_mode_roundtrip(tmp_path: Path) -> None:
    """Verify Mode 1 (psd) ingests an external PSD cleanly via psd-tools."""
    ref_tmp = tmp_path / "ref"
    ref_tmp.mkdir()
    # Reuse our freshly exported grouped PSD as an external PSD input
    import shutil
    shutil.copy2(PSD_OUTPUT, ref_tmp / "character_layers.psd")

    layers_tmp = tmp_path / "layers"
    pub_tmp = tmp_path / "public"
    psd_tmp = tmp_path / "reexport.psd"
    inochi_tmp = tmp_path / "inochi.json"

    summary = run_pipeline(
        mode="psd",
        ref_dir=ref_tmp,
        layers_dir=layers_tmp,
        public_dir=pub_tmp,
        psd_output=psd_tmp,
        inochi_output=inochi_tmp,
    )
    assert summary["mode"] == "psd"
    assert summary["part_count"] >= 8
    assert (pub_tmp / "bindings.json").is_file()
