const labels = {
  "Dry soil": "Đất dưới ngưỡng khô",
  "Connection lost": "Mất kết nối",
  "OTA failure": "Cập nhật firmware thất bại",
  "DHT20 error": "Lỗi DHT20",
  "Soil sensor error": "Lỗi cảm biến đất",
  "Sensor fault": "Lỗi cảm biến",
  "AI anomaly": "Số đo bất thường"
};
const type = String(value ?? "").replace(/^SmartPlant\s*·\s*/, "");
const text = Object.hasOwn(labels, type) ? labels[type] : type;
const escaped = text.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);
return '<span class="sp-alarm-kind">' + escaped + '</span>';
