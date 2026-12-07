# Claude kết nối tab

Cầu nối cục bộ cho phép Claude Code xem và thao tác trong Chrome của bạn (dùng phiên đăng nhập sẵn có),
chỉ trên các tab bạn cho phép, chỉ nói chuyện qua `127.0.0.1`.

- `bridge.js` - máy chủ cục bộ (Node.js, không cần cài thêm gói) + dòng lệnh để Claude gửi lệnh.
- `extension/` - extension Chrome (Manifest V3) nhận lệnh từ máy chủ và thực hiện trên tab.
- `skill/SKILL.md` - skill cho Claude Code: quy trình dùng và bắt buộc ngắt kết nối khi xong.
- `HUONG-DAN-LENH.md` - bảng lệnh chi tiết.

## Cài đặt

1. Cài Node.js 18+.
2. Chạy `node bridge.js serve` một lần - tự sinh khoá ngẫu nhiên `extension/token.json` (không đưa lên git).
3. Chrome → `chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn thư mục `extension/`.
4. Cài skill: chép `skill/SKILL.md` vào `~/.claude/skills/chrome-bridge/SKILL.md`, sửa `<THƯ_MỤC_CẦU_NỐI>`
   thành đường dẫn thư mục này.

## An toàn

- Máy chủ chỉ nghe `127.0.0.1:9444`, mọi lệnh phải kèm khoá trong `token.json` (so sánh thời gian hằng).
- Extension chỉ thao tác tab đã kết nối (hoặc tab Claude tự mở khi bật công tắc trong popup); không vào máy này / mạng nội bộ.
- Chặn sẵn: nút xoá / lưu / gửi / thanh toán / đăng xuất, nút submit, Enter gửi form, gõ vào ô mật khẩu / thẻ / OTP,
  bấm vào iframe khác trang. Không chạy JavaScript tuỳ ý, không đọc cookie / mật khẩu đã lưu.
- Popup extension có nút **Ngắt tất cả**; tắt công tắc "Cho Claude tự kết nối" là đóng các tab Claude tự mở.
