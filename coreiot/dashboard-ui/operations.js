const usable = rows.filter(row => isOnline(row) && flag(row.soil_valid) && number(row.soil) !== null);
const series = usable.map(row => {
  const soil = number(row.soil), threshold = number(row.dryThreshold);
  const forecast = flag(row.forecast_valid) ? number(row.forecast) : null;
  return {row, soil, threshold, forecast, rank: threshold == null ? Infinity : Math.min(soil, forecast ?? soil) - threshold};
}).sort((a, b) => a.rank - b.rank || a.soil - b.soil);
const clamp = value => Math.max(0, Math.min(100, value));
const visibleRows = 4;
const items = series.slice(0, visibleRows).map(({row, soil, threshold, forecast}) => {
  const url = nodeLink(row, "nodeAi"), tone = threshold != null && soil <= threshold ? "care" : "normal";
  const track = '<div class="sp-track" aria-hidden="true"><i class="sp-fill sp-' + tone + '" style="width:' + clamp(soil) + '%"></i>' +
    (threshold == null ? '' : '<i class="sp-threshold" style="left:' + clamp(threshold) + '%"></i>') +
    (forecast == null ? '' : '<i class="sp-prediction" style="left:' + clamp(forecast) + '%"></i>') + '</div>';
  const clue = 'Hiện tại ' + format(soil) + '%' + (threshold == null ? '' : ', ngưỡng khô ' + format(threshold) + '%') +
    (forecast == null ? '' : ', dự báo ' + format(forecast) + '%');
  const key = url ? '<a href="' + url + '">' + identity(row) + '</a>' : '<b>' + identity(row) + '</b>';
  return '<div class="sp-bullet" title="' + escape(clue) + '">' + key +
    '<strong>' + metric(soil, "%") + (forecast === null ? "" : '<span class="sp-bullet-forecast"> → ' + metric(forecast, "%") + '</span>') +
    '</strong>' + track + '</div>';
}).join("");
const remainder = series.length - visibleRows;
const allPlants = route([{id:"default", params:{}}, {id:"plants", params:{}}]);
return '<section class="sp-operations"><article class="sp-module"><h3>' +
  icon("water_drop") + 'Độ ẩm và ngưỡng khô</h3><div class="sp-legend"><span><i></i>Hiện tại</span>' +
  '<span><i></i>Ngưỡng khô</span><span><i></i>Dự báo +60′</span></div><div class="sp-bullets">' +
  (items || '<p class="sp-empty">Chưa có số đo ẩm đất hợp lệ từ chậu trực tuyến.</p>') +
  '</div>' + (remainder > 0 ? '<a class="sp-more-plants" href="' + allPlants +
    '">Xem thêm ' + remainder + ' chậu ' + icon("arrow_forward") + '</a>' : "") + '</article></section>';
