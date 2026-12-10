# Model SmartPlant

| Model | Dữ liệu đầu vào | Đầu ra |
| --- | --- | --- |
| TinyML INT8 | Xu hướng độ ẩm đất từ 13 khung liên tiếp cách nhau 10 phút | Độ ẩm đất dự báo sau 60 phút |
| MinCovDet | Chênh lệch nhiệt độ, độ ẩm không khí và đất giữa hai cửa sổ 10 phút | Điểm Mahalanobis bình phương và kết quả bất thường |

## Huấn luyện

Từ thư mục gốc, dùng Python 3.12 x64. Trên Windows, nên tạo môi trường ảo ở đường dẫn ngắn, ví dụ `C:\sp-ai`, để tránh lỗi độ dài đường dẫn khi cài TensorFlow. Nếu chọn thư mục khác, thay đường dẫn Python trong hai lệnh dưới.

```powershell
py -3.12 -m venv C:\sp-ai
C:\sp-ai\Scripts\python.exe -B -m pip install -r .\ai_models\requirements.txt
C:\sp-ai\Scripts\python.exe -B -m ai_models.train
```

Dùng `--model tinyml` hoặc `--model gateway_ai` để huấn luyện riêng. Pipeline tải và kiểm tra SHA-256 của [dataset](datasets/README.md), đánh giá model rồi xuất kết quả vào `ai_models/artifacts/` khi đạt tiêu chí.

## Tích hợp và đánh giá

1. Firmware đã có [`soil_model_data.h`](../firmware/include/soil_model_data.h) và build được với model đi kèm. Khi huấn luyện lại, dùng header mới ở `ai_models/artifacts/tinyml/soil_model_data.h`. Bạn cũng có thể tải header từ [release TinyML v1](https://github.com/tantan-hcmut/SmartPlant/releases/tag/tinyml-v1). Chép header mới vào `firmware/include/` rồi build theo [hướng dẫn firmware](../firmware/README.md).
2. Chép `gateway_anomaly.joblib` và `metadata.json` từ `artifacts/gateway_ai/` vào `gateway/model/`, rồi khởi động lại [Gateway](../gateway/README.md).
3. Đọc [chỉ số TinyML](artifacts/tinyml/metrics.json) và [chỉ số Gateway](artifacts/gateway_ai/metrics.json) để đối chiếu kết quả huấn luyện. Với board thực, đối chiếu dự báo với số đo sau 60 phút trên cùng chậu.

TinyML khởi tạo các khung chưa có số đo bằng 0 và thay dần khi lấy mẫu. Gateway cần ít nhất hai mẫu hợp lệ mỗi cửa sổ. Trường hợp thiếu mẫu, lỗi cảm biến, đang tưới hoặc chờ ngấm được ghi là chưa chấm điểm.
