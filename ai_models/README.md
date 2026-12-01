# Model SmartPlant

| Model | Đầu vào | Đầu ra |
| --- | --- | --- |
| TinyML INT8 trên YOLO UNO | Ba đặc trưng xu hướng từ 13 khung độ ẩm đất cách nhau 10 phút | Dự báo độ ẩm đất sau 60 phút |
| MinCovDet trên Gateway | Chênh lệch nhiệt độ, ẩm không khí và ẩm đất giữa hai cửa sổ 10 phút | Điểm Mahalanobis bình phương và kết quả bất thường |

## Huấn luyện trên CPU

Dùng Python 3.12 x64. Từ thư mục gốc của SmartPlant, chạy các lệnh sau.

```powershell
py -3.12 -m venv .\ai_models\.venv
.\ai_models\.venv\Scripts\python.exe -B -m pip install -r .\ai_models\requirements.txt
.\ai_models\.venv\Scripts\python.exe -B -m ai_models.train
```

Dùng `--model tinyml` hoặc `--model gateway_ai` để chạy riêng. CLI tải các snapshot vào `ai_models/datasets/raw/`, kiểm tra SHA-256 và xuất model khi đạt tiêu chí đánh giá. [Dataset và các cột sử dụng](datasets/README.md)

## Tích hợp

1. **YOLO UNO**. Chép `artifacts/tinyml/soil_model_data.h` vào `firmware/include/` rồi build firmware. Tệp `soil_forecast_int8.tflite` dùng để kiểm tra đầu ra TFLite. Khi khởi động, các khung chưa lấy mẫu mang giá trị 0 và được thay dần bằng số đo.
2. **Gateway**. Chép `gateway_anomaly.joblib` và `metadata.json` từ `artifacts/gateway_ai/` vào `gateway/model/` rồi khởi động lại Gateway. Model cần ít nhất hai mẫu hợp lệ trong mỗi cửa sổ. Lỗi cảm biến, thiếu mẫu hoặc tưới và chờ ngấm trả trạng thái chưa chấm điểm.

Các báo cáo đánh giá nằm trong [TinyML metrics](artifacts/tinyml/metrics.json) và [Gateway metrics](artifacts/gateway_ai/metrics.json). TinyML đạt MAE 0,870 điểm phần trăm trên khoang kiểm tra Wageningen, so với 1,149 điểm khi giữ nguyên số đo. Tập kiểm tra Gateway thiếu nhãn đầy đủ để tính tỷ lệ báo sai. Với kit DHT20 và đầu dò hai chấu, dùng số đo của chính chậu để đối chiếu dự báo sau 60 phút và kiểm tra các đợt bất thường.
