# Hướng dẫn lệnh cầu nối Claude ↔ Chrome

## 1. Chạy máy chủ

```
node bridge.js serve
```

- Chỉ nghe `127.0.0.1:9444`, mọi yêu cầu phải kèm khoá trong `extension/token.json` (tự tạo lần đầu).
- Để cửa sổ này chạy suốt; mở cửa sổ khác để gửi lệnh.
- Mỗi lệnh chờ extension tối đa 15 giây, quá thì báo lỗi 504.
- `node bridge.js help` in danh sách lệnh mà không cần máy chủ.

## 2. Bảng lệnh

Cú pháp chung: `node bridge.js <lệnh> [tab] [tham số...] [--ho-so <id|một phần email>]`. Số tab lấy từ `tabs` hoặc `open`.

Nhiều hồ sơ Chrome cùng cài extension: `hoso` liệt kê các hồ sơ (id, email tài khoản Chrome, tab). Thêm `--ho-so <id|một phần email>`
(hoặc biến môi trường `BRIDGE_HOSO`) để chọn hồ sơ cho `open`/`tabs`/`selfreload`. Lệnh có số tab tự đi đúng hồ sơ đã mở tab đó.
Hồ sơ còn chạy extension bản cũ (chưa gửi định danh) hiện id `cu`.

| Lệnh | Cú pháp | Ví dụ |
|---|---|---|
| hoso | `hoso` (liệt kê hồ sơ Chrome) | `node bridge.js hoso` |
| tabs | `tabs` | `node bridge.js tabs` |
| open | `open` (mở tab riêng cho Claude) | `node bridge.js open` |
| selfreload | `selfreload` (extension tự tải lại) | `node bridge.js selfreload` |
| off | `off <tab>` | `node bridge.js off 123` |
| goto | `goto <tab> <url>` | `node bridge.js goto 123 https://example.com` |
| shot | `shot <tab> <file.png>` | `node bridge.js shot 123 trang.png` |
| text | `text <tab> [selector]` | `node bridge.js text 123 main` |
| boxes | `boxes <tab>` | `node bridge.js boxes 123` |
| size | `size <tab>` | `node bridge.js size 123` |
| links | `links <tab>` | `node bridge.js links 123` |
| click | `click <tab> <i>` | `node bridge.js click 123 7` |
| clickxy | `clickxy <tab> <x> <y>` | `node bridge.js clickxy 123 640 360` |
| hover | `hover <tab> <i>` | `node bridge.js hover 123 4` |
| scrollto | `scrollto <tab> <i>` | `node bridge.js scrollto 123 25` |
| type | `type <tab> <i> "<chữ>" [clear]` | `node bridge.js type 123 3 "Hà Nội" clear` |
| key | `key <tab> <Tên> [số lần]` | `node bridge.js key 123 ArrowDown 3` |
| select | `select <tab> <i> <giá trị hoặc chữ hiển thị>` | `node bridge.js select 123 9 "Tháng 12"` |
| scroll | `scroll <tab> <dx> <dy> [selector hoặc i]` | `node bridge.js scroll 123 0 600` |
| wheel | `wheel <tab> <x> <y> <dy> [dx]` | `node bridge.js wheel 123 400 500 300` |
| back / forward / reload | `back <tab>` … | `node bridge.js back 123` |
| wait | `wait <tab> <ms>` (≤ 10000) | `node bridge.js wait 123 2000` |
| waitfor | `waitfor <tab> <selector> [ms]` (≤ 10000) | `node bridge.js waitfor 123 "#ket-qua" 8000` |

Phím cho `key`: Enter, Tab, Escape, Backspace, Delete, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, PageUp, PageDown, Home, End (viết đúng hoa/thường).

Chữ có dấu cách phải đặt trong ngoặc kép. Lệnh thiếu tab hoặc thiếu tham số bắt buộc sẽ bị báo lỗi ngay, không gửi đi.

## 3. Quy trình chuẩn: links → click/type → shot

1. `node bridge.js links 123` — mỗi dòng có dạng
   `i | TAG[:type/role] | nhãn | trạng thái | @x,y`
2. Chọn số `i` cần dùng:
   - bấm: `node bridge.js click 123 i`
   - gõ: `node bridge.js type 123 i "nội dung" clear`, rồi `key 123 Enter` nếu cần
   - danh sách thả xuống: `select 123 i "Giá trị"`
3. Chờ trang đổi: `wait 123 1500` hoặc `waitfor 123 <selector>`.
4. `node bridge.js shot 123 xem.png` và mở ảnh để kiểm tra kết quả.
5. Trang thay đổi thì chạy lại `links` — số `i` cũ có thể không còn đúng.

Phần tử nằm ngoài màn hình: `scrollto 123 i` trước khi `click`/`hover`.

## 4. Dùng toạ độ từ ảnh chụp (clickxy, wheel)

- Toạ độ `x,y` tính theo **pixel của ảnh `shot`** (góc trên trái là 0,0), không phải pixel CSS.
- Cột `@x,y` trong `links` cũng theo cùng hệ toạ độ đó, nên có thể dùng thẳng cho `clickxy`.
- Dùng `clickxy` khi phần tử không có trong `links` (canvas, bản đồ, nút vẽ bằng hình...): mở ảnh chụp, đo vị trí, rồi
  `node bridge.js clickxy 123 812 455`.
- `wheel` lăn chuột tại điểm (x,y) — hợp với vùng có thanh cuộn riêng (bảng, danh sách):
  `node bridge.js wheel 123 600 400 500` (dy dương = cuộn xuống; dx tuỳ chọn = cuộn ngang).
- Sau khi cuộn, chụp lại ảnh mới trước khi lấy toạ độ tiếp.

## 5. Giới hạn an toàn

- Chỉ thao tác trên tab đã kết nối và tên miền đã cho phép; tab Claude tự mở không vào được địa chỉ máy này/mạng nội bộ.
- Nút có vẻ **thanh toán / xoá / gửi** bị extension chặn — người dùng tự bấm.
- `type` bị chặn với ô **mật khẩu, số thẻ, OTP**.
- `wait`/`waitfor` tối đa 10000 ms (máy chủ cắt mỗi lệnh sau 15 giây).
- Kết quả in ra tự che mã phiên `cpsess…`.

## 6. Cập nhật extension

- **Lần đầu** sau khi sửa mã extension: vào `chrome://extensions`, bấm nút tải lại (↻) của extension.
- **Từ lần sau** (khi bản đã có lệnh `selfreload`): chỉ cần `node bridge.js selfreload`.
- Sau khi tải lại, chạy `node bridge.js tabs` để kiểm tra kết nối; có thể phải kết nối lại tab.
