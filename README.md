# SmartPlant

[**Xem dashboard**](https://app.coreiot.io/dashboard/2e43b9c0-f189-11f1-8f3c-9d5fb269b645?publicId=35c64590-d5fb-11f1-9298-f795494fee72) · [**Tải mã nguồn để build**](https://github.com/tantan-hcmut/SmartPlant/releases/download/ota-demo-v1/SmartPlant-source.zip)

[**Xem thử Firmware**](https://tantan-hcmut.github.io/SmartPlant/firmware/) · [**Xem thử Gateway**](https://tantan-hcmut.github.io/SmartPlant/gateway/)

Hai bản xem thử dùng dữ liệu mẫu. Có thể chuyển tab, chọn bộ lọc và mở các hộp thoại điều khiển ngay trong trình duyệt.

SmartPlant quản lý tưới theo chậu. YOLO UNO đọc DHT20 và đầu dò đất, chạy dự báo TinyML và điều khiển bơm. Gateway nhận số đo qua MQTT, lưu lịch sử vào SQLite, phát hiện bất thường và đồng bộ với Core IoT.

## Kiến trúc

```mermaid
flowchart LR
    Board["YOLO UNO · Cảm biến, bơm và TinyML"]
    Broker["Mosquitto · MQTT"]
    Gateway["Gateway · SQLite và phát hiện bất thường"]
    Cloud["Core IoT · Dashboard và cảnh báo"]
    Board <-->|MQTT| Broker
    Broker <-->|MQTT| Gateway
    Gateway <-->|MQTT qua TLS| Cloud
```

### Toàn vườn trên Core IoT

![Toàn vườn trong Core IoT quản trị với nút Tưới nhiều chậu, Dừng tưới nhiều chậu và biểu đồ độ ẩm đất](docs/images/coreiot-toan-vuon.jpg)

Ảnh chụp bản quản trị với số đo mô phỏng từ hai chậu demo.

### Từng chậu trên Core IoT

![Dashboard quản trị Từng chậu với nút Điều khiển bơm, Cấu hình và biểu đồ số đo, dự báo](docs/images/coreiot-tung-chau.jpg)

[Xem tab Cấu hình & OTA với nút Chọn gói OTA và bảng trạng thái firmware](docs/images/coreiot-tung-chau-ota.jpg)

### Gateway cục bộ

![Tổng quan Gateway với sơ đồ khu trồng, trạng thái chậu và số đo](docs/images/gateway-tong-quan.jpg)

### Firmware trên YOLO UNO

![Giao diện firmware với nhiệt độ, độ ẩm, dự báo và biểu đồ trong phiên](docs/images/firmware-tong-quan.jpg)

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
