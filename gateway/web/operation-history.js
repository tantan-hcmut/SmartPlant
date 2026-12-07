const analysisStates = {
  scored: "Đã phân tích",
  watering_or_soaking: "Đang tưới hoặc ngấm",
  invalid_current_reading: "Số đo lỗi",
  invalid_reference_reading: "Mẫu tham chiếu lỗi",
  need_10_minute_pair: "Chờ hai khoảng đo",
  insufficient_bucket_samples: "Thiếu mẫu",
};

const operationNames = {
  pump: value => value ? "Bơm bật" : "Bơm tắt",
  mode: value => ({manual:"Thủ công", auto:"Tự động", ai:"Tự động có dự báo"})[value],
  ai_pause: value => value ? "AI tạm dừng tưới" : "Bỏ tạm dừng tưới",
  ai_status: value => analysisStates[value] ?? "Không đánh giá",
  water_trigger: value => ({manual:"Tưới tay",dry:"Tưới do đất khô",forecast:"Tưới sớm theo dự báo"})[value],
  ota: value => ({
    QUEUED:"OTA đang chờ", DOWNLOADING:"Đang tải gói OTA", VERIFIED:"Đã xác minh gói OTA",
    UPDATING:"Đang nạp firmware", RESTARTING:"Đang chờ xác nhận sau khi nạp",
    UPDATED:"Đã xác nhận firmware", UNCONFIRMED:"Chưa xác minh được firmware", FAILED:"Cập nhật thất bại",
    REJECTED:"Từ chối cập nhật", SKIPPED:"Bỏ qua cập nhật",
  })[value] || value,
};

export function operationLabel(event) {
  return Object.hasOwn(operationNames, event.kind) ? operationNames[event.kind](event.value) : "";
}

export function downloadOperationCsv(events) {
  const quote = value => '"' + String(value ?? "").replaceAll('"', '""') + '"';
  const rows = events.map(event => [new Date(event.ts).toISOString(), event.node, event.label]);
  const csv = [["Thời gian UTC", "Chậu", "Sự kiện"], ...rows]
    .map(row => row.map(quote).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], {type:"text/csv;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "smartplant-van-hanh.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
