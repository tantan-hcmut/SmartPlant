# SmartPlant Gateway

Gateway nhận dữ liệu từ board qua MQTT, lưu lịch sử vào SQLite và đồng bộ với Core IoT. Web vận hành nghe trên loopback của PC.

## Cài và chạy

Yêu cầu Python 3.12 x64 và [Mosquitto](../mqtt_broker/README.md) đang chạy. Mở PowerShell trong thư mục `gateway`.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -B app.py
```

Mở [http://127.0.0.1:8080/](http://127.0.0.1:8080/). Trong **Kết nối → Broker MQTT**, nhập máy chủ, cổng và tài khoản đã tạo. Broker cùng PC thường dùng `127.0.0.1:1883`. Trong **Kết nối → Core IoT**, dùng máy chủ MQTT và token của thiết bị Gateway trên tenant.

Gateway dùng `config.toml` hoặc các giá trị trong `config.example.toml` khi chưa có cấu hình. Có thể chỉ định đường dẫn riêng bằng `--config` và `--db`.

## Quản lý thiết bị

| Thao tác | Cách thực hiện |
| --- | --- |
| Ghép chậu | Nhấn nhanh **BOOT** khi board đã kết nối MQTT. Vào **Thiết bị → Ghép chậu** và nhập mã LCD, khu, luống, ô. |
| Sửa vị trí | Vào **Thiết bị → Sửa vị trí**, chọn ô còn trống và lưu. |
| Gỡ ghép | Dừng bơm nếu đang chạy. Trong **Thiết bị**, chọn **Gỡ khỏi Gateway**. Thao tác giữ lịch sử số đo. |
| Khôi phục board | Vào **Cấu hình → Bảo trì → Khôi phục cài đặt gốc**, sau đó thiết lập lại từ AP. |

**Toàn hệ thống** cho biết vị trí các ô đã gán chậu. Chọn mã chậu để mở số đo và điều khiển. Dùng **Thiết bị → Sửa vị trí** để xem ô trống.

## Tra cứu và sao lưu

- **Lịch sử** hỗ trợ lọc theo chậu, thời gian và sự kiện. CSV số đo xuất mẫu gốc, kể cả khi đồ thị đang tổng hợp theo khoảng thời gian.
- **Phân tích AI** hiển thị lần chấm gần nhất và nhật ký phân trang. Chọn chậu để xem diễn biến điểm, hoặc chọn **Chi tiết** để đối chiếu hai cửa sổ đo.
- Để sao lưu, dừng Gateway rồi sao chép SQLite ở `data/smartplant.sqlite3` cùng các tệp `-wal` và `-shm` nếu còn tồn tại. Lưu cấu hình kết nối riêng nếu cần phục hồi trên PC khác.

## OTA và đồng bộ

Chọn tệp `.bin` hoặc gói Core IoT trong **Cập nhật firmware**. Gateway xác minh phiên bản và phân vùng sau khởi động. Trạng thái **Chưa xác minh** yêu cầu đối chiếu trạng thái board trước khi nạp lại.

Gateway lưu số đo và sự kiện OTA đã nhận vào SQLite để đồng bộ theo thời điểm gốc. Core IoT hiển thị trạng thái với nguồn **Web board**, **Gateway** hoặc **Core IoT**. Khi kết nối cloud gián đoạn, Gateway gửi tiếp hàng đợi sau khi kết nối lại. [Quy trình OTA](../ota_demo/README.md)
