#!/usr/bin/env bash
set -euo pipefail

echo "[agy-setup] Bootstrapping 2.5D VTuber workspace..."

# 1. System libs for OpenCV headless & Chromium/Playwright
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -qq || true
  sudo apt-get install -y -qq libgl1 libglib2.0-0 libsm6 libxext6 libxrender-dev || true
fi

# 2. Python environment for slicing, inpainting & PSD export
python3 -m venv .venv || true
source .venv/bin/activate
pip install --upgrade pip -q
pip install -q   opencv-python-headless   mediapipe   pillow   numpy   scipy   scikit-image   psd-tools   pytest

# Optional AI matting / inpainting (best-effort, non-fatal if wheel unavailable)
pip install -q onnxruntime rembg simple-lama-inpainting || echo "[agy-setup] Optional AI wheels skipped; pipeline will use built-in fallback."

# 3. Node / Playwright setup
if [ -f "app/package.json" ]; then
  (cd app && npm install)
fi

npx --yes playwright install chromium || true
echo "[agy-setup] Environment ready."
