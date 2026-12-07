const id = name => document.getElementById(name);
const outcomes = {normal:"Bình thường", anomaly:"Bất thường", unscored:"Chưa chấm điểm"};
export const analysisReasons = {
  invalid_current_reading:"Số đo hiện tại không hợp lệ",
  watering_or_soaking:"Bỏ qua vì đang tưới hoặc chờ ngấm",
  insufficient_bucket_samples:"Chưa đủ mẫu hợp lệ",
  invalid_reference_reading:"Số đo đối chiếu không hợp lệ",
  need_10_minute_pair:"Chưa có hai cửa sổ liên tiếp"
};
const scoreFormat = new Intl.NumberFormat("vi-VN", {maximumFractionDigits:3});
const hourFormat = new Intl.DateTimeFormat("vi-VN", {hour:"2-digit", minute:"2-digit"});
const when = value => new Date(value).toLocaleString("vi-VN");
const hour = value => hourFormat.format(value);
const scoreText = score => Number.isFinite(score) ? scoreFormat.format(score) : "—";
const outcomeOf = row => row?.status === "scored" ? (row.anomaly ? "anomaly" : "normal") : "unscored";

export function analysisLabel(row) {
  return row ? analysisReasons[row.status] || outcomes[outcomeOf(row)] : "Chưa có kết quả";
}

function tag(name, text, className) {
  const element = document.createElement(name);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function link(text, href) {
  const element = tag("a", text, "utility-link");
  element.href = href;
  return element;
}

function badge(row) {
  const element = tag("span", outcomes[outcomeOf(row)], "ai-badge");
  element.dataset.outcome = outcomeOf(row);
  return element;
}

function populate(container, state, build) {
  const signature = JSON.stringify(state);
  if (container.dataset.content === signature) return;
  container.dataset.content = signature;
  container.replaceChildren(...build());
}

function distribution(counts) {
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const bar = tag("div", undefined, "outcome-bar");
  bar.setAttribute("aria-hidden", "true");
  const legend = tag("ul", undefined, "outcome-legend");
  for (const [name, label] of Object.entries(outcomes)) {
    const count = counts[name] || 0;
    if (count) {
      const segment = tag("span");
      segment.dataset.outcome = name;
      segment.style.flexGrow = String(count);
      bar.append(segment);
    }
    const item = tag("li");
    item.dataset.outcome = name;
    item.append(tag("span", label), tag("strong", count));
    legend.append(item);
  }
  bar.hidden = total === 0;
  return [bar, legend];
}

function renderStatus(nodes) {
  const summary = nodes.map(node => ({
    id:node.id, online:node.online, ai:node.ai, paused:node.state?.aiPaused === true,
    mode:node.state?.mode, dht:node.health?.dht_valid,
    forecast:node.health?.forecast_valid && node.online && Number.isFinite(node.reading?.forecast) ?
      Math.round(node.reading.forecast * 10) / 10 : null
  }));
  populate(id("latest-analysis"), summary, () => summary.map(node => {
    const item = tag("li");
    const header = tag("div", undefined, "row");
    header.append(link(node.id, "#nodes/" + node.id));
    if (node.ai) header.append(badge(node.ai));
    item.append(header);
    if (node.ai) {
      const detail = tag("p", when(node.ai.ts) + " · " +
        (Number.isFinite(node.ai.score) ? "Điểm " + scoreText(node.ai.score) : analysisLabel(node.ai)));
      item.append(detail);
    }
    const operation = !node.online ? "Ngoại tuyến" : node.paused ? "Tưới đang tạm dừng" :
      {manual:"Chế độ thủ công", auto:"Tưới tự động", ai:"Tưới tự động có dự báo"}[node.mode] || "Đang chờ trạng thái tưới";
    item.append(tag("strong", operation, node.paused && node.online ? "hold-label" : ""));
    if (node.forecast != null) item.append(tag("p", "Dự báo TinyML +60 phút: " + scoreText(node.forecast) + "%"));
    if (node.online && node.paused) {
      item.append(tag("p", node.dht === false ? "DHT20 lỗi. Cần thao tác để tiếp tục." :
        "Tự tiếp tục sau hai cửa sổ bình thường liên tiếp."));
    }
    const actions = tag("div", undefined, "actions");
    if (node.ai) actions.append(link("Xem số đo", "#history/" + node.id + "/" + node.ai.ts));
    if (node.online && node.paused) {
      const button = tag("button", "Tiếp tục tưới", "secondary");
      button.type = "button";
      button.dataset.resumeNode = node.id;
      actions.append(button);
    }
    if (actions.childElementCount) item.append(actions);
    return item;
  }));
  id("latest-analysis-empty").hidden = Boolean(nodes.length);
}

let trend = null;

function drawScores() {
  const chart = id("analysis-chart");
  const width = chart.clientWidth;
  if (!width || !trend) return;
  const {data, points, high} = trend;
  const left = 43;
  const right = width - 18;
  const top = 14;
  const base = 138;
  const height = 163;
  const toY = ratio => base - Math.log10(1 + ratio) / Math.log10(1 + high) * (base - top);
  const toX = ts => left + (ts - data.window.start) / (data.window.end - data.window.start) * (right - left);
  const parts = document.createDocumentFragment();
  function add(name, attrs, value, parent = parts) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, val] of Object.entries(attrs)) element.setAttribute(key, val);
    if (value !== undefined) element.textContent = value;
    parent.append(element);
    return element;
  }
  const threshold = toY(1);
  add("rect", {x:left, y:top, width:right-left, height:threshold-top, class:"score-high"});
  const levels = [0, 1];
  if (high < 10) levels.push(high);
  else for (let level = 10; level <= high; level *= 10) levels.push(level);
  for (const level of levels) {
    const y = toY(level);
    add("line", {x1:left, x2:right, y1:y, y2:y, class:level === 1 ? "score-limit" : "chart-gridline"});
    add("text", {x:left-7, y:y+4, "text-anchor":"end"}, level ? level + "×" : "0");
  }
  const ticks = 3;
  for (let i = 0; i <= ticks; i++) {
    const ts = data.window.start + (data.window.end - data.window.start) * i / ticks;
    add("text", {x:toX(ts), y:height-5, "text-anchor":i === 0 ? "start" : i === ticks ? "end" : "middle"}, hour(ts));
  }
  for (const row of points) {
    const point = add("circle", {cx:toX(row.ts), cy:toY(row.score / data.model.threshold), r:4, "data-outcome":outcomeOf(row)});
    add("title", {}, when(row.ts) + " · " + analysisLabel(row) + " · " + scoreText(row.score), point);
  }
  chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
  chart.replaceChildren(parts);
}

export function renderAnalysis(data, nodes, selected) {
  populate(id("analysis-scopes"), [selected, nodes.map(node => node.id)], () =>
    [["", "Tất cả chậu"], ...nodes.map(node => [node.id, node.id])].map(([node, text]) => {
      const item = link(text, node ? "#analysis/" + node : "#analysis");
      if (node === selected) item.setAttribute("aria-current", "page");
      return item;
    }));
  const inScope = nodes.filter(node => !selected || node.id === selected);
  renderStatus(inScope);
  populate(id("analysis-distribution"), data.counts, () => distribution(data.counts));
  const {model} = data;
  id("analysis-threshold").textContent = "Ngưỡng " + scoreText(model.threshold);
  id("analysis-method").textContent = `Mỗi ${model.lag_minutes} phút, Gateway so biến động nhiệt độ, ẩm không khí và ẩm đất giữa hai cửa sổ liên tiếp. Mỗi cửa sổ cần ít nhất ${model.minimum_bucket_samples} mẫu hợp lệ.`;
  const points = data.trend.filter(row => Number.isFinite(row.score));
  id("score-plot").hidden = !points.length;
  id("analysis-trend-empty").hidden = Boolean(points.length);
  id("analysis-trend-empty").textContent = inScope.length > 1 ? "Chọn một chậu để xem diễn biến điểm." : "Chưa có điểm trong 6 giờ qua.";
  if (points.length) {
    const peak = Math.max(...points.map(row => row.score / model.threshold), 1);
    const high = Math.max(2, Math.pow(10, Math.ceil(Math.log10(peak))));
    trend = {data, points, high};
    drawScores();
  } else {
    trend = null;
  }
  populate(id("analysis-list"), data.results, () => data.results.map(row => {
    const entry = tag("tr");
    entry.insertCell().append(link(row.node, "#analysis/" + row.node));
    entry.insertCell().textContent = when(row.ts);
    const key = entry.insertCell();
    key.append(badge(row));
    if (outcomeOf(row) === "unscored") key.append(tag("small", analysisLabel(row), "analysis-reason"));
    entry.insertCell().textContent = scoreText(row.score);
    entry.insertCell().append(link("Chi tiết", "#analysis/" + row.node + "/" + row.ts));
    return entry;
  }));
  id("analysis-table").hidden = !data.results.length;
  id("analysis-empty").hidden = Boolean(data.results.length);
  id("analysis-empty").textContent = "Chưa có kết quả theo bộ lọc.";
}

export function renderAnalysisDetail({result, windows}) {
  const target = id("analysis-detail-body");
  const header = tag("div", undefined, "analysis-detail-summary");
  header.append(badge(result), tag("span", result.node + " · " + when(result.ts)),
    tag("strong", "Điểm " + scoreText(result.score)));
  const [previous, current] = windows;
  const table = tag("table", undefined, "fleet-table");
  const head = table.createTHead().insertRow();
  for (const title of ["Số đo trung vị", "Cửa sổ đối chiếu", "Cửa sổ vừa phân tích", "Thay đổi"]) {
    const cell = tag("th", title);
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();
  for (const [label, key, unit, deltaUnit] of [
    ["Nhiệt độ", "temp_c", " °C", " °C"],
    ["Ẩm không khí", "air_rh_pct", "%", " điểm %"],
    ["Ẩm đất", "soil_pct", "%", " điểm %"]
  ]) {
    const row = body.insertRow();
    row.insertCell().textContent = label;
    const a = previous.median?.[key], b = current.median?.[key];
    row.insertCell().textContent = Number.isFinite(a) ? scoreText(a) + unit : "—";
    row.insertCell().textContent = Number.isFinite(b) ? scoreText(b) + unit : "—";
    if (Number.isFinite(a) && Number.isFinite(b)) row.insertCell().textContent = (b > a ? "+" : "") + scoreText(b - a) + deltaUnit;
    else row.insertCell().textContent = "—";
  }
  const range = tag("p", windows.map(window => hour(window.start) + "–" + hour(window.end) +
    " · " + window.valid + "/" + window.samples + " mẫu hợp lệ" + (window.disturbed ? " · có tưới/chờ ngấm" : "")).join("  /  "), "quiet");
  const scroll = tag("div", undefined, "fleet-table-scroll");
  scroll.append(table);
  target.replaceChildren(header);
  if (outcomeOf(result) === "unscored") target.append(tag("p", analysisLabel(result), "quiet"));
  target.append(range, scroll);
  const history = id("analysis-history-link");
  history.href = "#history/" + result.node + "/" + result.ts;
  history.hidden = false;
}

new ResizeObserver(drawScores).observe(id("analysis-chart"));
