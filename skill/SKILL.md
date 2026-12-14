---
name: chrome-bridge
description: Điều khiển Chrome của người dùng qua cầu nối cục bộ "Claude ket noi tab" (bridge.js + extension) - mở tab riêng dùng phiên đăng nhập sẵn có, đọc chữ, chụp ảnh, bấm, gõ. Dùng khi cần xem/thao tác trang web cần đăng nhập mà curl không vào được. Bắt buộc ngắt kết nối khi xong.
---

# Cầu nối Chrome (Claude ket noi tab)

Thư mục cầu nối: `<THƯ_MỤC_CẦU_NỐI>` (chứa `bridge.js`, `extension/`, `HUONG-DAN-LENH.md`).
Bảng lệnh đầy đủ: `HUONG-DAN-LENH.md` trong thư mục đó, hoặc `node bridge.js help`.

## Quy trình

1. **Bật máy chủ** (chạy nền): `cd <THƯ_MỤC_CẦU_NỐI> && node bridge.js serve`
2. **Mở tab riêng**: `node bridge.js open` → trả `{"tab": <số>}`. Tab này dùng phiên đăng nhập của người dùng.
   Nhiều hồ sơ Chrome: `node bridge.js hoso` xem id/email, rồi `open --ho-so <id|một phần email>` để mở đúng hồ sơ.
   Không gắn vào tab có sẵn của người dùng trừ khi họ yêu cầu.
3. **Thao tác**: `goto <tab> <url>`, `wait <tab> <ms>`, `text <tab> [selector]`, `links <tab>`, `click <tab> <i>`,
   `clickxy <tab> <x> <y>`, `type <tab> <i> "<chữ>" [clear]`, `shot <tab> <file.png>`…
4. **NGẮT KẾT NỐI KHI XONG (BẮT BUỘC)** - trước khi trả lời người dùng:
   - `node bridge.js off <tab>` cho MỌI tab đã mở/kết nối, kiểm tra `node bridge.js tabs` ra `[]` (nhiều hồ sơ: kiểm tra từng hồ sơ với `--ho-so`);
   - dừng tiến trình `serve` (dừng tác vụ nền);
   - kiểm tra lại: `node bridge.js tabs` phải báo không kết nối được 127.0.0.1:9444;
   - báo ngắn cho người dùng là đã ngắt. Không để tab / máy chủ chạy rồi hỏi "có đóng không".

## Lưu ý

- Kết quả `text` dài được chia khúc; cắt phần đầu bằng node, **không dùng `head -c`** (cắt theo byte làm hỏng UTF-8).
- `click` đôi khi bấm 2 lần vào nút bật/tắt → dùng `clickxy` với toạ độ từ `links` / ảnh `shot`.
- Chỉ đọc, xem trừ khi người dùng yêu cầu thao tác. Extension tự chặn nút xoá/gửi/thanh toán, ô mật khẩu/thẻ/OTP -
  gặp chặn thì để người dùng tự làm, không tìm cách lách.
- Không mở địa chỉ máy này / mạng nội bộ (extension chặn).
- Không in mã phiên, cookie, mật khẩu đọc được trên trang vào câu trả lời.
