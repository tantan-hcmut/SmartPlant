# SmartPlant trên Core IoT

## Thiết lập tenant

1. Tạo hồ sơ và thiết bị **SmartPlant Gateway**. Bật thuộc tính **Là Gateway** và lấy token thiết bị.
2. Trong Gateway trên PC, cấu hình máy chủ MQTT, TLS và token tại **Kết nối → Core IoT**.
3. Tạo hồ sơ **Plant-Node**, nhập [rule chain](rule-chain.json) và đặt làm rule chain mặc định của hồ sơ.
4. Nhập [Toàn vườn](dashboard.json) và [Từng chậu](dashboard-node.json). Kiểm tra alias thiết bị và cập nhật liên kết chuyển dashboard theo ID trên tenant.
5. Ghép board từ Gateway bằng mã LCD. Kiểm tra Core IoT nhận số đo từ node do Gateway đăng ký.

Để cập nhật cấu hình, mở **Chi tiết bảng điều khiển → Tải lên phiên bản mới** trên dashboard hiện có. Giữ nguyên dashboard để tiếp tục dùng các link chia sẻ. Kiểm tra quyền trên các Entity View trước khi chia sẻ công khai.

## Chia sẻ chỉ xem

Tạo một **Entity View** loại `SmartPlant Public` cho từng chậu cần chia sẻ, đặt tên theo mẫu `SmartPlant · SP-<ID>` và chọn đúng thiết bị đích. Thêm các khóa chuỗi thời gian trong `PUBLIC_SERIES` của [trình dựng dashboard](dashboard-ui/build.py). Công khai Entity View và dashboard **Toàn vườn**. Mở link bằng phiên khách để thử điều hướng qua các tab và chọn chậu.

Trong **Toàn vườn → Chậu**, chọn **Đồng bộ cảnh báo công khai** trên hàng của thiết bị đã có Entity View. Thao tác này đọc lịch sử gốc, ghi bản sao gồm thời điểm, loại, mức độ và trạng thái, rồi cài nhánh cập nhật riêng cho thiết bị trong rule chain SmartPlant. Các bảng công khai tách cảnh báo đang mở và đã đóng. Kiểm tra kết quả đồng bộ trong hộp thoại, rồi mở tab **Cảnh báo** bằng phiên khách.

## Vận hành

| Màn hình | Thao tác |
| --- | --- |
| Toàn vườn → Chậu | Xem vị trí, ghép chậu, đổi vị trí và mở trang của chậu |
| Phân tích AI | Xem lần đánh giá gần nhất và mở từng chậu để xem diễn biến điểm |
| Lịch sử | Chọn khoảng thời gian ở thanh dashboard. Biểu đồ lượt bật bơm dùng bộ chọn riêng để tính tổng. |
| Bảo trì | Chọn gói firmware và theo dõi tiến độ OTA từng chậu |
| Từng chậu | Điều khiển bơm, đọc số đo, chỉnh cấu hình, xem AI và lịch sử |

Dùng **Gỡ khỏi Gateway** nếu cần ghép lại và giữ lịch sử. Thao tác **Xóa thiết bị** trên Toàn vườn xóa bản ghi cloud cùng số đo và cảnh báo của chậu. Trước khi xóa thiết bị, kiểm tra các Entity View trỏ vào thiết bị đó.

## Cảnh báo và OTA

Trong **Trung tâm thông báo**, áp dụng quy tắc SmartPlant cho sự kiện tạo cảnh báo của hồ sơ **Plant-Node**. Các loại cảnh báo gồm đất khô, lỗi cảm biến, bất thường AI, mất kết nối và lỗi OTA. Gửi mọi mức qua web và chỉ gửi email với mức **Nghiêm trọng**. Chọn nhóm nhận theo chính sách của tenant.

Kho OTA và checksum cấu hình theo [hướng dẫn OTA](../ota_demo/README.md). Bảng **Cập nhật firmware** hiển thị phiên bản đang chạy, trạng thái, phân vùng và nguồn thực hiện.

## Build cấu hình dashboard

Từ thư mục gốc, chạy `py -3 -B coreiot/dashboard-ui/build.py`. Mã HTML, CSS và hành động widget nằm trong `dashboard-ui/`. Sau khi tải cấu hình, kiểm tra liên kết, alias, quyền truy cập công khai và thao tác đi từ toàn vườn đến từng chậu.
