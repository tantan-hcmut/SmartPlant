# SmartPlant trên Core IoT

## Chuẩn bị tenant

1. Tạo hồ sơ **SmartPlant Gateway**, tạo thiết bị cùng tên và bật **Là Gateway**. Nhập token và địa chỉ MQTT vào **Kết nối → Core IoT** trên PC.
2. Tạo hồ sơ **Plant-Node**. Nhập [rule-chain.json](rule-chain.json) và gắn rule chain **SmartPlant · Số đo và cảnh báo** làm mặc định của hồ sơ.
3. Nhập [Toàn vườn](dashboard.json) và [Từng chậu](dashboard-node.json). Trên tenant mới, kiểm tra bí danh thiết bị, ID liên kết `nodeDashboardPath` và `spSystemUrl`, cùng các liên kết công khai.
4. Ghép node bằng mã LCD. Gateway đăng ký tên thiết bị qua `v1/gateway/connect`. Kiểm tra dữ liệu và phản hồi thao tác trên **Toàn vườn → Chậu**.

Khi cập nhật dashboard đang dùng, mở **Chi tiết bảng điều khiển → Tải lên phiên bản mới**. Giữ dashboard hiện hữu để dùng lại các link chia sẻ. Bản công khai dùng Entity View chỉ xem. [Core IoT Dashboard](https://coreiot.io/docs/tong-quan-ve-dashboard/)

## Quản lý chậu

| Thao tác trong Toàn vườn → Chậu | Kết quả |
| --- | --- |
| **Thêm chậu** | Nhấn BOOT trên board, chọn yêu cầu ghép, nhập mã LCD và gán vị trí. Gateway kiểm tra mã và đăng ký board. |
| **Sửa vị trí** | Nút bút chì trên dòng thiết bị. Gateway kiểm tra khu, luống và ô trồng. |
| **Xóa thiết bị** | Nút thùng rác trên dòng thiết bị. Xác nhận gỡ khỏi Gateway và xóa vĩnh viễn thiết bị cùng số đo, cảnh báo trên Core IoT. |

Gateway cần trực tuyến để nhận thao tác quản lý. Với thao tác xóa, tắt bơm trước nếu board đang tưới. Quyền xóa thiết bị do Core IoT kiểm tra theo tài khoản đang đăng nhập. Khi cần giữ lịch sử cloud, dùng **Gỡ khỏi Gateway** trên web Gateway.

Khi chậu có bản xem công khai loại `SmartPlant Public`, thao tác xóa giữ ID của Entity View và chuyển nguồn sang tài sản trống của SmartPlant. **Toàn vườn → Chậu → Thêm chậu** chờ Core IoT nhận thiết bị từ Gateway, sau đó tự nối lại Entity View với thiết bị để giữ nguyên URL. Nếu Core IoT chưa xác nhận kịp, bấm **Đồng bộ lại** trong hộp thoại ghép. Nếu ghép từ web Gateway, mở **Sửa vị trí** trên Toàn vườn và bấm **Nối lại link công khai**. Các Entity View khác trỏ vào thiết bị cần được xử lý trước khi xóa.

## Vận hành và cảnh báo

- **Tổng quan** hiển thị toàn vườn và tưới theo nhóm. **Từng chậu** có điều khiển bơm, số đo, AI, cấu hình, OTA và lịch sử. Cấu hình lưu vào `desiredConfig` và được Gateway áp dụng khi board trực tuyến.
- Trong **Bảo trì** hoặc **Cấu hình & OTA**, chọn ảnh ứng dụng đã tải vào kho của hồ sơ Gateway. Gateway kiểm tra SHA-256 rồi tải ảnh xuống từng board. [Build và thử rollback](../ota_demo/README.md)

Hồ sơ **Plant-Node** trỏ đến rule chain **SmartPlant · Số đo và cảnh báo**.

| Cảnh báo SmartPlant | Tạo khi | Đóng khi | Kênh khi tạo |
| --- | --- | --- | --- |
| `Dry soil` | Gateway xác nhận đất dưới ngưỡng | Trạng thái đất khô được gỡ | Web |
| `Sensor fault` | Board báo lỗi đầu dò hoặc DHT20 | Cảm biến báo hợp lệ trở lại | Web |
| `AI anomaly` | Gateway xác nhận bất thường | Gateway xác nhận phục hồi | Web |
| `Connection lost` | Board mất kết nối | Board trực tuyến lại | Web |
| `OTA failure` | Gateway ghi `FAILED` | Gateway ghi `UPDATED` | Web, Email |

Trong **Trung tâm thông báo**, giới hạn hai quy tắc SmartPlant vào năm loại trên và sự kiện **Cảnh báo đã tạo**. Quy tắc Web nhận mọi mức. Quy tắc Email chỉ nhận mức **Nghiêm trọng**. Cả hai dùng người nhận **Tenant administrators**. Kết quả `REJECTED` hiển thị tại thao tác cập nhật trước khi cài ảnh. Quy tắc mặc định cấp tenant có thể hiển thị thêm sự kiện của cùng cảnh báo.

## Xuất cấu hình dashboard

Từ thư mục gốc chạy `py -3 -B coreiot/dashboard-ui/build.py`. Nguồn cảnh HTML, CSS và hành động widget nằm trong `dashboard-ui/`. [Tài liệu widget Core IoT](https://coreiot.io/docs/lam-viec-voi-widgets/)
