# Dataset SmartPlant

Lệnh [huấn luyện](../README.md#huấn-luyện-trên-cpu) tải snapshot vào `raw/`. Tên tệp và SHA-256 được khai báo trong `download.py`.

| Nguồn | Cột dùng | Vai trò |
| --- | --- | --- |
| [Wageningen AGC4](https://doi.org/10.4121/fa102772-32db-4b30-bace-12f2016722ce.v1) | `time`, `relative_permittivity` của từng đầu dò và `water_flow_duration` của khoang | Huấn luyện và kiểm tra TinyML |
| [CropWhisperAI](https://doi.org/10.3390/agriengineering8110493) | `Timestamp`, `Location_ID`, `DHT22_Air_Temperature_C`, `DHT22_Humidity_pct`, `Capacitive_Soil_Moisture_pct`, `Sensor_Status` | Huấn luyện và kiểm tra theo thời gian cho Gateway |
| [Eucalyptus v3](https://data.mendeley.com/datasets/2m9rcy3dr9/3) | `Date`, `Time`, `Air Temp`, `Air Hum`, `Soil Moisture` trong các sheet `GWD1`, `GWD2`, `GWD3` | Đánh giá model Gateway trên nguồn khác |

## Tiền xử lý

- **TinyML**. Chuẩn hóa điện môi theo phân vị 5% và 95% của từng đầu dò trong 10 ngày đầu. Lấy trung vị theo khung 10 phút. Loại cửa sổ thiếu số đo hoặc đi qua lúc tưới và 30 phút chờ ngấm. Dùng khoang `trigger` để kiểm tra bản INT8.
- **Gateway**. Lấy trung vị cho hai cửa sổ 10 phút của cùng thiết bị. Chia theo thời gian trước khi ghép cửa sổ. Dùng phân vị 99 của tập validation làm ngưỡng. Sheet `GWD2` thiếu mật độ đo để tạo cặp hợp lệ.

Ở kit thực, DHT20 cung cấp °C và %RH. Độ ẩm đất từ đầu dò hai chấu là chỉ số tương đối `100 × ADC / 4095`. [Sơ đồ kết nối](../../firmware/README.md#kết-nối-phần-cứng)
