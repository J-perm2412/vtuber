# Live2D Cubism 4/5 Runtime & Custom Model Guide
# Hướng dẫn sử dụng Live2D Cubism 4/5 & Nạp Model tùy chỉnh

---

## 1. Architecture Overview / Tổng quan kiến trúc

**English:**
This Studio runs on the **official Live2D Cubism 4/5 Core WebAssembly runtime** (`app/public/live2d/live2dcubismcore.min.js`) integrated with **PixiJS v8** via `untitled-pixi-live2d-engine` (`@pixi/sound` for motion audio, `jszip` for in-browser `.zip` extraction), with **Touma Kazusa** as the sole default character:

- **100% Local / Offline Ready:** Boots immediately into Touma Kazusa's 2.5D preview rig and supports instant hot-switching to your exported **Kazusa Live2D Cubism 4/5 `.moc3`** model (`/live2d/models/Kazusa/Kazusa.model3.json` or drag-and-drop `.zip`).
- **Standard Cubism Parameter Binding:** Real-time MediaPipe FaceLandmarker tracking drives standard Cubism parameters (`ParamAngleX/Y/Z`, `ParamEyeLOpen/ROpen`, `ParamEyeBallX/Y`, `ParamMouthOpenY`, `ParamMouthForm`, `ParamBodyAngleX`, `ParamBreath`, plus Cubism physics).

**Tiếng Việt:**
Studio chạy trực tiếp trên **Live2D Cubism 4/5 Core WebAssembly runtime chính thức** (`app/public/live2d/live2dcubismcore.min.js`), kết hợp **PixiJS v8** thông qua `untitled-pixi-live2d-engine` (cùng `@pixi/sound` cho âm thanh motion và `jszip` để giải nén `.zip` ngay trên trình duyệt), với **Touma Kazusa** là nhân vật mặc định duy nhất:

- **Chạy 100% nội bộ / Offline:** Khởi động trực tiếp vào Touma Kazusa 2.5D và hỗ trợ chuyển tức thì sang model **Kazusa Live2D Cubism 4/5 `.moc3`** của bạn (`/live2d/models/Kazusa/Kazusa.model3.json` hoặc kéo-thả file `.zip`).
- **Ánh xạ tham số chuẩn Cubism:** MediaPipe FaceLandmarker điều khiển trực tiếp các tham số chuẩn Live2D (`ParamAngleX/Y/Z`, `ParamEyeLOpen/ROpen`, `ParamEyeBallX/Y`, `ParamMouthOpenY`, `ParamMouthForm`, `ParamBodyAngleX`, `ParamBreath` và bộ mô phỏng vật lý Cubism).

---

## 2. 5-Minute Workflow: Auto-Rig Touma Kazusa with Live2D Cubism Editor (`Apply Template`)
## Quy trình 5 phút: Tự động Rig Touma Kazusa bằng Live2D Cubism Editor (`Apply Template`)

The pipeline exports a dedicated, **Live2D Cubism Editor "Apply Template"-ready PSD** (`1356×2160` RGBA, **8 groups / 25 clean layers**) sliced directly from the official Touma Kazusa sprites at:
```text
assets/exports/character_live2d_ready.psd
```

### Layer-to-Template Mapping Table / Bảng ánh xạ Layer cho `Apply Template`

| PSD Group (Bottom → Top) | Layer Name in PSD | Cubism Female Standard Template Part / Bộ phận trong Template | Default Opacity |
| --- | --- | --- | --- |
| `Hair_Back` | `HairBack` | Back Hair / Tóc sau | 100% |
| `Body` | `BodyTorso` | Body / Thân áo & vai | 100% |
| `Body` | `Neck` | Neck / Cổ | 100% |
| `Body` | `ChinShadow` | Neck Shadow / Bóng dưới cằm | 70% |
| `Head_Base` | `Ear_L`, `Ear_R` | Ear L / Ear R (Tai trái / phải) | 100% |
| `Head_Base` | `FaceBase` | Face / Khuôn mặt sạch (đã inpaint sau tóc mái & mắt) | 100% |
| `Mouth` | `MouthInside` | Mouth Inside / Khoang miệng mở | 100% |
| `Mouth` | `MouthLower` | Lower Lip / Môi dưới | 100% |
| `Mouth` | `MouthUpper` | Upper Lip / Môi trên (miệng khép chuẩn) | 100% |
| `Eye_L` | `EyeWhite_L` | Left Sclera / Tròng trắng mắt trái | 100% |
| `Eye_L` | `Iris_L` | Left Iris (Clip to `EyeWhite_L`) / Mống mắt trái | 100% |
| `Eye_L` | `EyeLidLower_L` | Left Lower Eyelid / Mi mắt dưới trái | 100% |
| `Eye_L` | `EyeLashUpper_L` | Left Upper Eyelash / Lông mi trên trái | 100% |
| `Eye_R` | `EyeWhite_R` | Right Sclera / Tròng trắng mắt phải | 100% |
| `Eye_R` | `Iris_R` | Right Iris (Clip to `EyeWhite_R`) / Mống mắt phải | 100% |
| `Eye_R` | `EyeLidLower_R` | Right Lower Eyelid / Mi mắt dưới phải | 100% |
| `Eye_R` | `EyeLashUpper_R` | Right Upper Eyelash / Lông mi trên phải | 100% |
| `Head_Features` | `Blush` | Cheek Blush / Má hồng (mặc định ẩn để bật/tắt tùy ý) | 0% |
| `Head_Features` | `Nose` | Nose / Mũi | 100% |
| `Head_Features` | `EyeBrow_L`, `EyeBrow_R` | Left / Right Eyebrow (Lông mày trái / phải) | 100% |
| `Hair_Front` | `HairSide_L`, `HairSide_R` | Side Hair L / R (Tóc mai dài hai bên) | 100% |
| `Hair_Front` | `HairFront` | Front Bangs & Crown / Tóc mái trước | 100% |

---

### English — Exact 5-Minute Steps (Live2D Cubism Editor Free, Windows)

1. **Install Live2D Cubism Editor (Free version works):**
   Download and install from [live2d.com/en/download/cubism-editor](https://www.live2d.com/en/download/cubism-editor/).
2. **Open the PSD:**
   Drag and drop `assets/exports/character_live2d_ready.psd` directly into Cubism Editor. All 8 groups and 25 clean RGBA layers will import automatically as ArtMeshes.
3. **Auto-Rig via `Apply Template` (2 minutes):**
   - Click **`File → Apply Template`**.
   - Select a **Female Standard** template (e.g. *Standard Female* / *Hiyori-style* template).
   - In the Template Mapping preview window, match our exact layer names (`FaceBase`, `HairFront`, `HairSide_L/R`, `EyeWhite_L/R`, `Iris_L/R`, `EyeLashUpper_L/R`, `EyeBrow_L/R`, `MouthInside`, `MouthUpper`, `MouthLower`, `Neck`, `BodyTorso`, `HairBack`) using the table above.
   - Click **OK** — Cubism automatically generates meshes, deformers, head XYZ angles, blinking, eye gaze clipping, lip-sync, and hair physics!
4. **Preview with Physics:**
   - Open **`Modeling → Open Physics/Scene Blending Settings`** to test head movement, blinking, mouth movement, and smooth swaying on `HairFront`, `HairSide_L/R`, and `HairBack`.
5. **Export as `.moc3` & Load into Studio:**
   - Click **`File → Export For Runtime → Export as moc3 file`** (SDK 4.0 / 4.2 / 5.0).
   - Check **Export Model Settings file (`.model3.json`)**, **Export Texture Atlas**, and **Export Physics settings file (`.physics3.json`)**.
   - **Option A (Permanent built-in model):** Save directly into `app/public/live2d/models/Kazusa/` with the main settings file named `Kazusa.model3.json`:
     ```text
     app/public/live2d/models/Kazusa/
     ├── Kazusa.model3.json
     ├── Kazusa.moc3
     ├── Kazusa.physics3.json
     └── Kazusa.2048/
         └── texture_00.png
     ```
   - **Option B (Instant browser drag-and-drop):** Zip the exported folder (e.g. `Kazusa_Live2D.zip`) and **drag and drop** it straight onto the VTuber Studio web app! The Studio extracts it locally in RAM via `JSZip` and boots Kazusa immediately on the official Live2D Cubism Core WebAssembly engine.

---

### Tiếng Việt — Quy trình 5 phút chi tiết (Live2D Cubism Editor bản Free, Windows)

1. **Cài đặt Live2D Cubism Editor (bản Free dùng đầy đủ):**
   Tải tại [live2d.com/en/download/cubism-editor](https://www.live2d.com/en/download/cubism-editor/).
2. **Mở file PSD:**
   Kéo thả `assets/exports/character_live2d_ready.psd` trực tiếp vào Cubism Editor. Toàn bộ 8 nhóm và 25 layer RGBA sạch (mặt đã inpaint sạch không bóng ma, tóc mái, tóc mai, mắt tách tròng trắng/mống mắt/lông mi, lông mày, mũi, miệng 3 lớp, cổ, thân áo, tóc sau) sẽ tự động chuyển thành ArtMesh.
3. **Tự động Rig bằng `Apply Template` (2 phút):**
   - Chọn **`File → Apply Template`**.
   - Chọn mẫu **Female Standard** (mẫu nhân vật nữ tiêu chuẩn).
   - Trong cửa sổ ánh xạ, ghép các layer của Kazusa (`FaceBase`, `HairFront`, `HairSide_L/R`, `EyeWhite_L/R`, `Iris_L/R`, `EyeLashUpper_L/R`, `EyeBrow_L/R`, `Mouth*`, `Neck`, `BodyTorso`, `HairBack`) theo đúng bảng ở trên.
   - Nhấn **OK** — Cubism sẽ tự động tạo lưới, deformer xoay đầu XYZ, chớp mắt, đảo mắt, nhép miệng và vật lý tóc!
4. **Kiểm tra Physics (Vật lý tóc & chuyển động):**
   - Mở **`Modeling → Open Physics/Scene Blending Settings`** để kéo chuột kiểm tra độ mượt của tóc mái, hai lọn tóc mai dài và tóc sau.
5. **Xuất file `.moc3` & Nạp thẳng vào Studio:**
   - Chọn **`File → Export For Runtime → Export as moc3 file`** (SDK 4.0 / 4.2 / 5.0).
   - Tích chọn **Export Model Settings file (`.model3.json`)**, **Export Texture Atlas**, và **Export Physics settings file (`.physics3.json`)**.
   - **Cách A (Tích hợp sẵn vào Studio):** Lưu trực tiếp vào thư mục `app/public/live2d/models/Kazusa/` với tên file chính là `Kazusa.model3.json`.
   - **Cách B (Kéo thả tức thì trên trình duyệt):** Nén thư mục vừa xuất thành file `.zip` rồi **kéo thả trực tiếp** vào cửa sổ trình duyệt của VTuber Studio. Studio sẽ tự giải nén trên RAM bằng `JSZip` và chạy Kazusa ngay lập tức trên Live2D Cubism Core thật!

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
