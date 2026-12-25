# Đặc tả Kiến trúc Hệ thống & Nghệ thuật Nhân vật Visual Novel (`SPEC.md`)

Tài liệu này quy định toàn bộ kiến trúc kỹ thuật của **3D VRM VTuber Studio & Post-Production Pipeline** cùng bộ tiêu chuẩn nghệ thuật **Mature Japanese Visual Novel (phong cách đầu thập niên 2010 — *WHITE ALBUM 2*)** dùng làm nguồn chuẩn duy nhất (Single Source of Truth) cho cả 3 khâu: tạo mô hình 3D, hậu kỳ Blender CLI và trình diễn real-time Web/OBS.

---

## 1. Tổng quan Kiến trúc Hệ thống (System Architecture)

Hệ thống được thiết kế theo luồng dữ liệu một chiều độ trễ thấp (**60 FPS real-time**) với khả năng chuyển đổi liền mạch giữa **Webcam Face Tracking**, **Demo Mode (No Webcam)** và **Audio Lip-Sync**, kết hợp quy trình hậu kỳ tự động bằng Blender headless CLI.

```mermaid
flowchart LR
    subgraph Input["1. Input & Tracking Sources"]
        MP["MediaPipe FaceLandmarker\n(ARKit 52 + 4x4 Pose Matrix)"]
        DEMO["Demo Driver Mode\n(Procedural Sway, Saccades, Lip-Sync)"]
        AUDIO["Web Audio API Analyser\n(RMS + Band Lip-Sync Fallback)"]
        HOTKEY["Emotion Hotkeys & HUD\n(Keys 1-5, 0, H)"]
    end

    subgraph Filter["2. Signal Filtering & Rig Kinematics"]
        OEF["One-Euro Filter Map\n(Adaptive Velocity Smoothing)"]
        ROT["Head / Neck Rotation Splitter\n(30% Neck / 70% Head + Idle Breathing)"]
        MAP["ARKit -> VRM Expression Mapper\n(VRM 1.0 & VRM 0.x + Emotion Overlay)"]
    end

    subgraph Render["3. Three.js + @pixiv/three-vrm v3.x Engine"]
        VRM["Avatar Runtime\n(Loaded .vrm or Stylized Mature VN Bust)"]
        SB["VRM SpringBone Solver\n(Long Hair, Bangs, Tulle, Skirt Colliders)"]
        VFX["VN Lighting & Post-Processing\n(32 deg Portrait FOV, #7A8CFF Rim, Bloom, Particles)"]
    end

    subgraph Output["4. Compositing & Streaming"]
        BG["Background Modes\n(Transparent Alpha / Chroma #00FF00 / Midnight Piano)"]
        OBS["OBS Studio Browser Source\n(1920x1080 60fps, ?bg=transparent&hud=0)"]
    end

    MP --> OEF
    DEMO --> OEF
    AUDIO --> MAP
    HOTKEY --> MAP

    OEF --> ROT
    OEF --> MAP

    ROT --> VRM
    MAP --> VRM
    VRM --> SB
    SB --> VFX
    VFX --> BG
    BG --> OBS
```

### 1.1. Luồng xử lý theo từng tầng (Pipeline Breakdown)

1. **Tracking Sources (`app/src/tracking/`)**:
   - **MediaPipe `FaceLandmarker`** (`faceTracker.ts`): chạy WASM cục bộ trong trình duyệt với `outputFaceBlendshapes: true` và `outputFacialTransformationMatrixes: true`. Xử lý an toàn lỗi quyền camera hoặc môi trường không có webcam.
   - **Simulation / Demo Driver** (`demoDriver.ts`): nguồn phát chuyển động toán học mượt mà (nhiều tần số xoay đầu, đảo mắt saccade tự nhiên, chớp mắt có chu kỳ và nhấp nháy kép, khẩu hình nói chuyện theo nguyên âm) — cho phép kiểm thử toàn bộ pipeline trên máy không có webcam hoặc môi trường headless.
   - **Audio Lip-Sync Fallback** (`audioLipSync.ts`): sử dụng `AudioContext` + `AnalyserNode` tính năng lượng RMS và phân dải tần số thấp/trung/cao để lái khẩu hình `aa`, `ih`, `ou`, `ee`, `oh` khi tắt webcam.
2. **Signal Filtering & Kinematics**:
   - **`OneEuroFilter` (`oneEuroFilter.ts`)**: bộ lọc thông thấp thích ứng vận tốc (với các tham số `minCutoff`, `beta`, `dCutoff`). Giảm nhiễu rung khi đầu đứng yên (`minCutoff` thấp) nhưng vẫn phản ứng tức thì không trễ khi quay đầu nhanh (`beta` cao).
   - **Phân bổ xoay cổ/đầu `30% Neck / 70% Head` (`headRotation.ts`)**: tách ma trận biến đổi 4×4 thành góc Euler `(Pitch, Yaw, Roll)` có giới hạn góc an toàn (clamping) và phân phối **30% vào xương `neck`, 70% vào xương `head`** để tránh hiện tượng cổ bị gãy/vặn thiếu tự nhiên; cộng thêm vi chuyển động thở (`computeIdleBreathing`) lên `spine`, `chest` và vai.
   - **Ánh xạ biểu cảm `ARKit 52 -> VRM` (`blendshapeMapper.ts`)**: chuyển đổi điểm số ARKit 52 sang trọng số chuẩn **VRM 1.0** (`aa`, `ih`, `ou`, `ee`, `oh`, `blinkLeft`, `blinkRight`, `lookUp/Down/Left/Right`, `happy`, `sad`, `relaxed`, `surprised`, `angry`) đồng thời hỗ trợ tương thích ngược **VRM 0.x** (`a/i/u/e/o`, `blink_l/r`, `joy`, `sorrow`, `fun`), pha trộn mượt với các cảm xúc kích hoạt bằng phím nóng.
3. **3D Runtime & Visual Novel Look (`app/src/vrm/`, `app/src/vfx/`)**:
   - **Three.js + `@pixiv/three-vrm` v3.x**: nạp `.vrm` (hỗ trợ cả VRM 0.x qua `VRMUtils.rotateVRM0` và VRM 1.0), tự động thăm dò `/models/avatar.vrm` khi khởi chạy, hoặc dùng **3D Stylized Mature VN Bust Placeholder** khi chưa nạp mô hình.
   - **Camera tiêu cự chân dung (Telephoto Portrait FOV ~32°)**: triệt tiêu hiện tượng biến dạng góc rộng (fisheye) thường khiến trán to và cằm nhọn giả tạo trên khuôn mặt anime 3D.
   - **Lighting & VFX**: ánh sáng nền mềm diffused không tạo bóng cứng hốc mắt/sống mũi, đèn viền **Blue-Violet Rim Light (`#7A8CFF`)** điều chỉnh trực tiếp cường độ và góc phương vị/độ cao, hiệu ứng **UnrealBloomPass** nhẹ (ngưỡng cao `~0.85`, cường độ thấp `~0.25`, tự động bỏ qua khi chạy nền `transparent` hoặc `chroma` để bảo toàn kênh Alpha/mã màu xanh chuẩn), và hệ hạt ánh sáng trăng trôi nổi (`LightParticles`).

---

## 2. Đặc tả Nghệ thuật Nhân vật (Mature Visual Novel Art Direction)

Ảnh gốc tham chiếu chính thức được lưu tại [`assets/ref/source_character.png`](../assets/ref/source_character.png) và bảng 3 góc chuẩn (Front / Side / Back, A-pose) tại [`assets/ref/turnaround_mature.png`](../assets/ref/turnaround_mature.png).

### 2.1. Định hướng thẩm mỹ cốt lõi
- **Phong cách**: Japanese Visual Novel trưởng thành đầu thập niên 2010 (tương đồng thẩm mỹ *WHITE ALBUM 2* / Aquaplus).
- **Độ tuổi & Thần thái**: Thiếu nữ cuối tuổi teen / đầu tuổi trưởng thành (**17–19 tuổi**), thanh lịch, tĩnh lặng, có chiều sâu nội tâm và nét u sầu dịu nhẹ của một nghệ sĩ dương cầm dưới ánh trăng.
- **Triết lý dựng hình**: Sửa dứt điểm lỗi "mặt trẻ con / chibi" thường gặp ở các model VRoid mặc định bằng cách kiểm soát nghiêm ngặt tỷ lệ **7–7.5 đầu**, mắt hình hạnh nhân kéo ngang, khuôn mặt trái xoan thon dài và bóng đổ phẳng sạch kiểu cel-shading 2D.

### 2.2. Bảng tỷ lệ cơ thể & khuôn mặt chuẩn (7–7.5 Heads Proportion Table)

| Hạng mục đo đạc | Chuẩn Mature VN (Mục tiêu) | Lỗi Chibi / VRoid Mặc định (Cần tránh) | Ghi chú triển khai 3D |
|---|---|---|---|
| **Tỷ lệ tổng thể (Head-to-Body)** | **7.0 – 7.5 đầu** (cao ráo, thanh thoát) | 5.0 – 5.8 đầu (đầu to, thân ngắn) | Thu nhỏ tỷ lệ đầu tổng thể ~10–15% so với preset mặc định; kéo dài thân dưới & chân. |
| **Tỷ lệ khung mặt (Width : Height)** | **1 : 1.38 – 1.45** (trái xoan thon dài) | 1 : 1.10 – 1.20 (mặt tròn bánh bao) | Giảm độ phồng má (`Cheek`), kéo dài nhẹ phần cằm dưới và tạo đường hàm V-line mảnh. |
| **Vị trí đường mắt (Eye Line)** | Nằm ở **46% – 48%** chiều cao đầu (từ đỉnh sọ) | Dưới 40% (trán quá lớn, cằm quá ngắn) | Đặt mắt cao vừa phải để phần mặt giữa (mid-face) cân đối, trưởng thành. |
| **Tỷ lệ mắt (Height : Width)** | **1 : 1.55 – 1.75** (hạnh nhân thon ngang) | 1 : 1.05 – 1.20 (mắt tròn xoe kiểu moe/loli) | Kéo dài đuôi mắt ngang nhẹ, mí trên sắc nét thanh mảnh, giảm chiều cao tròng mắt. |
| **Khoảng cách 2 mắt** | Đúng **1.0 chiều rộng mắt** | < 0.85 hoặc > 1.25 mắt | Giữ ánh nhìn điềm tĩnh, tập trung. |
| **Chiều dài cổ (Neck Length)** | **0.42 – 0.48 đầu** (thon dài, thanh tú) | < 0.30 đầu (cổ rụt) | Quan trọng để khoe vòng cổ ren cao (`high lace choker`) và xương quai xanh mảnh. |
| **Chiều rộng vai (Shoulder Width)** | **1.65 – 1.80 chiều rộng đầu** | < 1.40 đầu | Vai xuôi thanh mảnh, để lộ bờ vai trần phía trên tay áo trễ vai. |
| **Sống mũi & Miệng** | Sống mũi mảnh gọn; miệng nhỏ mềm mại | Mũi tẹt to hoặc đổ bóng tam giác đậm | Dùng Normal Transfer để giữ sống mũi chỉ có điểm nhấn sáng rất tinh tế. |

### 2.3. Bảng mã màu chuẩn (Master Color Palette)

| Nhóm thành phần | Tên màu / Vai trò | Mã Hex | Ghi chú sử dụng & Shader |
|---|---|---|---|
| **Tóc (Hair)** | Base Black-Indigo | `#1A162B` | Màu nền đen ánh tím đêm (tránh đen chết `#000000`). |
| **Tóc (Hair)** | Deep Violet Highlight / Sheen | `#3E2B6B` | Ánh bóng tím trầm dạng dải vòng (anisotropic/matcap sheen) trên đỉnh và thân tóc. |
| **Tóc (Hair)** | Hair Outline | `#1E1533` | Viền MToon tóc màu tím than đậm (width `0.0018`). **Cấm `#000000`**. |
| **Mắt (Iris)** | Upper Iris Deep Violet-Indigo | `#2D2654` | Nửa trên mống mắt và viền ngoài tròng mắt đậm sâu, trầm tĩnh. |
| **Mắt (Iris)** | Lower Iris Cool Cyan-Aqua | `#5FD0E6` | Dải phát sáng hình lưỡi liềm ở vành dưới mống mắt tạo chiều sâu pha lê. |
| **Da (Skin)** | Fair Porcelain Base | `#FFF0E8` | Tông da sứ thanh khiết, có má hồng phớt rất nhẹ ở gò má trên. |
| **Da (Skin)** | Soft Skin Shade | `#E8CEC8` | Tông bóng da chuyển sắc ấm nhẹ, không bị xám bùn. |
| **Da (Skin)** | Skin Outline | `#8E7370` | Viền da siêu mảnh màu nâu hồng dịu (width `0.0009`). |
| **Trang phục (Gown)** | Pearl Concert White Base | `#F8F9FF` | Màu nền trắng tinh khiết ánh lạnh nhẹ cho đầm dạ hội và găng tay opera. |
| **Trang phục (Gown)** | Periwinkle Lavender Fold Shade | `#DCE1F5` | Màu bóng nếp gấp bèo nhún và ren trắng mang sắc xanh tím thanh lịch. |
| **Trang phục (Gown)** | White Gown & Lace Outline | `#9BA8CC` | Viền MToon màu xanh xám periwinkle dịu cho đầm trắng & voan (width `0.0014`). |
| **Ánh sáng / VFX** | Blue-Violet Rim Light | `#7A8CFF` | Đèn viền ánh trăng chiếu dọc viền tóc, bờ vai và lớp bèo váy. |
| **Ánh sáng / VFX** | Moonlight Particles | `#B8C8FF` / `#5FD0E6` | Hạt sáng bokeh li ti trôi nổi nền phòng hòa nhạc. |
| **Nền (Backdrops)** | Midnight Piano Gradient | `#080B1A` → `#181F46` → `#2C2A5E` | Nền phòng hòa nhạc đêm ánh dương cầm đồng bộ với ảnh gốc. |
| **Nền (Backdrops)** | OBS Chroma Key Green | `#00FF00` | Phông xanh thuần chuẩn kỹ thuật (tự động tắt Bloom khi kích hoạt). |

### 2.4. Chi tiết Thiết kế Nhân vật (Character Design Breakdown)

1. **Khuôn mặt & Ánh nhìn**:
   - Mặt trái xoan thon dài, cằm V-line mảnh, sống mũi mảnh tinh tế, không có má phúng phính.
   - Mắt hình hạnh nhân hơi kéo ngang, hàng mi trên sắc nét mềm mại; mống mắt chuyển sắc từ tím chàm đậm `#2D2654` ở nửa trên sang xanh lơ ngọc `#5FD0E6` ở viền dưới; ánh nhìn điềm đạm, dịu dàng, hơi u sầu.
2. **Tóc & Phụ kiện đầu**:
   - Tóc đen thẳng mượt rất dài (quá eo đến ngang hông/đùi), phần ngọn tỉa mềm thanh thoát, có ánh sheen tím đậm `#3E2B6B`.
   - Tóc mái thưa tự nhiên (wispy straight bangs) rủ nhẹ qua trán, hai lọn tóc mai mỏng ôm dọc thái dương xuống quá vai.
   - **Băng đô ren trắng mảnh** vòng qua đỉnh đầu, gắn **cụm voan tulle & ren trắng bán trong suốt** xếp nếp nghiêng thanh thoát về **bên trái nhân vật (bên phải người xem ở góc nhìn chính diện)**.
3. **Trang phục Dạ hội Hòa nhạc (Concert Gown)**:
   - **Vòng cổ ren trắng bản cao (High white lace choker/collar)** viền sò tinh tế ôm gọn lấy chiếc cổ dài thanh mảnh.
   - **Đầm dạ hội trắng trễ vai (Off-shoulder multi-tiered ruffled white formal gown)**: tay áo trễ vai phồng nhẹ xếp bèo ôm ngang bắp tay trên; thân áo satin ôm dáng có đường viền ren mảnh ở cổ áo và eo chữ V nhẹ; tùng váy dài chạm gót nhiều tầng bèo nhún xếp lớp bay bổng.
   - **Hoa hồng vải lớn (Large sculpted fabric rose)** đính nổi bật ở **hông trái nhân vật (bên phải người xem)** hài hòa đối xứng trục với cụm voan trên đầu.
   - **Găng tay opera trắng dài (Long white opera gloves)** ôm sát vượt qua khuỷu tay, có đường viền ren trắng tinh xảo ở miệng găng.

### 2.5. Danh sách Ràng buộc Cấm tuyệt đối (Strict Negative Constraints Checklist)

- [ ] **KHÔNG** tạo má tròn/phúng phính (`chubby/round cheeks`) hay cấu trúc mặt trẻ con (`babyface`).
- [ ] **KHÔNG** dùng mắt tròn quá khổ kiểu chibi / moe / loli; chiều cao mắt phải luôn nhỏ hơn chiều rộng đáng kể (dáng hạnh nhân).
- [ ] **KHÔNG** để bóng đổ 3D dạng nhựa cứng (`plastic specular highlights`) hoặc bóng tối gắt cắt ngang sống mũi, hốc mắt và dưới mi mắt.
- [ ] **KHÔNG** sử dụng viền đen tuyệt đối `#000000` trên bất kỳ material nào (tóc dùng `#1E1533`, đầm trắng dùng `#9BA8CC`, da dùng `#8E7370`).
- [ ] **KHÔNG** dùng góc máy camera quá rộng (`FOV > 45°`) trong khung hình stream khiến mặt bị phồng biến dạng.
- [ ] **KHÔNG** để tóc dài xuyên (clip) qua ngực, vai hoặc tùng váy khi nhân vật cúi đầu hay xoay vai.

---

## 3. Đặc tả Shader MToon & Anime Face Normal Transfer

Quy chuẩn này được tự động hóa hoàn toàn trong kịch bản hậu kỳ [`scripts/blender/apply_vn_look.py`](../scripts/blender/apply_vn_look.py) và đồng bộ với engine hiển thị trong `app/src/vfx/`.

### 3.1. Anime Face Normal Transfer (Khử bóng gãy trên khuôn mặt)
Mô hình 3D thông thường có vector pháp tuyến (vertex normals) bám sát độ lồi lõm của sống mũi, hốc mắt và khóe môi, dẫn đến việc bóng đổ cel-shading tạo ra các mảng tối xấu xí trên mặt khi xoay đầu.
- **Kỹ thuật chuẩn**:
  1. Xác định mesh khuôn mặt (theo tham số `--face-mesh` hoặc heuristic tên `face`/`head`) và tính tâm + bán kính bounding box.
  2. Tạo một khối cầu **UV Sphere Proxy** mịn (smooth shaded) đặt dịch nhẹ xuống dưới và ra sau tâm mặt để ánh sáng chính diện phủ sáng đều khuôn mặt.
  3. Gắn modifier **`DATA_TRANSFER`** lên mesh khuôn mặt: `use_loop_data = True`, `data_types_loops = {'CUSTOM_NORMAL'}`, `loop_mapping = 'POLYINTERP_NEAREST'` (dùng Vertex Group mặt nếu mặt và thân nằm chung một mesh).
  4. Apply modifier và xóa khối cầu proxy.
- **Kết quả**: Khuôn mặt nhận sáng mượt như tranh vẽ 2D Visual Novel; chỉ có ranh giới bóng êm ái dọc một bên má khi quay nghiêng, tuyệt đối sạch hốc mắt và sống mũi.

### 3.2. Cấu hình vật liệu MToon 1.0 & Principled BSDF Fallback

| Nhóm Material | `outline_color_factor` | `outline_width_factor` | `parametric_rim_color_factor` | Fresnel Power / Rim Strength | Ghi chú Shader |
|---|---|---|---|---|---|
| **`hair`** | `#1E1533` | `0.0018` | `#7A8CFF` | Power `4.2` / Strength `0.65` | Giữ sheen tím `#3E2B6B`; `shading_toony_factor` mềm (`~0.85`). |
| **`dress` / `lace_accessory`** | `#9BA8CC` | `0.0014` | `#7A8CFF` | Power `4.5` / Strength `0.65` | Bóng nếp vải sắc periwinkle nhẹ; không bị cháy sáng khi bật Bloom. |
| **`skin`** | `#8E7370` | `0.0009` | `#7A8CFF` | Power `5.0` / Strength `0.35` | `shading_shift_factor` dương nhẹ để mặt luôn sáng trong trẻo. |
| **`eye`** | Không viền (`none`) | `0.0000` | `#5FD0E6` (nhẹ) | Không nhận bóng tự đổ | Tắt đổ bóng chéo lên tròng mắt; giữ sáng specular sắc nét. |

- **Chuẩn hóa Principled BSDF Fallback (khi xuất `.glb` hoặc kiểm tra trong Blender)**:
  - Triệt tiêu độ bóng nhựa: `Roughness >= 0.78`, `Specular IOR Level <= 0.12`, `Metallic = 0.0`.
  - Gắn thuộc tính tùy biến `vn_outline_color`, `vn_rim_color` lên material để công cụ hạ lưu đọc lại.
  - Bước kiểm định tự động khẳng định **0 material** mang mã viền `#000000`.

---

## 4. Đặc tả Vật lý SpringBone & Colliders

Nhân vật có mái tóc thẳng rất dài quá eo, cụm voan bán trong suốt ở bên trái đầu và đầm dạ hội nhiều tầng, do đó cần cấu hình **VRM SpringBone** kèm hệ thống **Collider** đầy đủ để không bị xuyên mesh (clipping):

### 4.1. Các chuỗi xương vật lý (SpringBone Chains)

| Nhóm xương | Số khớp khuyến nghị | Stiffness (Độ cứng) | Drag Force (Lực cản) | Gravity Power | Mục tiêu chuyển động |
|---|---|---|---|---|---|
| **Tóc mái (`Bangs`)** | 3–4 khớp / lọn | `1.2 – 1.6` | `0.55 – 0.65` | `0.15` | Rung nhẹ theo nhịp thở/gật đầu, không che mắt. |
| **Tóc mai hai bên (`SideLocks`)** | 5–6 khớp / bên | `0.8 – 1.0` | `0.45 – 0.55` | `0.35` | Rủ mềm ôm vai và xương quai xanh, không xuyên cổ. |
| **Tóc sau lưng dài qua eo (`BackHair`)** | 7–9 khớp × 6–8 chuỗi | `0.45 – 0.70` | `0.40 – 0.50` | `0.60` | Bồng bềnh uyển chuyển, có độ trễ mượt khi xoay đầu. |
| **Cụm voan & dây ren bên trái (`TulleCluster`)** | 3–4 khớp × 2–3 dải | `0.90 – 1.20` | `0.65` | `0.15` | Giữ dáng phồng nhẹ, phất phơ mềm như vải organza. |
| **Tầng bèo váy & Hoa hông (`GownRuffles`)** | 3–4 khớp (nếu full-body) | `0.70 – 1.00` | `0.55` | `0.50` | Nhún nhẹ theo chuyển động thân trên, tránh bồng quá đà. |

### 4.2. Bộ Collider bắt buộc (Được kiểm tra bởi `scripts/blender/inspect_vrm.py`)

| Xương gắn (Parent Bone) | Loại Collider | Bán kính tham chiếu (m) | Vai trò chống xuyên mesh |
|---|---|---|---|
| **`Head`** | Sphere | `0.095 – 0.105` | Chặn tóc mái và cụm voan xuyên vào trán/thái dương. |
| **`Neck`** | Capsule / Sphere | `0.048 – 0.055` | Chặn tóc mai và lọn tóc sau xuyên qua vòng cổ ren cao. |
| **`UpperChest` & `Chest`** | 2–3 Spheres / Capsule | `0.105 – 0.125` | **Bắt buộc**: đỡ toàn bộ lớp tóc dài quá eo trượt tự nhiên phía sau/trước ngực mà không xuyên bodice trắng. |
| **`LeftShoulder` / `RightShoulder`** | Sphere × 2 | `0.065 – 0.075` | **Bắt buộc**: giữ tóc mai và tóc sau nằm gọn trên bờ vai trần và tay áo trễ vai. |
| **`LeftUpperArm` / `RightUpperArm`** | Capsule × 2 | `0.048 – 0.055` | Ngăn lọn tóc dài xuyên qua bắp tay và găng tay opera khi xoay vai. |

---

## 5. Đặc tả Giao diện Studio, URL Query Params & Phím tắt

### 5.1. Tham số URL (OBS & Headless Boot Query Parameters)

| Query Parameter | Giá trị hợp lệ | Mặc định | Mục đích sử dụng |
|---|---|---|---|
| `?mode=` | `demo` \| `webcam` \| `audio` | `demo` | Khởi chạy ngay ở chế độ Demo (không cần webcam), Webcam MediaPipe hoặc Audio Lip-Sync. |
| `?bg=` | `piano` \| `transparent` \| `chroma` | `piano` | Chọn nền **Midnight Piano Gradient**, nền trong suốt Alpha (`transparent`) cho OBS, hoặc phông xanh chuẩn `#00FF00` (`chroma`). |
| `?hud=` | `0` \| `1` | `1` | Truyền `?hud=0` để ẩn toàn bộ thanh điều khiển ngay khi tải trang (tối ưu cho OBS Browser Source). |

Ví dụ URL chuẩn cho OBS Studio:
- Nền trong suốt trực tiếp: `http://localhost:5173/?bg=transparent&hud=0`
- Nền Chroma Key `#00FF00`: `http://localhost:5173/?bg=chroma&hud=0`
- Chạy thử Demo Mode trên nền trong suốt: `http://localhost:5173/?mode=demo&bg=transparent&hud=0`

### 5.2. Hệ thống Phím tắt (Keyboard Hotkeys)

> Phím tắt tự động bỏ qua khi con trỏ đang nhập liệu trong ô `<input>` / `<textarea>`.

| Phím | Chức năng | Trạng thái / Biểu cảm |
|---|---|---|
| **`H`** | Bật / Tắt toàn bộ HUD | Để lại khung hình 3D sạch 100% phục vụ quay/livestream OBS. |
| **`1`** | `Gentle Smile` | Nụ cười dịu nhẹ thanh lịch (khóe môi nhích lên tự nhiên, mắt dịu). |
| **`2`** | `Melancholic` | Sắc thái trầm lắng, hơi u sầu đặc trưng phong cách *WHITE ALBUM 2*. |
| **`3`** | `Soft Blush` | Ửng hồng nhẹ nhàng trên gò má trên kết hợp ánh nhìn e ấp. |
| **`4`** | `Surprised` | Mở nhẹ mắt và nhướn mày kinh ngạc tự nhiên. |
| **`5`** | `Closed Eyes` | Nhắm mắt êm dịu như đang cảm nhận giai điệu dương cầm. |
| **`0`** | `Neutral` | Xóa toàn bộ lớp biểu cảm thủ công, quay về trạng thái trung tính. |

### 5.3. Bảng điều khiển Studio HUD & Preset Camera
- **Tracking**: Chọn nguồn (`Demo`, `Webcam`, `Audio Mic`), tinh chỉnh `One-Euro Filter` (`minCutoff`, `beta`), bật/tắt lời nói giả lập trong Demo Mode và bật/tắt vật lý SpringBone.
- **Expressions**: Chọn trực tiếp 6 trạng thái biểu cảm (`1`–`5`, `0`) có pha trộn mượt (smooth damping).
- **Lighting & VFX**: Điều chỉnh cường độ **Blue-Violet Rim Light (`#7A8CFF`)**, góc phương vị (Azimuth) & độ cao (Elevation), bật/tắt & cường độ **Bloom**, bật/tắt **Floating Light Particles**.
- **Camera & OBS**: Chuyển nhanh 3 chế độ nền (`Transparent`, `Chroma #00FF00`, `Midnight Piano`), 3 góc máy dựng sẵn (`Portrait`, `Bust VN`, `Half Body` ở tiêu cự `~32°`), lưu/khôi phục góc máy tùy chỉnh vào `localStorage`, và nút sao chép nhanh URL cho OBS Browser Source.
