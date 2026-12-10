# SmartPlant Gateway

Gateway quản lý các chậu đã ghép, ghi lịch sử vào SQLite và đồng bộ với Core IoT qua MQTT. Web vận hành nghe trên địa chỉ loopback của PC.

## Cài và chạy

Yêu cầu Python 3.12 x64 và [Mosquitto](../mqtt_broker/README.md). Mở PowerShell trong `gateway`.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -B app.py
```

Mở [http://127.0.0.1:8080/](http://127.0.0.1:8080/). Trong **Kết nối → Broker MQTT**, dùng `127.0.0.1:1883` nếu broker chạy cùng PC. Nhập tài khoản đã đặt trên broker. Để đồng bộ cloud, nhập địa chỉ MQTT và token thiết bị tại **Kết nối → Core IoT**.

## Quản lý thiết bị

| Việc cần làm | Đường thao tác |
| --- | --- |
| Thêm chậu | Nhấn nhanh BOOT trên board có kết nối MQTT. Mở **Thiết bị → Ghép chậu**, chọn board, nhập mã LCD và đặt khu, luống, ô trồng. |
| Sửa vị trí | Trong **Thiết bị**, bấm **Sửa vị trí** trên dòng chậu. Chọn khu, luống và ô trồng, rồi lưu. |
| Gỡ chậu | Trong **Thiết bị**, bấm **Gỡ khỏi Gateway** trên dòng chậu. Khi board đang tưới, dừng bơm trước. |
| Khôi phục board | Trong **Cấu hình → Bảo trì**, chọn **Khôi phục cài đặt gốc** và thiết lập lại từ web board. |

Gỡ chậu giải phóng vị trí, bỏ cấu hình chờ và dừng đồng bộ chậu. Gateway gửi lệnh MQTT đã xác thực để board bỏ khóa ghép. Với board ngoại tuyến, Gateway giữ lệnh và gửi khi board kết nối lại. Lịch sử và cấu hình tại chỗ được giữ. Sau khi board nhận lệnh, nhấn nhanh BOOT để lấy mã mới. Thao tác [xóa trên Core IoT](../coreiot/README.md#quản-lý-chậu) xử lý bản ghi cloud.

**Tưới** gồm điều khiển bơm, chế độ và ngưỡng tưới. **Cấu hình** của chậu gồm đèn, Wi-Fi, MQTT và bảo trì. Gateway lấy vị trí và cấu hình tưới, đèn từ dữ liệu đã đồng bộ. Các hộp thoại mạng đọc cấu hình trực tiếp qua IP LAN mà board báo.

## Cấu hình và dữ liệu

| Đường dẫn | Công dụng |
| --- | --- |
| `config.example.toml` | Mẫu cài đặt cho lần chạy đầu |
| `config.toml` | Thông tin kết nối của PC, tạo khi lưu trên web |
| `data/smartplant.sqlite3` | Lịch sử, vị trí chậu, khóa ghép và yêu cầu chờ |
| `model/` | Model phát hiện bất thường và metadata |

Dùng `--config` hoặc `--db` để thay đường dẫn. Trước khi khởi tạo lại SQLite, gỡ từng chậu và chờ board nhận lệnh bỏ khóa. Dừng Gateway, sao lưu hoặc di chuyển bộ tệp `smartplant.sqlite3`, `smartplant.sqlite3-wal` và `smartplant.sqlite3-shm` nếu còn tồn tại, rồi khởi động lại. Ghép lại từng chậu bằng mã LCD.

Trong **Phân tích AI**, chọn kết quả để xem hai cửa sổ đo và nguyên nhân bỏ qua. Trong **Lịch sử**, lọc theo chậu và xuất CSV. [Cập nhật firmware](../ota_demo/README.md)

## Tổ chức và hành vi khi gián đoạn

- `mqtt_service.py` quản lý ghép chậu, phiên lệnh và điều phối dữ liệu. `telemetry.py` kiểm tra số đo và điều kiện cảnh báo đất khô. `anomaly.py` tạo cửa sổ và chạy model. Tự tiếp tục tưới sau khi AI tạm dừng cần hai cửa sổ bình thường liên tiếp và DHT20 hợp lệ.
- `storage.py` lưu số đo và hàng chờ tải lên trong cùng giao dịch SQLite. `cloud_history.py` chuyển số đo và sự kiện theo lô, giữ thời điểm gốc và đánh dấu đã giao sau khi broker Core IoT xác nhận. Các bản ghi vẫn chờ trong SQLite khi mất kết nối cloud. Luồng gửi lại được tiếp tục khi Gateway nhận trạng thái trực tuyến của chậu.
- Cấu hình đang chờ mang phiên bản cấu hình lúc người dùng chỉnh. Nếu board sửa cùng lúc, Gateway báo xung đột. Tải lại cấu hình hiện tại trước khi lưu lần nữa. Nếu yêu cầu mới thay thế yêu cầu cũ trước lúc Gateway gửi, chỉ yêu cầu còn hiệu lực được gửi.
- `maintenance.py` điều phối OTA, `core_ota.py` đọc gói và kiểm tra SHA-256, `node_admin.py` kiểm tra đích LAN và xác nhận phân vùng sau khi khởi động. Với lỗi mất xác nhận lệnh bơm, đọc lại trạng thái hiện tại của chậu trước khi gửi lệnh tiếp theo.
- Trong `web/`, `script.js` điều phối các màn hình. `firmware-update.js` giữ trạng thái cập nhật riêng. `api.js` và `dialogs.js` cung cấp thao tác HTTP và hộp thoại dùng chung.

Hàng chờ giữ những mẫu Gateway đã nhận. Số đo phát sinh khi board mất kết nối với broker hoặc khi PC đã tắt có thể thiếu trong lịch sử.

## Thời gian chờ OTA

Gateway dành tối đa 180 giây để gửi ảnh và chờ phản hồi HTTP, sau đó chờ thêm tối đa 90 giây để đọc phân vùng sau khởi động. Khi mất phản hồi, Gateway tiếp tục kiểm tra trạng thái của board. Hết thời gian kiểm tra mà chưa rõ kết quả, Gateway báo **Chưa xác minh**. Kiểm tra bản đang chạy trước khi gửi lệnh nạp lại.
