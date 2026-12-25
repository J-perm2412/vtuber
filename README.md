# 3D VRM VTuber Studio & Post-Production Pipeline

Một hệ thống trọn gói để **tạo, hậu kỳ và trình diễn livestream nhân vật 3D VRM** theo phong cách **Mature Japanese Visual Novel** (đầu thập niên 2010 — thẩm mỹ *WHITE ALBUM 2*: tỷ lệ trưởng thành **7–7.5 đầu**, ánh mắt hạnh nhân chuyển sắc `#2D2654` → `#5FD0E6`, tóc đen dài ánh tím `#3E2B6B`, đầm trắng dạ hội trễ vai nhiều tầng và ánh sáng viền xanh tím `#7A8CFF`).

| Ảnh nguồn tham chiếu (`source_character.png`) | Bảng 3 góc Mature VN (`turnaround_mature.png`) |
| :---: | :---: |
| ![Source Reference](assets/ref/source_character.png) | ![Mature 3-View Turnaround](assets/ref/turnaround_mature.png) |

---

## Tính năng chính

- **VTuber Studio Web App (`app/`)**: Xây dựng trên Vite + React + TypeScript + Three.js + `@pixiv/three-vrm` v3.x + `@mediapipe/tasks-vision`.
  - Hỗ trợ nạp `.vrm` (VRM 1.0 & VRM 0.x) qua kéo-thả trực tiếp hoặc tự động tải từ `app/public/models/avatar.vrm`, kèm **3D Stylized Mature VN Bust Placeholder** dựng sẵn khi chưa nạp tệp.
  - **Demo Mode (No Webcam)** hoạt động mặc định ngay khi mở app (xoay đầu, chớp mắt, đảo mắt, nhép miệng tự nhiên) + **Webcam MediaPipe ARKit 52** + **Web Audio Lip-Sync fallback**.
  - Bộ lọc mượt thích ứng **One-Euro Filter**, phân bổ xoay **30% Neck / 70% Head**, nhịp thở tự nhiên và mô phỏng vật lý **SpringBone** cho tóc dài & cụm voan.
  - Khung máy chân dung `FOV ~32°`, đèn viền **Blue-Violet Rim Light (`#7A8CFF`)**, **Bloom** dịu, **Floating Light Particles**, cùng 3 chế độ nền: **Midnight Piano Gradient**, **Transparent Alpha** và **Chroma Key `#00FF00`**.
- **Headless Blender CLI Pipeline (`scripts/blender/`)**:
  - `inspect_vrm.py`: Kiểm tra tự động ngân sách polycount (`<= 70,000 tris`), bộ xương Humanoid, 52 ARKit / VRM Blendshapes và SpringBone Colliders vùng cổ/ngực/vai.
  - `apply_vn_look.py`: Tự động chạy **Anime Face Normal Transfer** (xóa bóng gắt sống mũi & hốc mắt), chuẩn hóa MToon 1.0 / Principled BSDF (viền tóc `#1E1533`, viền đầm `#9BA8CC`, viền da `#8E7370`, rim light `#7A8CFF`, cấm viền `#000000`, khử bóng nhựa).
- **Tài liệu & Asset Tham chiếu (`docs/`, `assets/`)**: Đặc tả kiến trúc/nghệ thuật đầy đủ và hướng dẫn thông số VRoid Studio + Prompt AI Hybrid Workflow chi tiết.

---

## Cấu trúc Repository

```text
.
├── app/                          # 3D VRM VTuber Studio Web App (Vite + React + TS + Three.js)
│   ├── public/models/            # Đặt avatar.vrm tại đây để app tự động nạp khi khởi chạy
│   └── src/
│       ├── tracking/             # One-Euro Filter, 30/70 Head-Neck, ARKit->VRM Mapper, Demo/Webcam/Audio + Vitest
│       ├── vrm/                  # VRMLoader (VRM 0.x/1.0) & Mature VN 3D Bust Placeholder
│       ├── vfx/                  # VN Lighting, #7A8CFF Rim Light, Bloom, Light Particles, Backdrops
│       └── ui/                   # Collapsible OBS-ready Studio HUD & Hotkeys
├── scripts/blender/              # Headless Blender CLI post-production pipeline
│   ├── inspect_vrm.py            # Kiểm tra polycount, rig, ARKit/VRM blendshapes & SpringBone colliders
│   ├── apply_vn_look.py          # Anime Face Normal Transfer & MToon/Principled VN shader pipeline
│   └── test_scripts.py           # Unit tests với mock bpy (chạy không cần cài Blender)
├── assets/
│   ├── ref/
│   │   ├── source_character.png  # Ảnh nhân vật gốc tham chiếu
│   │   └── turnaround_mature.png # Bảng 3 góc Front / Side / Back tỷ lệ trưởng thành (A-pose)
│   └── models/
│       └── README.md             # Hướng dẫn đặt tệp .vrm, ngân sách polycount & quy ước tên
├── docs/
│   ├── SPEC.md                   # Đặc tả kiến trúc hệ thống, bảng màu, tỷ lệ 7–7.5 đầu & shader/collider
│   └── MODEL_CREATION_GUIDE.md   # Bảng thông số VRoid Studio, Prompt AI 3-view & quy trình Blender Hybrid
├── .gitignore
└── README.md
```

---

## 1. Quick Start — VTuber Studio Web App

Yêu cầu: **Node.js 20+** (hoặc 22 LTS).

```bash
cd app
npm install
npm run dev
```

Mở trình duyệt tại `http://localhost:5173`.

- **Demo Mode (Không cần Webcam)**: Hoạt động mặc định (`?mode=demo`) để bạn kiểm thử ngay chuyển động 3D, biểu cảm, ánh sáng viền và OBS mà không cần kết nối camera.
- **Nạp mô hình `.vrm`**: Kéo-thả trực tiếp tệp `.vrm` vào khung hình 3D, hoặc chép tệp vào `app/public/models/avatar.vrm` để tự động nạp khi mở trang (chi tiết tại [`assets/models/README.md`](assets/models/README.md)).

### Chạy Kiểm thử & Build Production

```bash
cd app
npm test          # Chạy bộ unit test Vitest (One-Euro Filter, Head/Neck 30/70, ARKit->VRM Mapper)
npm run build     # Kiểm tra TypeScript strict (tsc --noEmit) và đóng gói production (dist/)
```

---

## 2. Chạy Headless Blender CLI Pipeline (`scripts/blender/`)

Yêu cầu **Blender 4.x** (kèm *VRM Add-on for Blender* nếu xuất trực tiếp `.vrm`; tự động fallback sang `.glb` nếu chưa cài add-on).

### 2.1. Kiểm tra chất lượng mô hình (`inspect_vrm.py`)

```bash
blender --background --python scripts/blender/inspect_vrm.py -- --input assets/models/avatar.vrm --format markdown --output report.md
```

- Tùy chọn `--format json` để xuất báo cáo dạng JSON; bỏ `--output` để in trực tiếp ra `stdout`.

### 2.2. Áp dụng Anime Face Normal Transfer & VN Look (`apply_vn_look.py`)

```bash
blender --background --python scripts/blender/apply_vn_look.py -- --input assets/models/avatar.vrm --output assets/models/avatar_vn.vrm
```

Tùy chọn màu sắc nâng cao (mặc định theo đúng bảng màu Visual Novel):
- `--hair-outline "#1E1533"` · `--dress-outline "#9BA8CC"` · `--rim-color "#7A8CFF"` · `--rim-strength 0.65` · `--face-mesh <tên_mesh>`

### 2.3. Chạy Unit Test Python không cần cài Blender

Bộ kiểm thử sử dụng mock `bpy` chạy độc lập với Python 3 chuẩn:

```bash
python3 -m unittest discover -s scripts/blender -v
```

---

## 3. Tích hợp vào OBS Studio (Browser Source)

### Bước 1: Tạo Browser Source
1. Trong **OBS Studio**, chọn **Sources → `+` → Browser**, đặt tên (ví dụ: `VN VTuber Avatar`).
2. Nhập **URL** theo chế độ nền bạn muốn:
   - **Nền trong suốt Alpha trực tiếp (Khuyên dùng)**:
     ```text
     http://localhost:5173/?bg=transparent&hud=0
     ```
   - **Chroma Key phông xanh chuẩn `#00FF00`** *(nếu muốn dùng bộ lọc Chroma Key của OBS)*:
     ```text
     http://localhost:5173/?bg=chroma&hud=0
     ```
   - **Kiểm thử nhanh với Demo Mode không cần webcam**:
     ```text
     http://localhost:5173/?mode=demo&bg=transparent&hud=0
     ```

### Bước 2: Thiết lập cấu hình OBS khuyến nghị
- **Width**: `1920` · **Height**: `1080`
- **Use custom frame rate**: bật và đặt **FPS = `60`**
- **Custom CSS** *(giữ nền trong suốt tuyệt đối, không viền cuộn)*:
  ```css
  body {
    background-color: rgba(0, 0, 0, 0);
    margin: 0 auto;
    overflow: hidden;
  }
  ```
- *(Nếu dùng chế độ `?bg=chroma&hud=0`)*: Chuột phải vào Browser Source → **Filters → `+` → Chroma Key** → chọn **Key Color Type: Green** (`#00FF00`).
- Nên bật **Hardware Acceleration** cho Browser Source trong *OBS Settings → Advanced* để giữ mượt 60 FPS.

### Bước 3: URL Query Parameters & Phím tắt (Hotkeys)

| URL Query Param | Giá trị | Mô tả |
|---|---|---|
| `?mode=` | `demo` \| `webcam` \| `audio` | Chọn nguồn tracking khi tải trang (mặc định `demo`). |
| `?bg=` | `transparent` \| `chroma` \| `piano` | Chọn nền Alpha trong suốt, phông xanh `#00FF00`, hoặc Midnight Piano. |
| `?hud=` | `0` \| `1` | Truyền `0` để ẩn sẵn toàn bộ HUD cho OBS Browser Source. |

| Phím tắt | Chức năng |
|---|---|
| **`H`** | Bật / Tắt toàn bộ giao diện HUD (chỉ để lại nhân vật 3D sạch) |
| **`1`** | Biểu cảm **Gentle Smile** (mỉm cười dịu dàng) |
| **`2`** | Biểu cảm **Melancholic** (trầm lắng, hơi u sầu kiểu VN) |
| **`3`** | Biểu cảm **Soft Blush** (ửng hồng nhẹ) |
| **`4`** | Biểu cảm **Surprised** (ngạc nhiên nhẹ) |
| **`5`** | Biểu cảm **Closed Eyes** (nhắm mắt êm dịu) |
| **`0`** | Quay về trạng thái **Neutral** (xóa biểu cảm thủ công) |

> **Mẹo OBS**: Khi muốn chỉnh góc máy, đèn viền `#7A8CFF` hoặc kích hoạt phím tắt ngay trong OBS, chuột phải vào Browser Source chọn **Interact**, bấm **`H`** để hiện HUD tinh chỉnh, lưu Preset Camera, sau đó bấm **`H`** lần nữa để ẩn HUD.

---

## 4. Tài liệu Chi tiết

- [`docs/SPEC.md`](docs/SPEC.md) — Kiến trúc hệ thống (Mermaid), bảng màu Hex đầy đủ, bảng tỷ lệ **7–7.5 đầu**, đặc tả MToon / Anime Face Normal Transfer và SpringBone Colliders.
- [`docs/MODEL_CREATION_GUIDE.md`](docs/MODEL_CREATION_GUIDE.md) — Bảng thông số **VRoid Studio** chống mặt chibi/trẻ con, bộ **English Prompt + Negative Prompt** tạo Turnaround Sheet 3 góc & Hybrid AI 3D Sculpt, và hướng dẫn hậu kỳ Blender từng bước.
- [`assets/models/README.md`](assets/models/README.md) — Quy ước đặt tên mô hình `.vrm`, cách tự động nạp / kéo-thả và ngân sách polycount 60 FPS.
