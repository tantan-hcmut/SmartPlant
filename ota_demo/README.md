# Cập nhật firmware SmartPlant

OTA ghi ảnh ứng dụng vào phân vùng dự phòng. Firmware mới chỉ được xác nhận sau khi qua kiểm tra khởi động. Giao diện web LittleFS được nạp riêng.

## Build ảnh

Các môi trường OTA dùng mã nguồn và cấu hình PlatformIO trong thư mục firmware. Từ thư mục gốc có đủ mã nguồn, chạy PlatformIO.

```powershell
pio run -d ota_demo -e ota_v1 -e ota_v2 -e ota_rollback
```

Mỗi môi trường sinh `ota_demo/.pio/build/<môi trường>/firmware.bin`.

| Môi trường | Phiên bản | Mục đích |
| --- | --- | --- |
| `ota_v1` | 1.0.0 | Ứng dụng cơ sở |
| `ota_v2` | 2.0.0 | Ứng dụng có trang LCD dự báo sau 60 phút |
| `ota_rollback` | 2.0.0 | Ảnh kiểm tra lỗi khởi động và quay lui |

Kiểm tra SHA-256 trước khi phân phối ảnh. [Bảng kiểm ảnh phân phối](images/SHA256SUMS) áp dụng cho các tệp trong `images/`. [Tải ảnh OTA đã build](https://github.com/tantan-hcmut/SmartPlant/releases/tag/ota-demo-v1)

## Cập nhật

1. Dừng bơm và đọc phiên bản cùng `hardware.appSlot` qua `GET /api/state`.
2. Chọn ảnh `.bin` trong **Cập nhật firmware** trên web board hoặc Gateway. Với Core IoT, tải ảnh lên kho OTA của hồ sơ Gateway, khai báo phiên bản và SHA-256, rồi chọn gói trên dashboard.
3. Chờ board khởi động lại. Kiểm tra phiên bản, phân vùng và trạng thái xác nhận trên Gateway hoặc Core IoT.

## Kiểm tra rollback

Sau khi xác minh bản ứng dụng đang chạy, nạp ảnh từ `ota_rollback`. Board phải quay về phân vùng trước đó và báo `OTA ROLLBACK`. Đối chiếu lại phiên bản, phân vùng và chi tiết lỗi sau khi board nối lại MQTT.
