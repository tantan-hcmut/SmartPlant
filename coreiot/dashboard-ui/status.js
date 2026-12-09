const view = ctx.settings.statusView;
if (isPublic && ctx.settings.spRedirectPublicPicker) {
  location.replace(route([{id: "public", params: {}}]).replaceAll("&amp;", "&"));
  return '<p class="sp-empty">Đang mở chế độ chỉ xem…</p>';
}
const row = rows[0] || {};
const live = rows.filter(isOnline);
const online = isOnline(row);
const render = figures => '<section class="sp-status" aria-label="' + escape(ctx.settings.statusTitle) + '">' +
  figures.map(([symbol, title, value, tone]) =>
    '<div class="sp-status-item"><span class="sp-icon-tile sp-' + tone + '">' + icon(symbol) +
    '</span><div><span>' + title + '</span><strong>' + value + '</strong></div></div>').join("") + '</section>';
const mode = {manual:"Thủ công", auto:"Tự động", ai:"Có dự báo"}[row.mode] || "—";
const version = row.version ? escape(row.version) : "—";
const otaBusy = ["QUEUED", "DOWNLOADING", "VERIFIED", "UPDATING", "RESTARTING"];
const percent = (key, validity) => metric(fault(row[validity]) ? null : number(row[key]), "%");
const guard = flag(row.aiPaused) ? "Đang chặn" : flagKnown(row.aiPaused) ? "Không chặn" : "—";
let cfgSync = row.configSync;
if (typeof cfgSync === "string") {
  try { cfgSync = JSON.parse(cfgSync); } catch { cfgSync = null; }
}
const sync = ({
  pending:"Chờ đồng bộ", applied:"Đã áp dụng", conflict:"Có cấu hình mới hơn",
  rejected:"Bị từ chối", factory_reset:"Đã đặt lại"
})[cfgSync?.status];
const fleet = [
  ["park","Chậu đã ghép",rows.length,"ink"],
  ["sensors","Trực tuyến",live.length,"normal"],
  ["water_drop","Đang tưới",live.filter(isWatering).length,"water"],
  ["warning","Cần kiểm tra",live.filter(needsCare).length,"care"],
];
const alternatives = {
  picker: isPublic ? [
    ["grass","Chậu được chia sẻ",rows.length,"ink"],
    ["sensors","Trực tuyến",live.length,"normal"],
    ["water_drop","Đang tưới",live.filter(isWatering).length,"water"],
  ] : fleet,
  maintenance: [
    ["system_update_alt","Đang cập nhật",rows.filter(item => otaBusy.includes(item.ota_state)).length,"water"],
    ["sensors","Trực tuyến",live.length,"normal"],
    ["wifi_off","Ngoại tuyến",rows.length - live.length,"offline"],
    ["warning","Lỗi cập nhật",rows.filter(item => ["FAILED","REJECTED"].includes(item.ota_state)).length,"care"],
  ],
  nodeConfig: [
    ["memory","Firmware",version,"normal"],
    ["tune","Chế độ tưới",mode,"ink"],
    ["sync","Đồng bộ cài đặt",sync || "—",cfgSync?.status === "applied" ? "normal" : "ink"],
    ["sensors","Kết nối board",online ? "Trực tuyến" : status(row)[2],online ? "normal" : "offline"],
  ],
  nodeAi: [
    ["grass","Ẩm đất",percent("soil","soil_valid"),"normal"],
    ["auto_graph","Dự báo +60′",percent("forecast","forecast_valid"),"forecast"],
    ["water_drop","Ngưỡng khô",metric(number(row.dryThreshold),"%"),"care"],
    ["shield","Chặn tưới do AI",guard,flag(row.aiPaused) ? "care" : "normal"],
  ],
};
return render(alternatives[view] || fleet);
