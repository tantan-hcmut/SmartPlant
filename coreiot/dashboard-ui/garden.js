if (!ctx.settings.publicView && isPublic) {
  location.replace(route([{id: "public", params: {}}]).replaceAll("&amp;", "&"));
  return '<p class="sp-empty">Đang mở chế độ chỉ xem…</p>';
}

const live = rows.filter(isOnline);
const online = live.length;
const watering = rows.filter(isWatering).length;
const last = !online && rows.reduce((latest, row) => lastContact(row) > lastContact(latest) ? row : latest, {});
function average(key, validity) {
  const values = live.filter(row => !fault(row[validity])).map(row => number(row[key])).filter(value => value !== null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}
const labels = [
  {slot:"air", tone:"heat", symbol:"thermostat", title:"Nhiệt độ TB", value:metric(average("temperature", "dht_valid"), "°C")},
  {slot:"humidity", tone:"water", symbol:"air", title:"Ẩm không khí TB", value:metric(average("humidity", "dht_valid"), "%")},
  {slot:"soil", tone:"normal", symbol:"grass", title:"Ẩm đất TB", value:metric(average("soil", "soil_valid"), "%")},
  {slot:"pump", tone:"water", symbol:"water_drop", title:"Đang tưới", value:live.some(row => flagKnown(row.pump)) ? watering + "<small> chậu</small>" : "—"},
  {slot:"online", tone:online ? "normal" : "offline", symbol:"sensors", title:"Trực tuyến", value:online + "<small> / " + rows.length + " chậu</small>"},
].map(sceneLabel).join("");

const contactTime = last && seen(last);

const beds = ["herbs", "lettuce", "flowers"].map(gardenBed).join("");
const artwork = gardenLandscape('<div class="sp-terraces">' + beds +
  '</div><i class="sp-tree"></i><div class="sp-waterworks">' +
  '<i class="sp-water-feed"></i><i class="sp-water-main"></i><i class="sp-water-manifold"></i>' +
  '<i class="sp-water-branch sp-water-row-one"></i><i class="sp-water-branch sp-water-row-two"></i>' +
  '<i class="sp-water-branch sp-water-row-three"></i><div class="sp-water-tank"><i></i></div>' +
  '<div class="sp-water-motor"><i></i></div></div>');

return '<section class="sp-shell sp-garden"><div class="sp-garden-scene' + (watering ? ' sp-flow' : '') + '">' + artwork +
  '<header class="sp-hero-copy"><h2>Toàn vườn</h2>' +
  (contactTime ? '<time>Cập nhật lần cuối · ' + escape(contactTime) + '</time>' : '') + '</header>' +
  '<div class="sp-garden-labels">' + labels + '</div></div>' +
  '</section>';
