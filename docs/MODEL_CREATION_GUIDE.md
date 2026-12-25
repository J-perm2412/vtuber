# Hướng dẫn Tạo Mô hình 3D VRM Phong cách Mature Visual Novel (`MODEL_CREATION_GUIDE.md`)

Hướng dẫn thực chiến này giúp bạn xây dựng mô hình nhân vật 3D `.vrm` trung thành tuyệt đối với ảnh tham chiếu [`assets/ref/source_character.png`](../assets/ref/source_character.png) và bảng 3 góc [`assets/ref/turnaround_mature.png`](../assets/ref/turnaround_mature.png) theo **Hybrid Workflow**:

> **VRoid Studio** *(đầu, mắt, tóc dài, bộ xương Humanoid & biểu cảm trưởng thành 7–7.5 đầu)*
> **+** **AI 3D Sculpt (Hunyuan3D / Tripo3D / Meshy)** *(đầm trắng dạ hội trễ vai nhiều tầng, hoa hồng hông trái & cụm voan ren bên trái đầu)*
> **+** **Blender Post-Production CLI** *(gắn rig, xóa lưới thừa, thêm ARKit 52, Anime Face Normal Transfer & MToon shader chuẩn VN)*

---

## Phần 1: Thoát khỏi "Cái bẫy Mặt Trẻ Con / Chibi" trong VRoid Studio

Mẫu nhân vật nữ mặc định của **VRoid Studio** (v1.2x / v2.x) được thiết kế theo tỷ lệ anime moe phổ thông (~5.8 đầu, mắt to tròn, má bầu, cổ ngắn). Để đạt được thần thái **thiếu nữ 17–19 tuổi, mảnh mai, điềm tĩnh kiểu Visual Novel đầu thập niên 2010 (*WHITE ALBUM 2*)**, hãy giữ 5 nguyên tắc vàng trước khi kéo thanh trượt:

1. **Thu nhỏ đầu & Kéo dài cổ/thân**: Đầu phải gọn (tỷ lệ toàn thân đạt **7.0 – 7.5 đầu**), cổ mảnh và dài để khoe vòng cổ ren trắng (`high white lace choker`).
2. **Dẹt dọc – Kéo ngang đôi mắt**: Đôi mắt phải có dáng **hạnh nhân thanh mảnh (almond-shaped)**, tuyệt đối **không** kéo to chiều dọc mắt hay tròng mắt.
3. **Mặt trái xoan thon – Cằm V-line gọn**: Gọt bớt chiều ngang má và xương hàm dưới, kéo dài nhẹ khoảng cách từ mắt xuống cằm (mid-face) để tạo vẻ trưởng thành.
4. **Hạ độ nổi sống mũi & Khử bóng gắt**: Không đẩy sống mũi nhô nhọn 3D quá mức dễ tạo vệt bóng đen dưới đèn; dùng Anime Face Normal Transfer ở Phần 4 để mặt sáng mịn như tranh 2D.
5. **Tắt viền đen `#000000` ngay từ VRoid**: Đặt viền tóc tím than `#1E1533`, viền đầm trắng xanh xám `#9BA8CC`, viền da nâu hồng `#8E7370`.

---

## Phần 2: Bảng Thông số Chi tiết VRoid Studio (Mature VN Calibration)

> **Lưu ý thang đo VRoid Studio**: Các giá trị bên dưới sử dụng thang thanh trượt tiêu chuẩn của VRoid Studio (nhiều thanh trượt hỗ trợ nhập tay vượt ngưỡng `-100` đến `+100`, hoặc khoảng `0`–`100` tùy phiên bản). Hãy dùng ảnh [`assets/ref/turnaround_mature.png`](../assets/ref/turnaround_mature.png) đặt song song ở góc nhìn chính diện (`FOV ~32°`) để đối chiếu khi tinh chỉnh.

### 2.1. Khuôn mặt & Cấu trúc Đầu (`Face > Face Set / Face Outline / Chin / Jaw`)

| Nhóm / Tham số VRoid Studio | Giá trị khuyến nghị | Tác dụng & Lý do hiệu chỉnh |
|---|---|---|
| **Face Preset khởi đầu** | `Cool` / `Mature` (tuyệt đối không chọn `Cute`) | Tạo khung xương hàm thon và vị trí mắt cao sẵn. |
| **Head Size (Toàn bộ đầu)** | `-20` đến `-30` (nhập tay nếu cần) | Thu nhỏ đầu so với cơ thể để đạt tỷ lệ **7–7.5 đầu**. |
| **Face Width (Chiều rộng mặt)** | `-18` đến `-25` | Tạo dáng trái xoan thon dài, loại bỏ khuôn mặt tròn. |
| **Cheek Roundness / Chubbiness** | `-45` đến `-65` | **Quan trọng**: Triệt tiêu hoàn toàn má phúng phính kiểu trẻ con. |
| **Chin Length (Chiều dài cằm)** | `+15` đến `+25` | Kéo dài phần mặt dưới hợp lý, tạo nét thiếu nữ 18–19 tuổi. |
| **Chin Width / Sharpness (V-line)** | Width `-20` / Tip `+10` | Tạo đường cằm V-line mảnh mai, thanh tú (không nhọn quá lố). |
| **Jaw Line Height / Width** | Height `+12` / Width `-25` | Đường viền hàm vuốt mượt, gọn từ tai xuống cằm. |
| **Face Vertical Length (Chiều dài mặt)** | `+10` đến `+18` | Cân bằng tỷ lệ `Width : Height ≈ 1 : 1.40`. |

### 2.2. Mắt, Mống mắt & Lông mày (`Face > Eyes / Iris / Eyebrows / Nose / Mouth`)

| Nhóm / Tham số VRoid Studio | Giá trị khuyến nghị | Tác dụng & Lý do hiệu chỉnh |
|---|---|---|
| **Eye Size (Kích thước tổng mắt)** | `-22` đến `-32` | Ngăn mắt to tròn kiểu moe/chibi. |
| **Eye Width (Chiều ngang mắt)** | `+20` đến `+30` | Kéo dài đuôi mắt ngang tạo dáng **hạnh nhân trưởng thành**. |
| **Eye Height (Chiều cao mắt)** | `-25` đến `-35` | Giữ độ mở mắt điềm tĩnh, hơi trầm tư, có mí trên thanh mảnh. |
| **Eye Tilt / Outer Corner Angle** | `-5` đến `+6` (hơi ngang/dịu) | Không xếch dữ, cũng không sụp quá mức kiểu trẻ con khóc nhè. |
| **Eye Vertical Position** | `+10` đến `+18` | Nâng đường mắt lên khoảng 47% chiều cao đầu, tránh trán sân bay. |
| **Eye Spacing (Khoảng cách 2 mắt)** | `+5` đến `+12` | Đảm bảo khoảng cách giữa hai khóe mắt trong bằng đúng 1 mắt. |
| **Iris Scale (Kích thước tròng mắt)** | `-25` đến `-35` (Height `-15`) | Tròng mắt gọn bên trong khe mắt hạnh nhân, lộ đủ tròng trắng thanh lịch. |
| **Iris Vertical Position** | `+5` đến `+10` | Tròng hơi áp nhẹ mi trên tạo ánh nhìn bình thản, hơi u sầu. |
| **Pupil Scale (Đồng tử)** | `-10` đến `-15` | Đồng tử rõ nét, sắc sảo, không đen đặc như búp bê. |
| **Iris Texture Gradient (Custom PNG 1024+)** | Nửa trên `#2D2654` → Vành dưới `#5FD0E6` | Tạo chuyển sắc tím chàm sâu sang xanh lơ ngọc + 2 đốm sáng trắng nhỏ gọn. |
| **Eyelashes (Lông mi)** | Dáng mảnh, dày đều ở viền mí trên, màu `#1E1533` | Nét vẽ sắc sảo kiểu CG Visual Novel, không dày cục. |
| **Nose Bridge Height / Width** | Height `+8` / Width `-30` / Tip `-15` | Sống mũi thon mảnh khi nhìn nghiêng (Side view), không thô ở Front view. |
| **Eyebrow Arch / Angle / Thickness** | Thickness `-30` / Angle `-4` / Position `-8` | Lông mày thanh mảnh, gần thẳng và hơi dịu nhẹ ở đuôi tạo thần thái nội tâm. |
| **Mouth Width / Position** | Width `-12` / Vertical Position `+8` | Khuôn miệng nhỏ nhắn, tự nhiên, môi khép hờ dịu dàng. |

### 2.3. Tỷ lệ Cơ thể (`Body > Height / Neck / Shoulders / Torso`)

| Nhóm / Tham số VRoid Studio | Giá trị khuyến nghị | Tác dụng & Lý do hiệu chỉnh |
|---|---|---|
| **Overall Height (Chiều cao)** | `+30` đến `+50` (~165–168 cm quy đổi) | Tạo vóc dáng cao ráo, thanh lịch của nghệ sĩ hòa nhạc. |
| **Head-to-Body Ratio** | Kết hợp Head `-25` + Body Height `+40` | Đạt chuẩn **7.0 – 7.5 đầu** (đo từ đỉnh sọ đến gót chân). |
| **Neck Length (Chiều dài cổ)** | `+28` đến `+40` | Cổ cao thanh thoát để mang vòng cổ ren trắng cao không bị rụt. |
| **Neck Thickness (Độ dày cổ)** | `-20` đến `-30` | Cổ mảnh mai, hài hòa với khuôn mặt V-line. |
| **Shoulder Width (Độ rộng vai)** | `-5` đến `+5` (cân đối 1.7× bề rộng đầu) | Bờ vai thanh mảnh, tôn dáng tay áo trễ vai và xương quai xanh. |
| **Arm / Leg Length** | Arm `+15` / Leg `+25` | Găng tay opera dài qua khuỷu và tùng váy dài chạm sàn trông thanh thoát. |

### 2.4. Tóc dài, Ánh tím Sheen & Cấu hình Rim / Outline trong VRoid (`Hair` & `Look`)

| Hạng mục | Cấu hình chi tiết |
|---|---|
| **Base Hair Color** | `#1A162B` (Đen ánh tím đêm — tránh `#000000`) |
| **Hair Shade Color** | `#100D1D` (Bóng tím than sâu) |
| **Hair Highlight / Sheen** | `#3E2B6B` (Dải highlight tím trầm mượt vòng qua đỉnh và thân tóc, tắt độ bóng nhựa gắt) |
| **Kiểu tóc (Hairstyle)** | Tóc mái thưa tự nhiên (`wispy straight bangs`) lộ nhẹ chân mày; 2 lọn tóc mai mỏng dài qua vai; lớp tóc sau thẳng mượt dài quá eo đến hông, ngọn tỉa nhọn mảnh. |
| **Look > Rim Light** | Màu `#7A8CFF`, Intensity `0.45 – 0.65`, Lift `0.05` (sẽ tinh chỉnh đồng nhất lần cuối qua `apply_vn_look.py`). |
| **Look > Outlines** | Tóc: `#1E1533` (width `~0.18`) · Đầm/Ren/Găng tay: `#9BA8CC` (width `~0.14`) · Da: `#8E7370` (width `~0.09`). |
| **Look > Shading Hardness** | Mềm vừa phải (`0.75 – 0.85`), đặt `Shadow Receive` trên mặt rất thấp để giữ mặt sáng mịn. |

> Sau khi hoàn tất đầu, thân cơ bản và mái tóc trong VRoid Studio (có thể mặc tạm đồ lót/body nền để xuất rig chuẩn), xuất ra tệp **`assets/models/avatar_raw.vrm`** (chọn **VRM 1.0**, giữ nguyên tùy chọn không gộp lưới mặt với thân để dễ chạy Normal Transfer).

---

## Phần 3: Hybrid Workflow — Prompt AI Turnaround & Ghép Đầm Dạ Hội 3D

Các bộ váy dạ hội bèo nhún nhiều tầng (multi-tiered ruffled ballgown), hoa hồng vải 3D ở hông và cụm voan ren xếp nếp nghiêng trên đầu vượt xa giới hạn của trình dựng quần áo trong VRoid Studio. Giải pháp tối ưu là tạo bảng 3 góc chuẩn (hoặc dùng ngay [`assets/ref/turnaround_mature.png`](../assets/ref/turnaround_mature.png)) rồi dựng 3D mesh váy bằng AI và ghép vào bộ xương VRoid trong Blender.

### 3.1. Bộ Prompt Tiếng Anh Chuẩn Sản xuất (Turnaround Sheet 3 Góc)

#### A. Prompt cho Stable Diffusion XL / Illustrious / Pony / Flux / Nano Banana (Gemini)
*(Khuyên dùng tỷ lệ khung hình `16:9`, kết hợp ảnh gốc [`assets/ref/source_character.png`](../assets/ref/source_character.png) làm Image Reference / IP-Adapter với weight `0.65–0.75`)*

```text
masterpiece, best quality, anime character reference sheet, orthographic 3-view turnaround sheet, front view, side profile view, back view, aligned horizontally, full body head to toe, standing upright in symmetrical neutral A-pose, arms slightly away from sides, mature early-2010s Japanese visual novel art style, WHITE ALBUM 2 aesthetic, flat clean anime cel shading, crisp fine colored lineart, dark plum-violet hair outlines (#1E1533), soft periwinkle-gray dress outlines (#9BA8CC), plain flat pale cool-white studio background (#F2F4F8), even diffuse studio lighting, tall graceful 18-year-old young-adult female, 7.5 heads tall proportion, small proportional head, long slender neck, slender oval elongated face, delicate V-line chin, thin slender nose bridge, mature almond-shaped horizontally elongated eyes, calm gentle subtly melancholic gaze, deep violet-indigo upper iris (#2D2654) transitioning to cool cyan-aqua lower rim (#5FD0E6), very long sleek straight black hair flowing past the waist with deep violet highlight sheen (#3E2B6B), light natural wispy straight bangs, thin white lace headband with translucent pleated white tulle and lace ruffle cluster angled on the character's left side, high scalloped white lace choker collar, off-shoulder pure white formal concert ballgown, ruffled off-shoulder arm sleeves, fitted white satin bodice with delicate lace trim, large sculpted white fabric rose corsage at the character's left hip, dramatic multi-tiered cascading ruffled floor-length white skirt, long fitted white satin opera gloves above elbows with lace trim
```

#### B. Strict Negative Prompt (Bắt buộc dùng để chặn mặt chibi & bóng nhựa 3D)

```text
chibi, loli, childlike, kid, toddler, babyface, big round eyes, oversized moe eyes, saucer eyes, round face, chubby cheeks, puffy cheeks, short torso, big head, disproportionate 5-head ratio, 3D render, blender plastic shader, glossy plastic skin, harsh specular highlights, dark shadows under eyes, dark nose bridge shadow, heavy nose shadow, thick pure black outlines, #000000 lineart, dramatic rim lighting, dark background, piano, furniture, scenery, dynamic pose, tilted head, crossed arms, holding hands, cropped head, cropped feet, asymmetrical arms, watermark, text clutter, extra fingers, deformed hands, messy sketch
```

#### C. Prompt rút gọn tối ưu cho Midjourney v6 / Niji 6

```text
Orthographic 3-view character turnaround sheet (Front, Side, Back) in symmetrical neutral A-pose, full body head-to-toe aligned horizontally on plain flat pale gray-white background. Mature early-2010s Japanese visual novel anime style (WHITE ALBUM 2 aesthetic), flat clean cel shading, colored fine lineart (no pure black lines). Tall slender 18-year-old young-adult woman, 7.5 heads tall, slender oval face, delicate V-line chin, long slender neck, almond-shaped elongated eyes with deep violet-indigo to cyan-aqua gradient iris, calm melancholic gaze. Very long straight black hair past waist with deep violet sheen, light wispy straight bangs. Thin white lace headband with translucent white tulle cluster on her left side, high white lace choker, off-shoulder multi-tiered ruffled white formal concert ballgown with large white fabric rose on her left hip, long white opera gloves. --ar 16:9 --niji 6 --style raw --no chibi, childlike, big round eyes, chubby cheeks, 3d plastic render, dark nose shadow, black outlines, background scenery
```

### 3.2. Dựng Mesh Đầm & Phụ kiện 3D bằng Hunyuan3D / Tripo3D / Meshy

1. **Tách ảnh 3 góc (Multi-View Input)**: Cắt [`assets/ref/turnaround_mature.png`](../assets/ref/turnaround_mature.png) thành 3 ảnh vuông gọn gàng (`front.png`, `side.png`, `back.png`) hoặc nạp trực tiếp vào chế độ **Multi-View Image-to-3D**:
   - **Hunyuan3D 2.0 / 2.5 (Khuyên dùng cho nếp bèo váy sắc nét)**: chọn chế độ *Multi-View* + bật *Delight / Albedo Texture* để texture váy trắng không bị dính bóng cháy sẵn.
   - **Tripo3D v2.5 / Meshy 5**: bật tùy chọn *Quad Topology* (nếu có) và đặt target polycount ~`35,000`–`45,000` faces cho toàn bộ bộ váy.
2. **Xuất tệp trung gian**: Tải tệp `.glb` (đặt tên `assets/models/gown_sculpt_raw.glb`), chỉ giữ lại **thân đầm trễ vai + tùng váy nhiều tầng + hoa hồng hông trái + vòng cổ ren + băng đô & cụm voan ren**. Phần đầu, mắt, tay và tóc sẽ dùng lưới chuẩn sạch từ VRoid Studio.

### 3.3. Ghép Đầu/Rig VRoid với Đầm AI trong Blender

1. Cài đặt **VRM Add-on for Blender** (từ [vrm-addon-for-blender](https://vrm-addon-for-blender.info/)) phiên bản tương thích Blender 4.x.
2. **Import VRoid Model**: `File > Import > VRM (.vrm)` chọn `assets/models/avatar_raw.vrm`.
3. **Import Mesh Đầm AI**: `File > Import > glTF 2.0 (.glb)` chọn `assets/models/gown_sculpt_raw.glb`.
4. **Tách & Retopology phần trang phục**:
   - Trong `Edit Mode`, xóa phần đầu, tóc và bàn tay trên mesh AI — chỉ giữ lại **đầm dạ hội, hoa hồng hông, vòng cổ ren và băng đô cụm voan**.
   - Áp dụng modifier **`Decimate`** hoặc **`Voxel Remesh + QuadriFlow`** sao cho tổng phần đầm còn **15,000 – 28,000 triangles**, đảm bảo tổng toàn mô hình (đầu + tóc VRoid + đầm AI) **<= 70,000 triangles**.
   - Căn chỉnh vị trí (Scale/Location) khớp khít với bờ vai, cổ và eo của thân VRoid ở tư thế A-pose.
5. **Chuyển trọng số xương (Weight Transfer) & Xóa lưới thừa**:
   - Gắn modifier **`Armature`** cho mesh đầm trỏ về bộ xương VRoid (`Armature`).
   - Dùng **`Data Transfer`** (Vertex Data → Vertex Groups → `Nearest Face Interpolated`) để sao chép trọng số từ thân cơ thể VRoid sang bodice/tay áo trễ vai/găng tay và vòng cổ; sau đó tinh chỉnh nhẹ phần tùng váy gắn vào `Hips` + `UpperLeg` (hoặc tạo xương phụ `SpringBone` cho các tầng bèo ngoài).
   - Gắn **băng đô ren & cụm voan bên trái** làm con (Weight `1.0`) của xương **`Head`**; thêm 2–3 chuỗi xương ngắn cho phần voan rủ để cấu hình SpringBone.
   - **Ẩn/Xóa polygon thân VRoid bên dưới váy** (ngực dưới, bụng, đùi, cẳng chân bị che khuất) để giảm polycount và chống lỗi xuyên da (`poke-through`) khi cử động.
6. **Gắn bộ ARKit 52 Blendshapes (Khuyên dùng)**:
   - Dùng plugin **HANA_Tool** (Unity/Blender) hoặc kiểm tra Shape Keys trên mesh `Face` đủ 52 khóa ARKit (`eyeBlinkLeft/Right`, `jawOpen`, `mouthSmileLeft/Right`, `mouthFunnel`, `mouthPucker`, `mouthStretchLeft/Right`, v.v.) cùng 18 VRM Expressions chuẩn.
7. **Cấu hình SpringBone Colliders**:
   - Đảm bảo có đủ Collider gắn trên **`Head`**, **`Neck`**, **`UpperChest`**, **`Chest`**, **`LeftShoulder`**, **`RightShoulder`** (theo bảng mục 4.2 của [`docs/SPEC.md`](SPEC.md)) và gán nhóm collider đó cho chuỗi tóc dài qua eo và tóc mai.
8. Xuất tệp **`assets/models/avatar.vrm`** (VRM 1.0) để chuyển sang bước hậu kỳ tự động bằng CLI ở Phần 4.

---

## Phần 4: Quy trình Hậu kỳ Tự động bằng Blender CLI (`scripts/blender/`)

Repository đã tích hợp sẵn 2 công cụ dòng lệnh chạy ở chế độ nền (`--background`, không cần mở giao diện Blender nặng nề) để kiểm định chất lượng mô hình và tự động áp dụng phong cách Visual Novel chuẩn.

### Bước 1: Kiểm tra toàn diện mô hình với `inspect_vrm.py`

Chạy lệnh sau từ thư mục gốc repository:

```bash
blender --background --python scripts/blender/inspect_vrm.py -- \
  --input assets/models/avatar.vrm \
  --format markdown \
  --output report.md
```

*(Hoặc xuất định dạng JSON để tích hợp CI/automation bằng `--format json --output report.json`)*

**Các hạng mục báo cáo kiểm tra tự động:**
1. **Geometry & Polycount Budget**: Tổng triangles, polygons, vertices, số lượng materials và cảnh báo nếu vượt ngưỡng **`70,000 triangles`**.
2. **Humanoid Rig Check**: Kiểm tra toàn bộ xương cốt lõi (`hips`, `spine`, `chest`, `neck`, `head`, tay/chân trái phải) và xương mở rộng (`upperChest`, `shoulders`, `eyes`, `fingers`), hỗ trợ mọi quy ước đặt tên (VRM 1.0, VRoid `J_Bip_*`, Mixamo, Blender `.L`/`.R`).
3. **Blendshapes & Expressions Audit**: Đối chiếu đủ **52 ARKit Blendshapes** và **VRM Expressions (1.0 & 0.x)**, báo rõ danh sách khóa đang thiếu và tỷ lệ phần trăm bao phủ.
4. **SpringBone & Hair Collider Audit**: Rà soát cấu hình `spring_bone1` / `secondary_animation` và cảnh báo cụ thể nếu thiếu **Collider vùng ngực (`Chest`/`UpperChest`) hoặc vai (`Shoulder`)** cho mái tóc dài qua eo và cụm voan bên trái.

Mở tệp `report.md` sau khi chạy: nếu thấy cảnh báo thiếu xương, thiếu collider ngực/vai hoặc vượt 70k triangles, hãy quay lại Blender xử lý trước khi sang Bước 2.

### Bước 2: Áp dụng Anime Face Normal Transfer & MToon VN Look với `apply_vn_look.py`

```bash
blender --background --python scripts/blender/apply_vn_look.py -- \
  --input assets/models/avatar.vrm \
  --output assets/models/avatar_vn.vrm
```

Bạn cũng có thể tùy chỉnh tham số màu sắc và mesh khuôn mặt trực tiếp qua CLI:

```bash
blender --background --python scripts/blender/apply_vn_look.py -- \
  --input assets/models/avatar.vrm \
  --output assets/models/avatar_vn.vrm \
  --hair-outline "#1E1533" \
  --dress-outline "#9BA8CC" \
  --rim-color "#7A8CFF" \
  --rim-strength 0.65 \
  --face-mesh Face
```

**Những gì `apply_vn_look.py` tự động thực hiện:**
1. **Anime Face Normal Transfer**: Tự động tạo khối cầu UV Sphere Proxy đặt dịch nhẹ xuống dưới và ra sau tâm khuôn mặt, gắn `DATA_TRANSFER` (`CUSTOM_NORMAL`, `POLYINTERP_NEAREST`) lên mesh khuôn mặt để xóa sạch bóng gãy ở sống mũi và hốc mắt, sau đó apply modifier và dọn dẹp khối proxy.
2. **Phân loại & Chuẩn hóa Vật liệu Visual Novel**: Tự động phân nhóm `hair`, `dress`, `skin`, `eye`, `lace_accessory` và thiết lập đồng bộ cho cả **MToon 1.0** lẫn **Principled BSDF fallback**:
   - Viền tóc `#1E1533` (`width 0.0018`), giữ sheen tím `#3E2B6B`.
   - Viền đầm trắng & voan `#9BA8CC` (`width 0.0014`).
   - Viền da `#8E7370` (`width 0.0009`), nâng `shading_shift_factor` để mặt sáng dịu.
   - Đèn viền **Blue-Violet Rim Light `#7A8CFF`** (`fresnel power 4.0–5.0`, cường độ theo `--rim-strength`).
   - Khử bóng nhựa Principled (`Roughness >= 0.78`, `Specular IOR Level <= 0.12`, `Metallic = 0.0`) và xác minh **không còn bất kỳ viền đen `#000000` nào**.
3. Xuất tệp thành phẩm `.vrm` (hoặc `.glb` fallback nếu chưa cài VRM add-on) kèm bản tóm tắt JSON chi tiết các thay đổi.

### Bước 3: Chạy Unit Test Pipeline Python (Không cần cài Blender)

Để kiểm tra logic bộ kịch bản hậu kỳ trên mọi máy (kể cả môi trường Cloud/CI chưa cài Blender):

```bash
python3 -m unittest discover -s scripts/blender -v
```

### Bước 4: Đưa Thành phẩm vào VTuber Studio & Kiểm thử 60 FPS

1. Sao chép tệp thành phẩm sang thư mục tự động nạp của Web App:
   ```bash
   cp assets/models/avatar_vn.vrm app/public/models/avatar.vrm
   ```
   *(Hoặc kéo thả trực tiếp `assets/models/avatar_vn.vrm` vào khung hình trình duyệt).*
2. Mở VTuber Studio (`cd app && npm run dev`) và kiểm tra bằng **Demo Mode (No Webcam)** ở góc nhìn `Bust VN` (`FOV ~32°`):
   - Kiểm tra 6 biểu cảm phím `1`–`5` và `0`.
   - Kiểm tra độ mượt xoay cổ/đầu `30% Neck / 70% Head`, độ bay của tóc dài quá eo và cụm voan bên trái (xác nhận không xuyên ngực/vai).
   - Kiểm tra nền trong suốt (`?bg=transparent&hud=0`) và phông xanh (`?bg=chroma&hud=0`) trước khi đưa vào OBS Studio.
