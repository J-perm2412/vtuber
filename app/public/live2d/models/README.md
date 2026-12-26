# Local Live2D Cubism Models (`app/public/live2d/models/`)

Nocturne Live2D Studio ships with the official **Live2D Cubism 4/5 Core WebAssembly runtime** (`../live2dcubismcore.min.js`) and boots directly into **Touma Kazusa (2.5D Preview)** by default.

## Run Touma Kazusa on the Full Live2D Cubism 4/5 Engine

1. Open `assets/exports/character_live2d_ready.psd` in **Live2D Cubism Editor Free**.
2. Apply a template (`File → Apply Template`) or rig parameters, then export via **`File → Export For Runtime → Export as moc3 file`** (`Kazusa.model3.json`, `Kazusa.moc3`, textures, optional `.physics3.json`, `.motion3.json`, `.exp3.json`).
3. Load into Nocturne Live2D Studio using either option:
   - **Option A — Drag & Drop (Instant):** Drag and drop the exported folder or `.zip` archive directly onto the browser window (or click **Import Kazusa Live2D** in the Inspector).
   - **Option B — Local Auto-Path:** Copy the exported files into `app/public/live2d/models/Kazusa/` so `Kazusa.model3.json` is located at:
     ```text
     app/public/live2d/models/Kazusa/Kazusa.model3.json
     ```
     Then click **Load Local Kazusa `.moc3`** in the Inspector or open `http://localhost:5173/?model=kazusa_live2d`.

See [`docs/LIVE2D_CUBISM_GUIDE.md`](../../../../docs/LIVE2D_CUBISM_GUIDE.md) for the full bilingual (EN + VI) walkthrough.
