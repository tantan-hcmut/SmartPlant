# SmartPlant

SmartPlant quản lý tưới theo chậu. YOLO UNO đọc DHT20 và đầu dò đất, chạy dự báo TinyML và điều khiển bơm. Gateway nhận số đo qua MQTT, lưu lịch sử vào SQLite, phát hiện bất thường và đồng bộ với Core IoT.

## Cài và chạy

1. Cài [Mosquitto](mqtt_broker/README.md) trên PC, đặt mật khẩu cho tài khoản `smartplant` và chạy broker trên TCP `1883`.
2. Tạo môi trường Python và chạy [Gateway](gateway/README.md). Mở [http://127.0.0.1:8080/](http://127.0.0.1:8080/), vào **Kết nối → Broker MQTT** và nhập thông tin đã đặt.
3. Nạp chương trình và LittleFS theo [hướng dẫn firmware](firmware/README.md). Kết nối board và PC vào cùng LAN. Trên board, nhập IPv4 LAN của PC làm địa chỉ broker.
4. Nhấn nhanh BOOT trên board để mở mã LCD. Trong **Thiết bị → Ghép chậu** trên Gateway, chọn board, nhập mã và gán khu, luống, ô trồng.
5. Để vận hành từ xa, cấu hình tenant theo [hướng dẫn Core IoT](coreiot/README.md). Core IoT tạo bản ghi chậu khi Gateway đăng ký thiết bị đã ghép.

## Thành phần

| Thư mục | Nội dung |
| --- | --- |
| [firmware](firmware/README.md) | Chương trình YOLO UNO và web cục bộ |
| [gateway](gateway/README.md) | Web vận hành, MQTT, SQLite, đồng bộ cloud và phát hiện bất thường |
| [mqtt_broker](mqtt_broker/README.md) | Bộ cài và cấu hình Mosquitto trên Windows |
| [ai_models](ai_models/README.md) | Huấn luyện CPU, thông số đánh giá và model đã xuất |
| [coreiot](coreiot/README.md) | Dashboard, rule chain, cấu hình cảnh báo và OTA |
| [ota_demo](ota_demo/README.md) | Hai ảnh ứng dụng và ảnh kiểm chứng rollback |

Lần chạy đầu Gateway tự tạo SQLite. Mỗi máy triển khai lưu thông tin đăng nhập broker, Wi-Fi và token Core IoT trong cấu hình cục bộ tương ứng.
