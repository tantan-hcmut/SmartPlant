const alarmLabels = ["Đất dưới ngưỡng khô", "Mất kết nối", "Cập nhật firmware thất bại",
                     "Lỗi cảm biến", "Số đo bất thường"];
const severityLabels = ["Nghiêm trọng", "Cao", "Trung bình", "Cảnh báo", "Chưa xác định"];
const severityTones = ["critical", "major", "minor", "warning", "unknown"];
const closed = ctx.settings.spAlarmClosed;
const title = closed ? "Cảnh báo đã đóng" : "Cảnh báo đang mở";
const syncedRows = rows.filter(row => row.publicAlarmArchive != null);
const timestamp = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short", timeStyle: "medium", timeZone: "Asia/Ho_Chi_Minh"
});

function json(value) {
  try {
    return typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return null;
  }
}
const validRecord = item => Array.isArray(item) && item.length === 5 &&
  Number.isSafeInteger(item[0]) && item[0] > 0 && alarmLabels[item[1]] && severityLabels[item[2]] &&
  Number.isSafeInteger(item[3]) && item[3] >= 0;
const eventKeys = ctx.settings.spAlarmEventKeys || [];
const archiveEvents = ctx.$scope.spPublicAlarmEvents ||= new Map();
const eventTimestamps = new Map();
for (const sample of ctx.data || []) {
  if (!eventKeys.includes(sample.dataKey?.name)) continue;
  const id = sample.datasource?.entityId?.id || sample.datasource?.entityId;
  const ts = Number(sample.data?.at(-1)?.[0]);
  if (id && ts > (eventTimestamps.get(id) || 0)) eventTimestamps.set(id, ts);
}
let eventsUnavailable = false;
function recordsOf(row) {
  const parsed = json(row.publicAlarmArchive);
  const archive = Array.isArray(parsed) ? parsed : parsed?.records;
  const records = new Map((archive || []).filter(validRecord).map(record => [record[0] + ":" + record[1], record]));
  const asOf = Number(parsed?.asOf) || 0;
  const id = selectParams(row)?.entityId.id;
  const revision = eventTimestamps.get(id) || 0;
  if (!id || revision < asOf || revision === 0) return [...records.values()];

  const cursor = asOf + ":" + revision;
  let cache = archiveEvents.get(id);
  if (cache?.cursor !== cursor) {
    cache = {cursor, events: cache?.events || []};
    archiveEvents.set(id, cache);
    const params = new URLSearchParams({keys: eventKeys.join(","), startTs: asOf,
      endTs: Math.max(revision, Date.now()) + 1000, agg: "NONE", limit: 5000, orderBy: "ASC"});
    ctx.http.get("/api/plugins/telemetry/ENTITY_VIEW/" + id + "/values/timeseries?" + params).subscribe({
      next: response => {
        cache.events = eventKeys.flatMap(key => (response[key] || []).map(sample => ({
          ts: Number(sample.ts), record: json(sample.value)
        }))).filter(event => validRecord(event.record)).sort((left, right) => left.ts - right.ts);
        ctx.$scope.markdownWidget.onDataUpdated();
      },
      error: () => {
        cache.failed = true;
        ctx.$scope.markdownWidget.onDataUpdated();
      }
    });
  }
  eventsUnavailable ||= Boolean(cache.failed);
  for (const {ts, record} of cache.events) {
    if (ts < asOf) continue;
    const key = record[0] + ":" + record[1];
    const before = records.get(key);
    if (!before || !before[3] || record[3]) {
      records.set(key, [...record.slice(0, 4), Number(Boolean(before?.[4] || record[4]))]);
    }
  }
  return [...records.values()];
}

const alarms = syncedRows.flatMap(row => recordsOf(row)
  .filter(record => (record[3] > 0) === closed).map(record => ({row, record})))
  .sort((left, right) => right.record[0] - left.record[0]);
const pageSize = 6;
const parameter = closed ? "closedAlarmPage" : "openAlarmPage";
const query = new URLSearchParams(location.search);
const requested = Number(query.get(parameter));
const pages = Math.max(1, Math.ceil(alarms.length / pageSize));
const page = Number.isSafeInteger(requested) ? Math.min(pages, Math.max(1, requested)) : 1;
const start = (page - 1) * pageSize;
function pageLink(number, label) {
  query.set(parameter, number);
  const href = escape(location.pathname + "?" + query.toString());
  return '<a class="sp-alarm-page" href="' + href + '">' + label + '</a>';
}
const items = alarms.slice(start, start + pageSize).map(({row, record: [created, kind, severity, cleared, ack]}) => {
  const status = ack ? "Đã xác nhận" : "Chưa xác nhận";
  return '<tr><td>' + escape(timestamp.format(created)) + '</td><td>' + identity(row) + '</td><td>' +
    alarmLabels[kind] + '</td><td><span class="sp-alarm-level sp-alarm-' + severityTones[severity] + '">' +
    severityLabels[severity] + '</span></td><td>' + status + '</td>' +
    (closed ? '<td>' + escape(timestamp.format(cleared)) + '</td>' : '') + '</tr>';
}).join("");
const table = '<div class="sp-alarm-table"><table aria-label="' + title + '"><thead><tr><th scope="col">Tạo lúc</th>' +
  '<th scope="col">Chậu</th><th scope="col">Sự cố</th><th scope="col">Mức độ</th><th scope="col">Xác nhận</th>' +
  (closed ? '<th scope="col">Đóng lúc</th>' : '') + '</tr></thead><tbody>' + items + '</tbody></table></div>';
const pagination = pages > 1 ? '<footer class="sp-alarm-pagination" aria-label="Phân trang ' + title.toLowerCase() + '">' +
  (page > 1 ? pageLink(page - 1, "Trang trước") : '') + '<span>' + page + ' / ' + pages + '</span>' +
  (page < pages ? pageLink(page + 1, "Trang sau") : '') + '</footer>' : "";
const empty = syncedRows.length ? "Không có " + title.toLowerCase() + "." : "Chưa đồng bộ lịch sử cảnh báo.";
const readOnly = closed ? "" : '<div class="sp-alarm-readonly"><button type="button" disabled ' +
  'aria-describedby="sp-alarm-readonly-note">Đóng cảnh báo</button>' +
  '<span id="sp-alarm-readonly-note">Link công khai chỉ xem</span></div>';
return '<section class="sp-shell sp-alarm-archive"><header><h2>' + icon(closed ? "task_alt" : "notifications_active") +
  title + '</h2><span>' + (syncedRows.length ? alarms.length + " cảnh báo" : "") + '</span>' + readOnly + '</header>' +
  (eventsUnavailable ? '<p class="sp-empty">Chưa tải được thay đổi mới. Đang hiển thị lịch sử đã đồng bộ.</p>' : '') +
  (alarms.length ? table + pagination : '<p class="sp-empty">' + empty + '</p>') + '</section>';
