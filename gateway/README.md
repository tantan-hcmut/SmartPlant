# SmartPlant Gateway

Gateway quản lý các chậu đã ghép, ghi lịch sử vào SQLite và chạy web vận hành trên địa chỉ loopback của PC.

## Cài và chạy

Yêu cầu Python 3.12 x64 và Mosquitto. Mở PowerShell trong `gateway`.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -B app.py
```

Mở http://127.0.0.1:8080/ để cấu hình kết nối MQTT.
