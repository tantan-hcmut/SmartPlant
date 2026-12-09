# Dataset SmartPlant

Pipeline [huấn luyện](../README.md#huấn-luyện) tải snapshot về `raw/`. Danh sách nguồn, tên tệp và SHA-256 nằm trong [download.py](download.py).

| Nguồn | Dữ liệu sử dụng |
| --- | --- |
| [Wageningen AGC4](https://doi.org/10.4121/fa102772-32db-4b30-bace-12f2016722ce.v1) | Thời gian, điện môi từng đầu dò và thời gian cấp nước để huấn luyện TinyML |
| [CropWhisperAI](https://doi.org/10.3390/agriengineering8110493) | Thời gian, vị trí, nhiệt độ, độ ẩm không khí, độ ẩm đất và trạng thái cảm biến để huấn luyện Gateway |
| [Eucalyptus v3](https://data.mendeley.com/datasets/2m9rcy3dr9/3) | Ngày, giờ, nhiệt độ và độ ẩm để đánh giá Gateway trên nguồn khác |

## Tiền xử lý

- **TinyML**. Chuẩn hóa điện môi theo phân vị 5% và 95% của từng đầu dò trong 10 ngày đầu. Lấy trung vị mỗi 10 phút. Loại cửa sổ thiếu số đo hoặc đi qua lần tưới và 30 phút chờ ngấm. Khoang `trigger` dùng để đánh giá bản INT8.
- **Gateway**. Chia dữ liệu theo thời gian trước khi ghép hai cửa sổ 10 phút của cùng thiết bị. Tính chênh lệch trung vị giữa hai cửa sổ và chọn ngưỡng phân vị 99 trên tập validation. Dataset Eucalyptus chỉ dùng các cửa sổ có mật độ đo đủ.

Khi kiểm tra trên SmartPlant, đối chiếu đầu dò thực theo [sơ đồ chân và thang đo firmware](../../firmware/README.md#kết-nối-phần-cứng).
