# Copy-Paste Command để chạy Swarm trong Antigravity (`agy`)

Sau khi đã giải nén `ref.zip` vào `assets/ref/` và push cả thư mục `.agents/`, `AGENTS.md`, `setup.sh` lên repo, mở Antigravity (CLI, App, hoặc Cloud Remote Web) và dán đúng lệnh dưới đây:

```markdown
/swarm Xây dựng hoàn chỉnh hệ thống & mô hình VTuber 2.5D từ artwork thật trong `assets/ref/` (đọc `AGENTS.md` và `assets/ref/manifest.json` trước khi làm). CẤM tuyệt đối vẽ nhân vật bằng hình khối 3D hoặc SVG/Canvas code.

Phân công song song & bàn giao trên Swarm board:
1. @art-architect: Phân tích 4 ảnh trong `assets/ref/`, định vị landmark từ `sprite_shirt_front.png`, tạo `docs/ART_SPEC.md` và `assets/layers/layer_manifest.json` (22–28 layer chuẩn Live2D/Inochi2D, giữ nguyên tỉ lệ mặt visual novel trưởng thành).
2. @slice-inpaint-engineer: Ngay khi có `layer_manifest.json`, viết và chạy `pipeline/` để upscale `sprite_shirt_front.png` lên >=2048px, tách nền khử viền trắng tóc đen, cắt toàn bộ PNG layer vào `assets/layers/`, inpaint kín vùng da/cổ phía sau tóc mái, 2 lọn tóc mai, mắt và miệng, xuất `assets/layers/rig_data.json` và `assets/exports/character_live2d_ready.psd` (verify đọc lại bằng `psd-tools`).
3. @rig-25d-engineer: Song song dựng engine 2.5D PixiJS v8 (tra cứu API qua Context7 MCP) trong `app/src/rig25d/` gồm deformable mesh, 2.5D XYZ head parallax, eye-white clipping mask cho iris, eyelid blink, vowel lip-sync và Verlet/Spring physics cho 2 lọn tóc mai + tóc sau. Viết unit test Vitest.
4. @studio-tracking-engineer: Song song dựng khung `app/` (Vite + React + TypeScript + Tailwind), MediaPipe FaceLandmarker + One-Euro Filter, Audio Lip-Sync fallback, nút nền OBS (Transparent / Chroma Key / Midnight Piano VFX), phím tắt `H` & `1`-`5`, và debug hook `window.__VTUBER_DEBUG__.setPose(...)` để kiểm thử.
5. @verifier (vai trò visual-qa-critic): Sau khi các worker ghép hoàn chỉnh, build & khởi chạy `app/`, dùng Playwright MCP (hoặc built-in `/browser`) chụp 6 ảnh vào `qa/screenshots/` (`01_neutral.png` đến `06_mouth_open.png`), tự soi từng ảnh đối chiếu với `assets/ref/sprite_shirt_front.png`. Nếu thấy viền trắng quanh tóc, bóng ma mắt cũ khi nhắm mắt, thủng nền khi xoay đầu hay méo mặt -> gửi yêu cầu sửa trực tiếp cho @slice-inpaint-engineer / @rig-25d-engineer trên board và kiểm tra lại (tối đa 3 vòng) đến khi PASS toàn bộ rồi chốt `qa/QA_REPORT.md` và `README.md`.
```
