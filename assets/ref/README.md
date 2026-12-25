# Character Reference Pack (`assets/ref/`)

Giải nén thư mục `ref/` này vào đúng đường dẫn `assets/ref/` trong repo dự án của bạn trước khi chạy `agy`.

## Danh sách file đã phân loại

| Tên file | Vai trò | Độ phân giải gốc | Ghi chú cho `agy` |
| :--- | :--- | :---: | :--- |
| `sprite_shirt_front.png` | **Base chính cắt layer 2.5D** | 250×398 | Dáng đứng thẳng chính diện, tay thả xuôi (sơ mi trắng, thắt lưng đỏ). Cần upscale lên >=2048px và tách nền sạch trước khi cắt layer. |
| `sprite_blazer_front.png` | **Tham chiếu mặt & Outfit vest** | 256×300 | Đồng phục vest đen cà vạt xanh chính diện. Dùng đối chiếu màu tóc/mắt và biểu cảm điềm tĩnh. |
| `ref_blazer_dynamic.png` | **Tham chiếu tóc bay & nụ cười** | 381×524 | Dùng tham chiếu chuyển động vật lý tóc dài và khẩu hình/biểu cảm cười nhẹ. |
| `ref_dress_piano.png` | **Tham chiếu VFX & Outfit váy trắng** | 1277×713 | Dùng lấy tông ánh sáng viền xanh-tím (`#7A8CFF`), hiệu ứng hạt sáng và mẫu trang phục phụ. |
| `manifest.json` | **Metadata tự động cho `agy`** | - | Khai báo sẵn vai trò từng ảnh, bảng màu chuẩn và cờ `upscale_required` để Agent 1 & Agent 2 đọc trực tiếp. |
