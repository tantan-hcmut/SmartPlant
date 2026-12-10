# Firmware SmartPlant

Ứng dụng C++ cho OhStem YOLO UNO (ESP32-S3). Giao diện web được lưu trên LittleFS.

## Kết nối phần cứng

| Thiết bị | Cổng trên YOLO UNO |
| --- | --- |
| DHT20 và LCD1602 | Bus I²C, SDA GPIO11, SCL GPIO12. DHT20 dùng địa chỉ `0x38`. |
| Đầu dò đất hai chấu | Grove A0–A1, tín hiệu A0/GPIO1 |
| Công tắc bơm USB | D9/GPIO18, bơm nối OUT1 |
| LED đơn và RGB | GPIO48 và GPIO45 |

Firmware lấy trung vị của 25 mẫu ADC. Chỉ số độ ẩm đất được tính bằng `100 × ADC / 1445`, giới hạn từ 0 đến 100%. Mốc 1445 là giá trị tham chiếu ướt của cấu hình này.

## Build và nạp

Cài PlatformIO Core và cắm USB vào board. Chạy từ thư mục `firmware`. Thay `COM7` bằng cổng do `pio device list` báo.

```powershell
pio device list
pio run -e yolo_uno
pio run -e yolo_uno -t upload --upload-port COM7
pio run -e yolo_uno -t uploadfs --upload-port COM7
```

Ảnh ứng dụng nằm trong `.pio/build/yolo_uno/firmware.bin`. Khi sửa giao diện trong `data/`, nạp lại LittleFS bằng `uploadfs`. Nếu PC không bắt được bootloader, giữ **BOOT**, bấm **RESET**, rồi nhả **BOOT** để nạp qua USB.

## Thiết lập và vận hành

1. Kết nối Wi-Fi `SmartPlant-XXXXXX` bằng mật khẩu AP mặc định `12345678` và mở [192.168.4.1](http://192.168.4.1/).
2. Trong **Kết nối → Wi-Fi**, chọn mạng 2,4 GHz. Sau khi board kết nối, dùng IP LAN trên LCD để mở web board.
3. Trong **Kết nối → MQTT broker**, nhập IP LAN, cổng và tài khoản của broker. Cổng theo cấu hình Mosquitto, mặc định là 1883.
4. Nhấn nhanh **BOOT** để hiện mã trên LCD. Ghép chậu theo [hướng dẫn Gateway](../gateway/README.md#quản-lý-thiết-bị).

Dùng **Tổng quan** hoặc `GET /api/state` để kiểm tra trạng thái. Qua USB, gửi `?` ở tốc độ 115200 baud để đọc JSON trạng thái.

## BOOT và RESET

| Thao tác | Hành vi |
| --- | --- |
| Nhấn nhanh **BOOT** khi đã kết nối MQTT và chưa ghép | Mở mã ghép trên LCD trong 2 phút |
| Nhấn nhanh **BOOT** khi đã ghép | LCD báo `ALREADY PAIRED` |
| Giữ **BOOT** ít nhất 3 giây rồi nhả khi hiện `FACTORY RESET` | Dừng bơm, xóa cấu hình Wi-Fi, MQTT, khóa ghép và cài đặt board, rồi mở lại AP |
| Bấm **RESET** | Khởi động lại với cấu hình đã lưu |

**Factory Reset** giữ phiên bản firmware đang chạy. Nếu Gateway vẫn giữ phiên ghép cũ, dùng **Gỡ khỏi Gateway** trước khi ghép lại. Trong lúc OTA, firmware bỏ qua nút BOOT. [Quy trình cập nhật OTA](../ota_demo/README.md)
