# 3D VRM Models Directory (`assets/models/`)

Thư mục này lưu trữ các tệp mô hình 3D định dạng `.vrm` (và các tệp trung gian `.glb` / `.fbx` trong quá trình xử lý hậu kỳ với Blender). Theo mặc định trong [`.gitignore`](../../.gitignore), các tệp nhị phân mô hình dung lượng lớn (`*.vrm`, `*.glb`, `*.fbx`) không được commit lên Git để giữ repository nhẹ và tránh xung đột bản quyền asset.

---

## 1. Cách nạp mô hình vào VTuber Studio Web App

Bạn có **2 cách** để hiển thị nhân vật `.vrm` trong ứng dụng Web Studio (`app/`):

### Cách A: Tự động tải khi mở app (Khuyên dùng cho OBS Browser Source)
Sao chép hoặc tạo symlink tệp VRM đã hoàn thiện sang `app/public/models/avatar.vrm`:

```bash
# Sao chép trực tiếp
cp assets/models/avatar_vn.vrm app/public/models/avatar.vrm

# Hoặc tạo symbolic link (Linux / macOS)
ln -sf ../../../assets/models/avatar_vn.vrm app/public/models/avatar.vrm
```

Khi khởi chạy (`npm run dev` hoặc bản build production), VTuber Studio sẽ tự động thăm dò `/models/avatar.vrm`. Nếu chưa có tệp này, ứng dụng sẽ tự động hiển thị **3D Stylized Mature VN Bust Placeholder** mà không phát sinh lỗi.

### Cách B: Kéo-thả trực tiếp vào trình duyệt (Drag & Drop)
1. Mở VTuber Studio trong trình duyệt (`http://localhost:5173`).
2. Kéo tệp `.vrm` bất kỳ từ máy tính và thả thẳng vào khung hình 3D (hoặc bấm nút **Load `.vrm`** trên thanh điều khiển).
3. Mô hình được nạp cục bộ ngay trên trình duyệt bằng `URL.createObjectURL` — không upload lên máy chủ ngoài.

---

## 2. Hỗ trợ phiên bản VRM & Chuẩn Expression

| Tiêu chuẩn | Mức hỗ trợ | Ghi chú kỹ thuật |
|---|---|---|
| **VRM 1.0** (Khuyên dùng) | Đầy đủ | Hỗ trợ chuẩn `MToon 1.0`, `SpringBone 1.0`, `VRMExpression` (`aa`, `ih`, `ou`, `ee`, `oh`, `blinkLeft`, `blinkRight`, `lookUp/Down/Left/Right`, `happy`, `sad`, `relaxed`, `surprised`, `angry`). |
| **VRM 0.x** (VRoid cũ / legacy) | Đầy đủ | Tự động xoay trục với `VRMUtils.rotateVRM0(vrm)` và ánh xạ tương thích ngược các BlendShape (`A/I/U/E/O`, `Blink_L/R`, `Joy`, `Sorrow`, `Fun`). |
| **ARKit 52 Blendshapes** | Khuyên dùng | Nên gắn thêm bộ 52 ARKit Blendshapes (qua HANA_Tool hoặc Blender Shape Keys) để khai thác tối đa độ mượt biểu cảm lông mày, khóe mắt và khẩu hình từ MediaPipe. |

---

## 3. Ngân sách Polycount & Hiệu năng Real-Time (60 FPS)

Để đảm bảo tốc độ khung hình ổn định **60 FPS** khi chạy song song MediaPipe FaceLandmarker + Three.js + OBS Studio:

| Thành phần Mesh | Ngân sách khuyến nghị | Ghi chú tối ưu |
|---|---|---|
| **Tổng toàn mô hình** | **<= 70,000 triangles** (lý tưởng 40,000–60,000 tris) | Ngưỡng cảnh báo mặc định trong `scripts/blender/inspect_vrm.py`. |
| Đầu & Khuôn mặt (Face + Eyes + Mouth) | 8,000 – 15,000 tris | Giữ topology sạch quanh mí mắt và môi để biến dạng BlendShape mịn; áp dụng Anime Face Normal Transfer. |
| Tóc dài qua eo (Hair) | 12,000 – 20,000 tris | Tách nhóm tóc mái, tóc mai và tóc sau lưng thành các chuỗi SpringBone độc lập. |
| Đầm trắng dạ hội nhiều tầng & Hoa hồng hông | 15,000 – 28,000 tris | Dùng Decimate / Retopology nếu điêu khắc từ AI (Hunyuan3D / Tripo3D / Meshy); xóa phần mesh cơ thể bị che khuất bên trong váy. |
| Băng đô ren + cụm voan trắng & Găng tay | 3,000 – 7,000 tris | Ưu tiên alpha-cutout / alpha-blend sạch cho ren và voan mỏng bên trái đầu (bên phải người xem). |
| Số lượng Material / Draw Calls | **<= 12 materials** | Gộp atlas texture cho các phần phụ kiện ren nếu vượt quá 15 materials. |
| Độ phân giải Texture | **1024×1024 – 2048×2048** | Mặt và mắt giữ 2048×2048 cho nét sắc sảo; phụ kiện dùng 1024×1024. |

---

## 4. Quy ước đặt tên tệp (Naming Conventions)

Áp dụng quy ước đặt tên thống nhất giúp pipeline Blender CLI và Web Studio hoạt động trơn tru:

| Tên tệp | Vai trò trong Pipeline |
|---|---|
| `avatar_raw.vrm` | Bản xuất thô trực tiếp từ VRoid Studio hoặc sau khi ghép váy AI trong Blender (chưa chạy post-processing). |
| `avatar.vrm` | Bản đầu vào tiêu chuẩn cho lệnh kiểm tra `inspect_vrm.py` và xử lý `apply_vn_look.py`. |
| `avatar_vn.vrm` | Bản thành phẩm đã chạy `apply_vn_look.py` (đã áp dụng Anime Face Normal Transfer, viền tóc `#1E1533`, viền đầm `#9BA8CC`, rim light `#7A8CFF`, khử bóng nhựa). |
| `avatar_v2_vn.vrm` | Phiên bản lặp (versioned) khi tinh chỉnh lại váy, tóc hoặc SpringBone colliders. |
| `gown_sculpt_raw.glb` | Mesh váy/voan thô xuất từ công cụ AI 3D trước khi retopology và gắn rig trong Blender. |

---

## 5. Kiểm tra chất lượng trước khi đưa vào Studio

Sau khi đặt tệp `.vrm` vào thư mục này, hãy chạy bộ kiểm tra và chuẩn hóa Visual Novel:

```bash
# 1. Kiểm tra polycount, xương Humanoid, ARKit 52 / VRM Blendshapes và SpringBone Colliders
blender --background --python scripts/blender/inspect_vrm.py -- \
  --input assets/models/avatar.vrm \
  --format markdown \
  --output report.md

# 2. Áp dụng Anime Face Normal Transfer và chuẩn hóa shader MToon Visual Novel
blender --background --python scripts/blender/apply_vn_look.py -- \
  --input assets/models/avatar.vrm \
  --output assets/models/avatar_vn.vrm
```

Xem chi tiết cách tạo mô hình đúng tỷ lệ trưởng thành (7–7.5 đầu) tại [`docs/MODEL_CREATION_GUIDE.md`](../../docs/MODEL_CREATION_GUIDE.md) và đặc tả nghệ thuật tại [`docs/SPEC.md`](../../docs/SPEC.md).
