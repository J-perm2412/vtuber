# Live2D Cubism 4/5 Runtime & Custom Model Guide
# Hướng dẫn sử dụng Live2D Cubism 4/5 & Nạp Model tùy chỉnh

---

## 1. Architecture Overview / Tổng quan kiến trúc

**English:**
This Studio runs on the **official Live2D Cubism 4/5 Core WebAssembly runtime** (`app/public/live2d/live2dcubismcore.min.js`) integrated with **PixiJS v8** via `untitled-pixi-live2d-engine` (`@pixi/sound` for motion audio, `jszip` for in-browser `.zip` extraction).

- **100% Local / Offline Ready:** Both the Cubism Core runtime and two official Live2D Cubism 4 sample models are bundled locally under `app/public/live2d/`:
  - **Hiyori** (`/live2d/models/Hiyori/Hiyori.model3.json`) — Cubism 4 model with physics (`Hiyori.physics3.json`), pose, and 10 motions (`Idle`, `TapBody`).
  - **Haru** (`/live2d/models/Haru/Haru.model3.json`) — Cubism 4 model with physics (`Haru.physics3.json`), 8 expressions (`F01`–`F08`), and 6 motions with audio.
- **Standard Cubism Parameter Binding:** Real-time MediaPipe FaceLandmarker tracking drives standard Cubism parameters (`ParamAngleX/Y/Z`, `ParamEyeLOpen/ROpen`, `ParamEyeBallX/Y`, `ParamMouthOpenY`, `ParamMouthForm`, `ParamBodyAngleX`, `ParamBreath`, plus Cubism physics).

**Tiếng Việt:**
Studio hiện chạy trực tiếp trên **Live2D Cubism 4/5 Core WebAssembly runtime chính thức** (`app/public/live2d/live2dcubismcore.min.js`), kết hợp **PixiJS v8** thông qua `untitled-pixi-live2d-engine` (cùng `@pixi/sound` cho âm thanh motion và `jszip` để giải nén `.zip` ngay trên trình duyệt).

- **Chạy 100% nội bộ / Offline:** Cả Cubism Core runtime và 2 model mẫu chính thức của Live2D Cubism 4 đã được tải sẵn trong `app/public/live2d/`:
  - **Hiyori** (`/live2d/models/Hiyori/Hiyori.model3.json`) — Model Cubism 4 đầy đủ physics, pose và 10 motions (`Idle`, `TapBody`).
  - **Haru** (`/live2d/models/Haru/Haru.model3.json`) — Model Cubism 4 đầy đủ physics, 8 biểu cảm (`F01`–`F08`) và 6 motions kèm âm thanh.
- **Ánh xạ tham số chuẩn Cubism:** MediaPipe FaceLandmarker điều khiển trực tiếp các tham số chuẩn Live2D (`ParamAngleX/Y/Z`, `ParamEyeLOpen/ROpen`, `ParamEyeBallX/Y`, `ParamMouthOpenY`, `ParamMouthForm`, `ParamBodyAngleX`, `ParamBreath` và bộ mô phỏng vật lý Cubism).

---

## 2. Rigging & Exporting Touma Kazusa (`character_live2d_ready.psd`)
## Hướng dẫn Rig & Xuất model Touma Kazusa từ file PSD có sẵn

**English:**
The pipeline has already exported a clean, 18-layer grouped PSD of Touma Kazusa at:
```
assets/exports/character_live2d_ready.psd
```

Follow these steps to turn it into a native `.moc3` Live2D model and run it inside this Studio:

1. **Install Live2D Cubism Editor (Free version works):**
   Download from [live2d.com/en/download/cubism-editor](https://www.live2d.com/en/download/cubism-editor/).
2. **Import the PSD:**
   Drag and drop `assets/exports/character_live2d_ready.psd` directly into Cubism Editor. All 18 grouped layers (face base, brows, left/right eye whites, irises, upper/lower eyelids, mouth, bangs, left/right sidelocks, back hair, neck/torso) will be imported as ArtMeshes automatically.
3. **Auto-Mesh & Rig Core Parameters:**
   - Select all ArtMeshes → **Auto-generate Mesh** (Standard or Heavy for hair/eyes).
   - Bind standard parameters (matching this Studio's tracker):
     - Head rotation: `ParamAngleX`, `ParamAngleY`, `ParamAngleZ`
     - Eyes & gaze: `ParamEyeLOpen`, `ParamEyeROpen`, `ParamEyeBallX`, `ParamEyeBallY`
     - Mouth: `ParamMouthOpenY`, `ParamMouthForm`
     - Body & breathing: `ParamBodyAngleX`, `ParamBreath`
   - *(Optional)* Configure **Modeling → Open Physics/Scene Blending Settings** for bangs and long sidelock physics, then export `.physics3.json`.
4. **Export for Embedded Use (Cubism 4 / 5):**
   - Go to **File → Export For Runtime → Export as moc3 file**.
   - Target version: **SDK 4.0 / 4.2 / 5.0**.
   - Ensure **Export Model Settings file (`.model3.json`)** and **Export Texture Atlas** are checked.
   - Save into a folder (e.g. `Kazusa_Live2D/`). Your folder should contain:
     ```text
     Kazusa_Live2D/
     ├── Kazusa.model3.json
     ├── Kazusa.moc3
     ├── Kazusa.physics3.json   (optional)
     ├── Kazusa.cdi3.json       (optional)
     └── Kazusa.2048/
         └── texture_00.png
     ```
5. **Load into the Studio:**
   - Zip the `Kazusa_Live2D/` folder into `Kazusa_Live2D.zip` (or keep it as a folder).
   - **Drag and drop** the `.zip` archive (or model folder) directly onto the Studio viewport in your browser.
   - The Studio extracts the archive in-memory via `JSZip` and boots Kazusa immediately on the official Live2D Cubism WebAssembly engine!

**Tiếng Việt:**
Pipeline đã xuất sẵn file PSD phân tách 18 layer theo nhóm của nhân vật Touma Kazusa tại:
```
assets/exports/character_live2d_ready.psd
```

Các bước để rig và chạy Kazusa bằng Live2D Cubism chính thức:

1. **Cài đặt Live2D Cubism Editor (bản Free dùng được đầy đủ):**
   Tải tại [live2d.com/en/download/cubism-editor](https://www.live2d.com/en/download/cubism-editor/).
2. **Mở file PSD:**
   Kéo thả `assets/exports/character_live2d_ready.psd` trực tiếp vào Cubism Editor. Toàn bộ 18 layer đã phân nhóm (mặt, lông mày, tròng trắng/mống mắt/mí mắt trái-phải, miệng, tóc mái, tóc mai hai bên, tóc sau, cổ/áo) sẽ tự động chuyển thành ArtMesh.
3. **Tạo lưới (Auto-Mesh) & Gán tham số chuẩn:**
   - Chọn tất cả ArtMesh → **Auto-generate Mesh** (chọn mức Standard hoặc Heavy cho mắt và tóc).
   - Gán các tham số chuẩn (khớp 100% với bộ tracking của Studio):
     - Xoay đầu: `ParamAngleX`, `ParamAngleY`, `ParamAngleZ`
     - Mắt & ánh nhìn: `ParamEyeLOpen`, `ParamEyeROpen`, `ParamEyeBallX`, `ParamEyeBallY`
     - Miệng: `ParamMouthOpenY`, `ParamMouthForm`
     - Cơ thể & nhịp thở: `ParamBodyAngleX`, `ParamBreath`
   - *(Tùy chọn)* Thiết lập vật lý tóc trong **Modeling → Open Physics/Scene Blending Settings** để xuất thêm `.physics3.json`.
4. **Xuất file Runtime (`.moc3` + `.model3.json`):**
   - Chọn **File → Export For Runtime → Export as moc3 file**.
   - Chọn phiên bản **SDK 4.0 / 4.2 / 5.0**.
   - Tích chọn **Export Model Settings file (`.model3.json`)** và **Export Texture Atlas**.
5. **Nạp trực tiếp vào Studio:**
   - Nén thư mục vừa xuất thành file `.zip` (hoặc giữ nguyên thư mục).
   - **Kéo thả file `.zip` hoặc thư mục model** trực tiếp vào cửa sổ trình duyệt của Studio. Studio sẽ tự động giải nén trên RAM bằng `JSZip` và chạy Kazusa ngay lập tức trên engine Live2D Cubism thật!

---

## 3. Using Free or Commercial Live2D Models (BOOTH, VTube Studio, Live2D Hub)
## Sử dụng các model Live2D miễn phí hoặc thương mại

**English:**
You can load any standard **Live2D Cubism 3/4/5** model (`.model3.json` + `.moc3` + texture PNGs):

- **Where to find models:**
  - [Live2D Official Sample Data](https://www.live2d.com/en/learn/sample/) (free official Cubism 4/5 samples)
  - [BOOTH.pm](https://booth.pm/) — search `Live2D VTubeStudio` (many free & commercial VTuber models)
  - [Live2D Hub](https://hub.live2d.com/) & VTube Studio community packs
- **How to load:**
  1. Download the model `.zip` (standard VTube Studio packages already contain `.model3.json`, `.moc3`, textures, `.physics3.json`, and `.exp3.json`).
  2. **Drag & drop the `.zip` file** (or unpacked folder) directly onto the Studio canvas, or use the **Load Live2D Model** button in the sidebar.
  3. All processing happens **100% locally in your browser** — model files are never uploaded to any external server.

**Tiếng Việt:**
Bạn có thể nạp bất kỳ model **Live2D Cubism 3/4/5** chuẩn nào (gồm `.model3.json` + `.moc3` + ảnh texture PNG):

- **Nguồn tải model uy tín:**
  - [Live2D Official Sample Data](https://www.live2d.com/en/learn/sample/) (model mẫu miễn phí chính chủ Live2D)
  - [BOOTH.pm](https://booth.pm/) — tìm từ khóa `Live2D VTubeStudio` (rất nhiều model miễn phí và thương mại)
  - [Live2D Hub](https://hub.live2d.com/) & các gói model dùng cho VTube Studio
- **Cách nạp vào Studio:**
  1. Tải file `.zip` của model (các gói model VTube Studio tiêu chuẩn đều đã có sẵn `.model3.json`, `.moc3`, thư mục texture, `.physics3.json`, `.exp3.json`).
  2. **Kéo thả trực tiếp file `.zip`** (hoặc thư mục đã giải nén) vào màn hình Studio, hoặc nhấn nút **Load Live2D Model** trên thanh điều khiển.
  3. Mọi thao tác đều chạy **100% cục bộ trên trình duyệt**, không tải file model của bạn lên máy chủ bên ngoài.

---

## 4. Troubleshooting / Xử lý lỗi thường gặp

| Issue / Lỗi | Cause & Fix / Nguyên nhân & Cách khắc phục |
| --- | --- |
| `Live2DCubismCore is not defined` | Ensure `/live2d/live2dcubismcore.min.js` exists in `app/public/live2d/` and is loaded via `<script>` in `app/index.html` before `/src/main.tsx`. |
| Model `.zip` fails to load | Verify the archive contains a `.model3.json` file alongside its `.moc3` and texture `.png` files (Cubism 2 `.model.json` / `.moc` is legacy and not supported by Cubism 4/5 Core). |
| Missing textures or 404 errors | Check that all relative paths inside `FileReferences` of `.model3.json` match the actual filenames (case-sensitive on Linux/web). |
