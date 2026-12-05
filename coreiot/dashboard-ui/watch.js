const issues = [];
for (const row of rows) {
  if (!isOnline(row)) {
    const [tone, symbol, label] = status(row);
    issues.push({row, priority:2, tone, symbol, label, detail:"node"});
    continue;
  }
  if (fault(row.dht_valid) || fault(row.soil_valid)) {
    issues.push({row, priority:0, tone:"care", symbol:"sensors_off",
      label:fault(row.soil_valid) ? "Lỗi cảm biến đất" : "Lỗi DHT20", detail:"node"});
    continue;
  }
  if (flag(row.aiPaused)) {
    issues.push({row, priority:1, tone:"forecast", symbol:"pause_circle",
      label:"AI tạm dừng tưới", detail:"nodeAi"});
  } else if (flag(row.soil_alarm)) {
    issues.push({row, priority:3, tone:"care", symbol:"grass", label:"Đất dưới ngưỡng khô", detail:"node"});
  }
}

issues.sort((a, b) => a.priority - b.priority || String(a.row.entityName).localeCompare(String(b.row.entityName)));
const limit = 3;
const rowsHtml = issues.slice(0, limit).map(({row, tone, symbol, label, detail}) => {
  const href = nodeLink(row, detail, ctx.settings.nodeDashboardPath);
  const content = '<span class="sp-watch-flag sp-' + tone + '">' + icon(symbol) + '</span><span><b>' +
    identity(row) + '</b><small>' + label + '</small></span>';
  return href ? '<a href="' + href + '">' + content + icon("chevron_right") + '</a>' : '<div>' + content + '</div>';
}).join("");
const alerts = route([{id:"default", params:{}}, {id:"alerts", params:{}}]);
const roster = route([{id:"default", params:{}}, {id:"plants", params:{}}]);
return '<section class="sp-worklist"><header><h3>' + icon("notifications_active") + 'Cần kiểm tra</h3>' +
  (issues.length ? '<strong>' + issues.length + '</strong>' : '') + '</header>' +
  (rowsHtml ? '<div class="sp-watch-rows">' + rowsHtml + '</div>' :
    '<p class="sp-empty">' + (rows.length ? "Chưa ghi nhận chậu cần kiểm tra." : "Chưa có chậu để theo dõi.") + '</p>') +
  '<footer>' + (issues.length > 2 ? '<a href="' + roster + '">Danh sách chậu</a>' : '') +
  '<a href="' + alerts + '">Mở cảnh báo ' + icon("arrow_forward") + '</a></footer></section>';
