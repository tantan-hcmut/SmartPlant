# Mosquitto cho SmartPlant

Mosquitto dùng TCP 1883 và xác thực bằng tệp `runtime/passwd`. Cài trên PC Windows x64 chạy Gateway hoặc PC khác mà board truy cập được qua LAN.

## Cài đặt

Từ thư mục `mqtt_broker`, chạy `./install.ps1` trong PowerShell. Giữ thư mục đích `runtime\mosquitto` và bỏ chọn **Service** khi cài. Để cho phép board kết nối qua LAN, đặt mạng Windows là **Private** rồi chạy PowerShell Administrator.

```powershell
.\install.ps1 -AllowLan
```

## Khởi động và cấu hình client

```powershell
.\start.ps1
```

Lần khởi tạo đầu tiên, nhập mật khẩu cho tài khoản `smartplant`. Có thể chỉ định tài khoản khác bằng `-Username`. Giữ cửa sổ chạy để phục vụ MQTT và nhấn **Ctrl+C** để dừng.

| Client | Máy chủ và cổng |
| --- | --- |
| Gateway cùng PC | `127.0.0.1:1883` |
| Board hoặc Gateway trên PC khác | IPv4 LAN của máy chạy Mosquitto và cổng 1883 |

Dùng cùng tài khoản và mật khẩu trên board và Gateway. Nếu đổi listener trong `mosquitto.conf`, dùng cổng mới ở cả hai client và trong quy tắc tường lửa.

## Đổi mật khẩu và kiểm tra

Dừng broker, đổi mật khẩu, rồi cập nhật thông tin kết nối trên Gateway và board.

```powershell
.\runtime\mosquitto\mosquitto_passwd.exe .\runtime\passwd smartplant
```

Từ PC cùng LAN, dùng `Test-NetConnection <IPv4-của-broker> -Port 1883` để kiểm tra đường mạng. Dùng **Kết nối** trên Gateway để xác minh tài khoản MQTT.
