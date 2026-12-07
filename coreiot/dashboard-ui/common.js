const escape = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);
const icon = name => '<span class="material-icons sp-icon" aria-hidden="true">' + name + '</span>';
const flag = value => [true, 1, "true", "1"].includes(value);
const flagKnown = value => flag(value) || [false, 0, "false", "0"].includes(value);
const fault = value => flagKnown(value) && !flag(value);
const number = value => value == null || value === "" || typeof value === "boolean" || !Number.isFinite(+value) ? null : +value;
const format = value => value.toLocaleString("vi-VN", {maximumFractionDigits: 1});
const metric = (value, unit) => value === null ? "—" : format(value) + (unit ? '<small>' + unit + '</small>' : "");
const rows = (data || []).filter(row => row.entityName || row.entityLabel);
const isPublic = new URLSearchParams(location.search).has("publicId");
const maxContactAgeMs = 90_000;
const onlineSamples = new Map();
for (const item of ctx.data || []) {
  if (item.dataKey?.name !== "online") continue;
  const entity = item.datasource;
  const ts = number(item.data?.at(-1)?.[0]);
  if (entity && ts > 0) onlineSamples.set(entity.entityId?.id || entity.entityId || entity.entityName, ts);
}
const lastContact = row => number(row.node_last_seen) ??
  onlineSamples.get(row.entityId?.id || row.entityId || row.entityName) ?? null;
const lostFeed = row => {
  const ts = lastContact(row);
  return flag(row.online) && (fault(row.active) || (ts > 0 && Date.now() - ts > maxContactAgeMs));
};
const isOnline = row => flag(row.online) && !lostFeed(row);
const isWatering = row => isOnline(row) && flag(row.pump);
const needsCare = row => isOnline(row) && (flag(row.soil_alarm) || flag(row.aiPaused) || fault(row.soil_valid) || fault(row.dht_valid));
const identity = row => escape(row.entityLabel || row.entityName || "");
const simpleDate = new Intl.DateTimeFormat("vi-VN", {hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh"});
const seen = row => lastContact(row) > 0 ? simpleDate.format(lastContact(row)) : "";
const maxGardenIndex = 24;
function positionOf(row) {
  let position = row.gardenPosition;
  try {
    if (typeof position === "string" && position) position = JSON.parse(position);
  } catch {
    return null;
  }
  return position && typeof position.zone === "string" && position.zone.trim() &&
    [position.bed, position.slot].every(index => Number.isInteger(index) && index > 0 && index <= maxGardenIndex)
    ? position : null;
}
const selectParams = row => {
  const id = row.entityId?.id || row.entityId;
  const entityType = row.entityId?.entityType || row.entityType;
  if (!/^[a-f0-9-]{36}$/i.test(id || "") || entityType !== (isPublic ? "ENTITY_VIEW" : "DEVICE")) return null;
  return {entityId: {id, entityType}, entityName: row.entityName, entityLabel: row.entityLabel};
};
function route(states, path = location.pathname) {
  const query = new URLSearchParams(location.search);
  const binary = String.fromCharCode(...new TextEncoder().encode(JSON.stringify(states)));
  query.set("state", encodeURIComponent(btoa(binary)));
  return escape(path + "?" + query.toString());
}
function nodeLink(row, detail = isPublic ? "publicNode" : "node", path) {
  const params = selectParams(row);
  return params ? route([{id: isPublic ? "public" : "default", params: {}}, {id: detail, params}], path) : "";
}
function status(row) {
  if (lostFeed(row)) return ["offline", "sync_disabled", "Mất cập nhật"];
  if (!isOnline(row)) return ["offline", "wifi_off", flagKnown(row.online) || lastContact(row) > 0 ? "Ngoại tuyến" : "Chờ số đo"];
  if (isWatering(row)) return ["water", "water_drop", "Đang tưới"];
  if (needsCare(row)) return ["care", "warning", "Cần kiểm tra"];
  return ["normal", "sensors", "Trực tuyến"];
}
function pill(tone, symbol, title) {
  return '<span class="sp-pill sp-' + tone + '">' + icon(symbol) + title + '</span>';
}
function sceneLabel({slot, tone, symbol, title, value, detail = ""}) {
  return '<div class="sp-scene-label sp-mark-' + slot + ' sp-' + tone + '">' +
    '<span class="sp-scene-symbol">' + icon(symbol) + '</span><div class="sp-scene-caption">' +
    '<span>' + title + '</span><strong>' + value + '</strong>' +
    (detail ? '<small class="sp-scene-detail">' + detail + '</small>' : "") + '</div></div>';
}
function gardenLandscape(landmarks) {
  return '<div class="sp-vista" aria-hidden="true"><i class="sp-sun"></i><i class="sp-cloud"></i>' +
    '<i class="sp-cloud sp-cloud-far"></i><i class="sp-hills"></i><i class="sp-lawn"></i>' +
    '<i class="sp-gravel"></i><i class="sp-fence"></i>' + landmarks + '</div>';
}
function gardenBed(kind) {
  return '<div class="sp-bed sp-bed-' + kind + '"><div class="sp-seedlings">' + '<i></i>'.repeat(7) +
    '</div></div>';
}
