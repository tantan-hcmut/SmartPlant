const row = rows[0] || {};
const online = isOnline(row), watering = isWatering(row);
const airFault = online && fault(row.dht_valid), soilFault = online && fault(row.soil_valid);
const forecast = !fault(row.forecast_valid) && !soilFault ? number(row.forecast) : null;
const time = seen(row);
const position = positionOf(row);
const mode = {manual: "Thủ công", auto: "Tự động", ai: "Có dự báo"}[row.mode];
const pump = !online || !flagKnown(row.pump) ? "Chưa rõ" : watering ? "Đang tưới" : "Đã tắt";
const currentState = online ? ["normal", "sensors", "Trực tuyến"] : status(row);
const previous = value => "Lần cuối" + (value == null ? "" : " · " + format(value));
function soilIndicator(value) {
  const dry = number(row.dryThreshold), wet = number(row.wetThreshold);
  if (!online || soilFault || value === null || dry === null || wet === null || dry >= wet ||
      dry < 0 || wet > 100 || value < 0 || value > 100) return "";
  return '<div class="sp-soil-range" role="img" aria-label="Ngưỡng khô ' + dry +
    '%, ngưỡng ẩm ' + wet + '%"><i style="left:' + dry + '%"></i><i style="left:' + wet +
    '%"></i><b style="left:' + value + '%"></b></div>';
}
function sensorLabel(slot, tone, symbol, title, value, unit, failed) {
  return sceneLabel({slot, tone:failed ? "care" : tone, symbol, title,
    value:failed ? "Lỗi cảm biến" : metric(value, unit),
    detail: failed ? previous(value) + (value == null ? "" : " " + unit) :
      slot === "soil" ? soilIndicator(value) : ""});
}
const air = [
  sensorLabel("air", "heat", "thermostat", "Nhiệt độ", number(row.temperature), "°C", airFault),
  sensorLabel("humidity", "water", "air", "Ẩm không khí", number(row.humidity), "%", airFault),
].join("");
const root = [
  sensorLabel("soil", "normal", "grass", "Ẩm đất", number(row.soil), "%", soilFault),
  sensorLabel("forecast", "forecast", "auto_graph", "Dự báo +60 phút", forecast, "%", false),
].join("");
const irrigation = sceneLabel({slot:"pump", tone:watering ? "water" : "ink", symbol:"water_drop", title:"Bơm",
  value:pump, detail:online && row.phase === "soaking" ? "Chờ ngấm" : ""});
const query = new URLSearchParams(location.search);
query.delete("state");
const back = new URL(ctx.settings.spSystemUrl || location.pathname, location.origin);
if (isPublic) back.searchParams.set("publicId", query.get("publicId"));
const returnPath = back.pathname + back.search;
const liveSoil = number(row.soil);
const soilTone = online && !soilFault && liveSoil !== null ? Math.max(0, Math.min(100, liveSoil)) / 100 : null;
const foliage = ["left", "middle", "right"].map(branch =>
  '<div class="sp-branch sp-branch-' + branch + '">' + '<i></i>'.repeat(3) + '</div>').join("");
const plant = '<div class="sp-plant-art" aria-hidden="true"' +
  (soilTone === null ? '' : ' style="--soil-tone:' + soilTone + '"') + '>' +
  '<div class="sp-pot-saucer"></div>' + foliage +
  '<div class="sp-pot-body"></div><div class="sp-pot-rim"><i></i></div>' +
  '<div class="sp-falling"><i></i><i></i><i></i></div></div>';
return '<section class="sp-shell sp-plant"><div class="sp-plant-head' + (watering ? " sp-flow" : "") + '">' +
  '<div class="sp-plant-intro"><header class="sp-plant-copy">' +
  (isPublic && !ctx.settings.spPublicNavigation ? '<a href="' + escape(returnPath) + '" class="sp-back">' + icon("arrow_back") +
    (ctx.settings.spSystemUrl ? "Toàn vườn" : "Danh sách chậu") + '</a>' : '') +
  '<h2>' + (identity(row) || "Chậu") +
  '</h2><div class="sp-pills">' + pill(...currentState) + (mode ? pill("ink", "tune", mode) : "") +
  (online && flag(row.aiPaused) ? pill("care", "pause_circle", "AI tạm dừng") : "") + '</div>' +
  (position ? '<p class="sp-plant-location">' + icon("location_on") + escape(position.zone) +
    ' · Luống ' + position.bed + ' · Ô ' + position.slot + '</p>' : '') +
  (time ? '<p class="sp-last-seen">' + (online ? 'Cập nhật · ' : 'Cập nhật lần cuối · ') + escape(time) + '</p>' : '') +
  '</header><div class="sp-node-air"><i class="sp-dht-case" aria-hidden="true"></i><div class="sp-node-air-values">' +
  air + '</div></div></div><div class="sp-plant-view">' + plant +
  '<div class="sp-node-root">' + root + '</div>' +
  '<div class="sp-node-irrigation"><i class="sp-node-pump" aria-hidden="true"></i>' +
  irrigation + '</div></div></div></section>';
