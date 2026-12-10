import {api} from "./api.js";
import {confirmAction, notice, showResult} from "./dialogs.js";
import {bindFirmwareUpdate} from "./firmware-update.js";
import {operationLabel} from "./operation-history.js";
import {pager} from "./pager.js";
import {analysisLabel, analysisReasons, renderAnalysis, renderAnalysisDetail} from "./analysis.js";
import {drawFleetChart, renderForecastComparison, renderSoilHeatmap} from "./fleet-chart.js";
import {fillPositionFields, positionLabel, readPosition, renderPositions, updatePositionFields} from "./garden.js";

const id = name => document.getElementById(name);
const series = ["temperature", "humidity", "soil", "forecast"];
const hiddenSeries = new Set();
const labels = {
  overview:"Toàn hệ thống", nodes:"Thiết bị", history:"Lịch sử", analysis:"Phân tích AI",
  alerts:"Cảnh báo", updates:"Cập nhật firmware", network:"Kết nối"
};
const ui = {nodes:[], selected:"", view:"overview", samples:[], busy:false,
  mqtt:null, gatewayUnavailable:false, overviewMetric:"soil"};
let connectionsLoaded = false;
let coreTls = true;
let bins = [];
let moistureRows = [];
let analysisOutcome = "";
let batchKey = "";
const time = (ts, short = false) => ts ? new Date(ts).toLocaleString("vi-VN", short ? {hour:"2-digit",minute:"2-digit"} : {}) : "—";
const number = (value, suffix) => Number.isFinite(value) ? value.toLocaleString("vi-VN", {maximumFractionDigits:1}) + suffix : "—";

function route() {
  const [view, node, tab] = location.hash.slice(1).split("/");
  const validNode = /^SP-[0-9A-F]{6}$/.test(node || "");
  const detail = view === "nodes" && validNode;
  const withHistory = view === "history" && validNode;
  const pumpHistory = view === "history" && node === "pump";
  const pairing = view === "nodes" && node === "pair";
  const next = detail || withHistory ? node : "";
  if (ui.selected !== next) {
    ui.selected = next;
    ui.samples = [];
    cachedSettings = null;
    delete id("update-form").dataset.manualAuth;
    adminForms.irrigation.hidden = adminForms.lights.hidden = true;
    delete id("node-position").dataset.node;
    id("pump-timed").checked = true;
    id("seconds").value = "";
  }
  const section = Object.hasOwn(labels, view) ? view : "overview";
  ui.view = detail ? (["water","admin","update"].includes(tab) ? tab : "telemetry") : section;
  ui.historyEnd = withHistory && /^\d{13}$/.test(tab || "") ? Number(tab) : null;
  ui.analysisNode = section === "analysis" && validNode ? node : "";
  ui.analysisEnd = ui.analysisNode && /^\d{13}$/.test(tab || "") ? Number(tab) : null;
  id("analysis-detail").hidden = !ui.analysisEnd;
  for (const name of Object.keys(labels)) {
    id(name).hidden = name !== section;
    const link = document.querySelector('#sidebar a[href="#' + name + '"]');
    if (name === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  id("node-directory").hidden = detail || pairing;
  id("pair-node").hidden = id("pair-back").hidden = !pairing;
  id("node-context").hidden = !detail;
  id("node-picker").hidden = !detail || ui.nodes.length < 2;
  updateOverviewState();
  id("telemetry").hidden = ui.view !== "telemetry" && !withHistory;
  id("water").hidden = ui.view !== "water";
  id("admin").hidden = ui.view !== "admin";
  id("updates").hidden = section !== "updates" && ui.view !== "update";
  id("batch-update-form").hidden = ui.view === "update";
  id("update-form").hidden = ui.view !== "update";
  id("history-node").value = withHistory ? next : "";
  if (section === "history") {
    operationPage = 1;
    operationRange = null;
    if (pumpHistory) id("operation-kind").value = "pump";
  }
  const telemetry = id("telemetry");
  const previousPanel = withHistory ? id("history-filter") : id("nodes");
  if (telemetry.previousElementSibling !== previousPanel) previousPanel.after(telemetry);
  id("minutes").hidden = withHistory;
  telemetry.classList.toggle("history-telemetry", withHistory);
  if (ui.view === "update") {
    id("update-node").value = next;
    const device = ui.nodes.find(item => item.id === next);
    const fields = id("update-form").elements;
    fields.address.value = device?.state?.lanIp || "";
    fields.password.value = "";
    refreshPackage();
  }
  refreshAccessForms();
  id("title").textContent = detail ? node : pairing ? "Ghép chậu" : labels[section];
  for (const [name, sub] of [["node-telemetry-link","telemetry"],["node-water-link","water"],["node-admin-link","admin"],["node-update-link","update"]]) {
    const link = id(name);
    link.href = "#nodes/" + next + "/" + sub;
    if (ui.view === sub) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  setMenu(false);
  id("node").value = ui.selected;
  controls();
  draw();
  requestHistory();
  if (pairing) {
    window.scrollTo(0, 0);
    id("pair-heading").focus();
    refreshOperations().catch(error => notice("pair-feedback", error.message, true));
  }
  else if (pumpHistory) id("operation-heading").focus();
  else if (ui.analysisEnd) id("analysis-detail-heading").focus();
  else window.scrollTo(0, 0);
  if (section === "network" && !connectionsLoaded) loadConnections();
}

const narrowScreen = matchMedia("(max-width: 700px)");
const sidebar = id("sidebar");
function setMenu(open) {
  const visible = narrowScreen.matches && open;
  sidebar.classList.toggle("open", visible);
  sidebar.inert = narrowScreen.matches && !visible;
  document.querySelector("main").inert = visible;
  id("menu-backdrop").hidden = !visible;
  id("menu").setAttribute("aria-expanded", String(visible));
  document.body.classList.toggle("menu-open", visible);
  if (visible) id("menu-close").focus();
}
function closeMenu() {
  setMenu(false);
  id("menu").focus();
}
id("menu").onclick = () => setMenu(true);
id("menu-close").onclick = closeMenu;
id("menu-backdrop").onclick = closeMenu;
narrowScreen.addEventListener("change", () => setMenu(false));
sidebar.querySelector("nav").addEventListener("click", () => setMenu(false));
document.addEventListener("keydown", event => {
  if (!sidebar.classList.contains("open")) return;
  if (event.key === "Escape") closeMenu();
  if (event.key !== "Tab") return;
  const first = id("menu-close"), last = sidebar.querySelector("nav a:last-child");
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

function controls() {
  const node = ui.nodes.find(node => node.id === ui.selected);
  const running = node?.state?.pump === true;
  const canStart = node?.state?.available === true;
  const idle = node?.online && !ui.busy && !running;
  id("node-online").textContent = node?.online ? "Trực tuyến" : "Ngoại tuyến";
  id("resume-ai").hidden = !(node?.online && node.state?.aiPaused);
  id("admin-reset").disabled = !node?.online;
  const lanAvailable = node?.online && node.state?.lanIp;
  id("admin-reboot").disabled = !lanAvailable;
  id("node-lan-status").textContent = lanAvailable || (node?.online ? "Chưa có IP LAN" : "Ngoại tuyến");
  for (const button of document.querySelectorAll("[data-node-network]")) button.disabled = !lanAvailable;
  id("pump-status").textContent = !node?.online ? "Ngoại tuyến" : !node.state ? "Đang đợi trạng thái" : running ? "Đang tưới" : "Đã tắt";
  id("pump").textContent = running ? "Tắt bơm" : "Bật bơm";
  id("pump").dataset.running = String(running);
  const supportsUntimed = node?.state?.untimedPump === true;
  id("pump-options").disabled = ui.busy || running || !node?.online;
  id("pump-untimed").disabled = !supportsUntimed;
  if (!supportsUntimed) id("pump-timed").checked = true;
  const timed = id("pump-timed").checked;
  const seconds = id("seconds");
  const eligible = idle && canStart && timed && Boolean(seconds.max);
  seconds.disabled = !eligible;
  const invalidDuration = eligible && !seconds.validity.valid;
  const durationError = id("pump-duration-error");
  durationError.hidden = !invalidDuration;
  const durationMessage = invalidDuration ? "Nhập số giây nguyên từ " + seconds.min + " đến " + seconds.max + "." : "";
  if (durationError.textContent !== durationMessage) durationError.textContent = durationMessage;
  seconds.setAttribute("aria-invalid", String(invalidDuration && (seconds.value !== "" || seconds.validity.badInput)));
  id("pump-duration").hidden = !timed;
  id("pump").disabled = ui.busy || !node?.online || (!running && (!canStart || (timed && (!eligible || invalidDuration))));
  id("pump-compatibility").hidden = !node?.online || !node.state || supportsUntimed;
  id("ai-state").textContent = node?.state?.aiPaused ? "Tưới tự động đang tạm dừng" :
    "AI Gateway · " + analysisLabel(node?.ai);
  series.forEach(key => { id(key).textContent = number(node?.reading?.[key], ""); });
  const forecastStatus = id("forecast-status");
  forecastStatus.hidden = !node?.online || Number.isFinite(node.reading?.forecast);
  forecastStatus.textContent = "TinyML chưa có dự báo hợp lệ";
  id("node").disabled = !ui.nodes.length;
  id("node-picker").hidden = !ui.selected || !node;
}

function fillPicker(picker, values, selected) {
  if (picker.options.length !== values.length ||
      values.some(([value, label], index) => picker.options[index].value !== value || picker.options[index].text !== label)) {
    picker.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
  }
  if (picker.value !== selected) picker.value = selected;
}

function deviceRow(node, status, detail) {
  const row = document.createElement("li");
  const link = document.createElement("a");
  link.className = "text-link";
  link.href = "#nodes/" + node;
  link.textContent = node;
  const reason = document.createElement("span");
  reason.textContent = status;
  const seen = document.createElement("span");
  seen.className = "seen quiet";
  seen.textContent = detail;
  row.append(link, reason, seen);
  return row;
}

function directoryRow(node) {
  const status = !node.online ? "Ngoại tuyến" : node.state?.pump ? "Đang tưới" : attention(node) || "Trực tuyến";
  const row = deviceRow(node.id, status, positionLabel(node.position));
  const actions = document.createElement("div");
  actions.className = "device-actions";
  for (const [action, label, style] of [
    ["position", "Sửa vị trí", "secondary"],
    ["detach", "Gỡ khỏi Gateway", "danger"],
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = style;
    button.dataset.action = action;
    button.dataset.node = node.id;
    button.setAttribute("aria-label", label + " " + node.id);
    button.textContent = label;
    actions.append(button);
  }
  row.append(actions);
  return row;
}

function sensorFault(node) {
  if (!node.online) return "";
  const health = node.health;
  return [health?.dht_valid === false && "Lỗi DHT20",
    health?.soil_valid === false && "Lỗi đầu dò đất"]
    .filter(Boolean).join(" · ");
}

function issue(node) {
  if (!node.online) return {label:"Ngoại tuyến",kind:"offline",priority:2};
  const fault = sensorFault(node);
  if (fault) return {label:fault,kind:"fault",priority:3};
  if (node.state?.aiPaused) return {label:"AI tạm dừng tưới",kind:"warning",priority:2};
  const health = node.health;
  if (node.ai?.status === "scored" && node.ai.anomaly) {
    return {label:"Số đo biến động bất thường",kind:"warning",priority:1};
  }
  if (health?.soil_alarm === true) return {label:"Độ ẩm dưới ngưỡng",kind:"warning",priority:1};
  return null;
}

function attention(node) {
  return issue(node)?.label || (node.state?.available === false ? "Điều khiển đang khóa" : "");
}

function replaceRows(list, rows) {
  if (list.dataset.content === rows.map(row => row.textContent).join("|")) return;
  list.dataset.content = rows.map(row => row.textContent).join("|");
  list.replaceChildren(...rows);
}

function fleetReadingRow(node) {
  const row = document.createElement("tr");
  const name = document.createElement("th");
  name.scope = "row";
  const link = document.createElement("a");
  link.className = "text-link";
  link.href = "#nodes/" + node.id;
  link.textContent = node.id;
  name.append(link);
  if (node.position) {
    const position = document.createElement("small");
    position.textContent = positionLabel(node.position);
    name.append(position);
  }
  row.append(name);
  const readings = series.map(key => number(node.reading?.[key], key === "temperature" ? " °C" : "%"));
  for (const value of readings) row.insertCell().textContent = value;
  const sampledAt = new Date(node.reading.ts);
  const today = sampledAt.toDateString() === new Date().toDateString();
  const sample = row.insertCell();
  sample.textContent = node.reading.ts ? sampledAt.toLocaleString("vi-VN", {
    hour:"2-digit", minute:"2-digit", ...(today ? {} : {day:"2-digit", month:"2-digit"})
  }) : "—";
  return row;
}

function updateOverviewState() {
  const hasNodes = ui.nodes.length > 0;
  const canSetUp = ui.mqtt !== null && !ui.gatewayUnavailable;
  id("overview-loading").hidden = canSetUp || ui.gatewayUnavailable;
  id("overview-setup").hidden = hasNodes || !canSetUp;
  id("overview-content").hidden = !hasNodes;
  id("overview-connection").hidden = !hasNodes || ui.gatewayUnavailable || ui.mqtt !== false;
  id("overview-pair").hidden = ui.view !== "overview" || !hasNodes || !ui.mqtt || ui.gatewayUnavailable;
  if (!canSetUp || hasNodes) return;
  const status = id("setup-mqtt");
  status.dataset.connected = String(ui.mqtt);
  const label = ui.mqtt ? "Broker MQTT đã kết nối" : "Broker MQTT chưa kết nối";
  if (status.textContent !== label) status.textContent = label;
  const action = id("setup-action");
  const target = ui.mqtt ? "#nodes/pair" : "#network";
  if (action.hash !== target) {
    action.href = target;
    action.firstChild.textContent = (ui.mqtt ? "Ghép chậu" : "Mở cấu hình MQTT") + " ";
  }
}

function dashboard() {
  const nodes = ui.nodes;
  updateOverviewState();
  if (nodes.length) renderPositions(id("garden-layout"), nodes, issue);
  renderForecastComparison(id("forecast-comparison"), nodes, number);
  const online = nodes.filter(node => node.online).length;
  for (const [key, total] of [
    ["total", nodes.length], ["online", online], ["offline", nodes.length - online],
    ["watering", nodes.filter(node => node.online && node.state?.pump === true).length]
  ]) id("fleet-" + key).textContent = total;
  const ordered = nodes.map(node => ({node, problem: issue(node)}))
    .sort((a, b) => (b.problem?.priority || 0) - (a.problem?.priority || 0));
  const problems = ordered.filter(({problem}) => problem);
  const rows = problems.slice(0, 4).map(({node, problem}) => {
    const row = document.createElement("li");
    row.dataset.kind = problem.kind;
    const link = document.createElement("a");
    link.href = "#nodes/" + node.id;
    const detail = document.createElement("span");
    const reason = document.createElement("strong");
    reason.textContent = problem.label;
    const location = document.createElement("small");
    location.textContent = node.position ? node.id + " · " + positionLabel(node.position) : node.id;
    detail.append(reason, location);
    link.append(detail);
    row.append(link);
    return row;
  });
  replaceRows(id("attention-list"), rows);
  id("attention-count").textContent = problems.length;
  id("attention-count").hidden = !problems.length;
  id("attention-link").hidden = problems.length <= rows.length;
  id("attention-empty").hidden = Boolean(problems.length);
  const measured = ordered.filter(({node}) => series.some(key => Number.isFinite(node.reading?.[key])));
  replaceRows(id("fleet-readings"), measured.map(({node}) => fleetReadingRow(node)));
  id("overview-readings").hidden = !measured.length;
  const filter = id("node-filter").value;
  const visible = nodes.filter(node => filter === "all" || (filter === "online" && node.online) ||
    (filter === "offline" && !node.online) || (filter === "watering" && node.online && node.state?.pump) || (filter === "attention" && attention(node)));
  const directory = id("device-directory");
  replaceRows(directory, visible.map(directoryRow));
  for (const button of directory.querySelectorAll("button[data-action]")) {
    button.disabled = ui.gatewayUnavailable || (button.dataset.action === "position"
      ? !ui.gardenLimits
      : visible.some(node => node.id === button.dataset.node && node.online && node.state?.pump));
  }
  id("no-directory").hidden = visible.length > 0;
  id("no-directory").textContent = nodes.length ? "Không có node theo bộ lọc này." : "Chưa phát hiện node.";
}

id("overview").addEventListener("click", event => {
  const link = event.target.closest("[data-filter]");
  if (link) { id("node-filter").value = link.dataset.filter; dashboard(); }
});

id("overview-metrics").addEventListener("click", event => {
  const selected = event.target.closest("[data-metric]");
  if (!selected) return;
  ui.overviewMetric = selected.dataset.metric;
  drawActivity();
});

function updateNodes(data) {
  ui.nodes = data.nodes;
  ui.mqtt = data.mqtt;
  ui.gatewayUnavailable = false;
  if (!data.nodes.length) {
    bins = [];
    moistureRows = [];
    id("overview-data").hidden = true;
    id("overview-no-readings").hidden = true;
  }
  ui.gardenLimits = data.gardenLimits;
  id("seconds").max = data.timedPumpMaxSeconds ?? "";
  const options = data.nodes.map(node => [node.id, node.id]);
  id("node-picker").hidden = options.length < 2 || !["telemetry","water","admin","update"].includes(ui.view);
  fillPicker(id("node"), options.length ? options : [["","Chưa có node"]], ui.selected);
  const alertsNode = id("alert-filter").value;
  fillPicker(id("alert-filter"), [["","Tất cả node"], ...options], alertsNode);
  fillPicker(id("history-node"), [["","Toàn vườn"], ...options], ui.view === "history" ? ui.selected : "");
  const mqtt = data.mqtt ? "Đã kết nối" : "Chưa kết nối";
  const core = data.coreiot === null ? "Chưa cấu hình" : data.coreiot ? "Đã kết nối" : "Chưa kết nối";
  id("mqtt").textContent = mqtt;
  id("coreiot").textContent = core;
  const candidates = data.nodes.filter(node => node.online && node.state?.lanIp);
  const key = candidates.map(node => node.id + "/" + node.state.lanIp).join("|");
  if (batchKey !== key || !id("batch-nodes").childNodes.length) {
    batchKey = key;
    const checked = new Set([...id("batch-nodes").querySelectorAll("input:checked")].map(input => input.value));
    id("batch-nodes").replaceChildren(...candidates.map(node => {
      const label = document.createElement("label"), box = document.createElement("input");
      label.className = "check";
      box.type = "checkbox"; box.value = node.id; box.checked = checked.has(node.id);
      label.append(box, " " + node.id + " · " + node.state.lanIp);
      return label;
    }));
    if (!candidates.length) id("batch-nodes").textContent = "Chưa có node công bố IP LAN.";
  }
  refreshAccessForms();
  dashboard();
  controls();
}

function refreshAccessForms() {
  refreshBatchAccess();
  if (ui.view !== "update") return;
  const form = id("update-form");
  const node = ui.nodes.find(item => item.id === ui.selected);
  const fields = form.elements;
  if (!fields.address.value && node?.online) fields.address.value = node.state?.lanIp || "";
  const address = fields.address.value.trim();
  configurePassword(form, gatewayCanAuthenticate(node, address));
}

function gatewayCanAuthenticate(node, address = node?.state?.lanIp) {
  return Boolean(address && node?.online && node.state.lanIp === address);
}

function configurePassword(form, automatic) {
  const password = form.elements.password;
  const manual = form.dataset.manualAuth === "1";
  password.closest("label").hidden = !manual;
  password.disabled = !manual;
  password.required = manual;
  form.querySelector("[data-password-toggle]").hidden = manual || automatic;
}

function batchTargets() {
  return [...id("batch-nodes").querySelectorAll("input:checked")]
    .map(box => ui.nodes.find(node => node.id === box.value))
    .filter(node => node?.online && node.state?.lanIp);
}

function refreshBatchAccess() {
  const targets = batchTargets();
  configurePassword(id("batch-update-form"), targets.length === 0 || targets.every(node => gatewayCanAuthenticate(node)));
}

for (const name of ["update-form", "batch-update-form"]) {
  const form = id(name);
  form.querySelector("[data-password-toggle]").onclick = () => {
    form.dataset.manualAuth = "1";
    refreshAccessForms();
    form.elements.password.focus();
  };
}
id("batch-nodes").onchange = refreshBatchAccess;

const connectionForms = [...document.querySelectorAll("[data-connection]")];

function connectionFeedback(form, message, error = false) {
  const field = form.querySelector(".connection-feedback");
  field.textContent = message;
  field.hidden = !message;
  field.classList.toggle("error", error);
}

async function loadConnections() {
  for (const form of connectionForms) {
    for (const button of form.querySelectorAll("button")) button.disabled = true;
  }
  try {
    const config = await api("/api/connections");
    for (const form of connectionForms) {
      const kind = form.dataset.connection;
      const {secretSet, ...settings} = config[kind];
      for (const [key, value] of Object.entries(settings)) {
        if (key === "tls") {
          coreTls = value;
          continue;
        }
        const input = form.elements.namedItem(key);
        if (!input) continue;
        if (input.type === "checkbox") input.checked = value;
        else input.value = value;
      }
      const secret = form.elements.namedItem(kind === "mqtt" ? "password" : "token");
      secret.placeholder = secretSet ? "Đã lưu · để trống để giữ nguyên" : "";
    }
    connectionsLoaded = true;
  } catch (error) {
    for (const form of connectionForms) connectionFeedback(form, error.message, true);
  } finally {
    for (const form of connectionForms) {
      for (const button of form.querySelectorAll("button")) button.disabled = !connectionsLoaded;
    }
  }
}

for (const form of connectionForms) form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!connectionsLoaded) return;
  const kind = form.dataset.connection;
  const action = event.submitter?.value || "save";
  const payload = Object.fromEntries(new FormData(form));
  payload.port = Number(payload.port);
  if (kind === "coreiot") payload.tls = coreTls;
  const buttons = [...form.querySelectorAll("button")];
  buttons.forEach(button => { button.disabled = true; });
  connectionFeedback(form, action === "test" ? "Đang thử kết nối…" : "Đang kiểm tra trước khi lưu…");
  try {
    const result = await api("/api/connections/" + kind + "/" + action, payload);
    if (action === "save") {
      const field = form.elements.namedItem(kind === "mqtt" ? "password" : "token");
      const secret = kind === "mqtt" ? "password" : "token";
      if (field.value === payload[secret]) field.value = "";
      field.placeholder = result.secretSet ? "Đã lưu · để trống để giữ nguyên" : "";
    }
    connectionFeedback(form, result.message);
  } catch (error) {
    connectionFeedback(form, error.message, true);
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
});

let historyTicket = 0;
const updateAlertList = pager("alert-pages", alerts => {
  replaceRows(id("alert-list"), alerts.map(row => {
    const entry = deviceRow(row.node, row.score == null ? analysisReasons[row.status] || row.status :
      "Biến động bất thường · " + number(row.score, "") + " điểm", time(row.ts));
    const history = document.createElement("a");
    history.className = "text-link";
    history.href = "#analysis/" + row.node + "/" + row.ts;
    history.textContent = "Xem phân tích";
    entry.append(history);
    return entry;
  }));
});
let operationPage = 1;
let operationRange = null;
let customHistoryRange = null;
const dayMs = 24 * 60 * 60 * 1000;
function historyQuery() {
  if (ui.historyEnd) return new URLSearchParams({minutes:id("minutes").value, end:ui.historyEnd});
  if (id("history-window").value === "custom") {
    return customHistoryRange && new URLSearchParams(customHistoryRange);
  }
  return new URLSearchParams({minutes:id("history-window").value});
}

function changeHistoryFilter() {
  operationPage = 1;
  operationRange = null;
  requestHistory();
}

function drawOperations({events, page, hasMore}) {
  const operationRows = events.map(row => ({...row, label:operationLabel(row) || row.kind}));
  const rows = operationRows.map(row => deviceRow(row.node, row.label, time(row.ts)));
  replaceRows(id("operation-list"), rows);
  id("operation-empty").textContent = rows.length ? "" : "Chưa có sự kiện trong khoảng đã chọn.";
  id("export-operations").disabled = !rows.length;
  id("history-pages").hidden = page === 1 && !hasMore;
  id("operations-previous").disabled = page === 1;
  id("operations-next").disabled = !hasMore;
  id("operations-page").textContent = "Trang " + page;
}

id("history-window").onchange = () => {
  id("history-custom").hidden = id("history-window").value !== "custom";
  id("history-filter-message").hidden = true;
  if (ui.historyEnd && id("history-custom").hidden) location.hash = "history/" + ui.selected;
  else if (customHistoryRange || id("history-custom").hidden) changeHistoryFilter();
};
id("history-filter").onsubmit = event => {
  event.preventDefault();
  const start = new Date(id("history-from").value).getTime();
  const end = new Date(id("history-to").value).getTime();
  const valid = Number.isFinite(start) && Number.isFinite(end) && start < end && end <= Date.now() &&
    end - start <= 32 * dayMs;
  const feedback = id("history-filter-message");
  feedback.hidden = valid;
  feedback.textContent = "Chọn khoảng tối đa 32 ngày, với mốc kết thúc không sau hiện tại.";
  if (!valid) return;
  customHistoryRange = {start, end};
  if (ui.historyEnd) location.hash = "history/" + ui.selected;
  else changeHistoryFilter();
};
id("operation-kind").onchange = changeHistoryFilter;
id("operations-previous").onclick = () => { if (operationPage > 1) { operationPage--; requestHistory(); } };
id("operations-next").onclick = () => { operationPage++; requestHistory(); };
id("export-operations").onclick = () => {
  if (!operationRange) return;
  const query = new URLSearchParams(operationRange);
  query.delete("page");
  query.set("format", "csv");
  location.assign("/api/operations?" + query);
};

async function requestHistory() {
  const ticket = ++historyTicket;
  const selected = ui.selected;
  try {
    id("fleet-history").hidden = Boolean(selected);
    let rangeQuery;
    if (ui.view === "history") {
      rangeQuery = historyQuery();
      if (!rangeQuery) return;
      const query = new URLSearchParams(operationPage > 1 && operationRange ?
        {start:operationRange.start, end:operationRange.end} : rangeQuery);
      if (selected) query.set("node", selected);
      if (id("operation-kind").value) query.set("kind", id("operation-kind").value);
      query.set("page", operationPage);
      const data = await api("/api/operations?" + query);
      if (ticket !== historyTicket) return;
      query.delete("minutes");
      query.set("start", data.start);
      query.set("end", data.end);
      operationRange = Object.fromEntries(query);
      rangeQuery = new URLSearchParams({start:data.start, end:data.end});
      drawOperations(data);
    }
    if (ui.view === "overview") {
      if (!ui.nodes.length) return;
      const data = await api("/api/activity");
      if (ticket !== historyTicket) return;
      bins = data.bins;
      moistureRows = data.soil;
      drawActivity();
    } else if (ui.view === "analysis") {
      const filter = ui.analysisNode || (ui.nodes.length === 1 ? ui.nodes[0].id : "");
      const query = new URLSearchParams();
      if (filter) query.set("node", filter);
      if (analysisOutcome) query.set("outcome", analysisOutcome);
      const results = await api("/api/analysis?" + query);
      if (ticket !== historyTicket) return;
      renderAnalysis(results, ui.nodes, ui.analysisNode);
      const detail = id("analysis-detail-body");
      const key = ui.analysisEnd ? ui.analysisNode + "/" + ui.analysisEnd : "";
      if (key && detail.dataset.request !== key) {
        detail.textContent = "Đang tải hai cửa sổ đo…";
        id("analysis-history-link").hidden = true;
        const result = await api("/api/analysis/" + key);
        if (ticket !== historyTicket) return;
        renderAnalysisDetail(result);
        detail.dataset.request = key;
      }
    } else if (ui.view === "alerts") {
      const filter = id("alert-filter").value;
      const issues = ui.nodes.filter(node => !filter || node.id === filter)
        .map(node => ({node, problem: issue(node)})).filter(({problem}) => problem)
        .sort((a, b) => b.problem.priority - a.problem.priority);
      id("no-current-issues").hidden = issues.length > 0;
      replaceRows(id("current-issues"), issues.map(({node, problem}) =>
        deviceRow(node.id, problem.label, node.position ? positionLabel(node.position) : "")));
      const {alerts} = await api("/api/alerts" + (filter ? "?node=" + filter : ""));
      if (ticket !== historyTicket) return;
      id("no-alerts").hidden = alerts.length > 0;
      updateAlertList(alerts, filter);
    } else if (ui.view === "history" && !selected) {
      const {nodes, start, end} = await api("/api/history?" + rangeQuery);
      if (ticket !== historyTicket) return;
      const rows = nodes.map(node => {
        const range = node.lowest_soil == null ? "" :
          " · Ẩm đất " + number(node.lowest_soil, "%") + " – " + number(node.highest_soil, "%");
        const row = deviceRow(node.node, node.samples + " mẫu" + range, time(node.latest));
        const link = document.createElement("a");
        link.className = "text-link";
        link.href = "#history/" + node.node;
        link.textContent = "Xem lịch sử";
        row.append(link);
        return row;
      });
      replaceRows(id("fleet-history-rows"), rows);
      id("history-range-label").textContent = time(start) + " – " + time(end);
      if (!rows.length) id("fleet-history-rows").textContent = "Chưa có số đo trong khoảng đã chọn.";
    } else if (selected && ["telemetry","history"].includes(ui.view)) {
      const query = rangeQuery ?? new URLSearchParams({minutes:id("minutes").value});
      const {samples, start, end, bucket} = await api("/api/nodes/" + selected + "/history?" + query);
      if (ticket !== historyTicket) return;
      ui.samples = samples;
      ui.plotRange = {start, end, bucket};
      draw();
    }
  } catch (error) {
    console.error("Không tải được dữ liệu trang", error);
    if (ticket === historyTicket) {
      id("connection-error").textContent = "Không tải được dữ liệu của trang.";
      id("connection-error").hidden = false;
    }
  }
}

function draw() {
  const chart = id("chart");
  const width = chart.clientWidth, height = chart.clientHeight;
  if (!width || !height) return;
  const samples = ui.samples;
  const shownSeries = series.filter(key => !hiddenSeries.has(key));
  id("download-history").disabled = !samples.length;
  const empty = id("empty-chart");
  empty.hidden = samples.some(row => shownSeries.some(key => Number.isFinite(row[key])));
  empty.textContent = shownSeries.length ? "Chưa có số đo cho các mục đã chọn." : "Bật một mục trong chú giải để xem số đo.";
  const ns = "http://www.w3.org/2000/svg";
  const parts = document.createDocumentFragment();
  const add = (type, attrs, value) => {
    const el = document.createElementNS(ns, type);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (value !== undefined) el.textContent = value;
    parts.append(el);
  };
  const left = 34, right = width - 35, top = 24, bottom = height - 30;
  const {start, end, bucket} = ui.plotRange ?? {start:Date.now() - 30 * 60 * 1000, end:Date.now(), bucket:0};
  id("history-chart-note").textContent = bucket ? "Trung bình mỗi " + Math.round(bucket / 60000) + " phút" : "";
  const intervals = samples.slice(1).map((sample, index) => sample.ts - samples[index].ts)
    .filter(interval => interval > 0).sort((a,b) => a-b);
  const maxGap = Math.max(45000, bucket * 3, (intervals[Math.floor(intervals.length / 2)] || 0) * 3);
  const temps = samples.map(row => row.temperature).filter(Number.isFinite);
  const min = temps.length ? Math.floor(Math.min(...temps)/5)*5 : 0;
  const max = temps.length ? Math.max(min+5,Math.ceil(Math.max(...temps)/5)*5) : 5;
  const x = ts => left + Math.max(0, Math.min(1, (ts-start)/(end-start))) * (right-left);
  const y = pct => bottom - pct / 100 * (bottom-top);
  const text = (x, y, val, anchor) => add("text", {x,y,"text-anchor":anchor}, val);
  text(left-7, 14, "%", "end");
  text(right+6, 14, "°C", "start");
  for (const pct of [0,25,50,75,100]) {
    add("line", {x1:left,x2:right,y1:y(pct),y2:y(pct),stroke:"#e3e9f1"});
    text(left-5, y(pct)+4, pct, "end");
    text(right+5, y(pct)+4, Number((min+pct/100*(max-min)).toFixed(1)), "start");
  }
  const dateLabels = end - start >= dayMs;
  const tickCount = width > 600 ? 4 : 2;
  for (let i = 0; i <= tickCount; i++) {
    const ts = start + (end - start) * i / tickCount;
    const label = dateLabels ? new Date(ts).toLocaleString("vi-VN",
      {day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit"}) : time(ts, true);
    text(x(ts), height-6, label, i === 0 ? "start" : i === tickCount ? "end" : "middle");
  }
  for (const key of shownSeries) {
    let d = "", last = null;
    for (const row of samples) {
      if (!Number.isFinite(row[key])) { last = null; continue; }
      const pct = key === "temperature" ? (row[key]-min)/(max-min)*100 : row[key];
      d += (last && row.ts-last.ts<=maxGap ? "L" : "M") + x(row.ts).toFixed(1) + "," + y(pct).toFixed(1);
      last = row;
    }
    add("path", {d, fill:"none", stroke:"var(--" + key + ")", "stroke-width":2, "stroke-dasharray":key === "forecast" ? "6 4" : ""});
    if (last) add("circle", {cx:x(last.ts),cy:y(key === "temperature" ? (last[key]-min)/(max-min)*100 : last[key]),r:3,fill:"var(--" + key + ")"});
  }
  chart.replaceChildren(parts);
}

const fleetCharts = document.querySelectorAll("[data-fleet-series]");

function drawActivity() {
  if (ui.view !== "overview" || !ui.nodes.length) return;
  const hasEnvironment = bins.some(bin => ["soil", "temperature", "humidity"].some(key => Number.isFinite(bin[key])));
  const hasPumping = bins.some(bin => bin.pump_starts > 0);
  id("overview-data").hidden = !hasEnvironment && !hasPumping;
  id("overview-data").classList.toggle("overview-pump-only", !hasEnvironment);
  id("overview-metrics").closest("article").hidden = !hasEnvironment;
  id("overview-no-readings").hidden = hasEnvironment || !id("overview-readings").hidden;
  if (!hasEnvironment && !hasPumping) return;

  const managed = new Set(ui.nodes.map(node => node.id));
  const soilNodes = new Set(moistureRows.filter(row => managed.has(row.node) && Number.isFinite(row.soil)).map(row => row.node));
  id("overview-heatmap-tab").hidden = soilNodes.size < 2;
  if (ui.overviewMetric === "heatmap" && soilNodes.size < 2) ui.overviewMetric = "soil";
  for (const button of id("overview-metrics").querySelectorAll("[data-metric]")) {
    button.setAttribute("aria-pressed", String(button.dataset.metric === ui.overviewMetric));
  }
  for (const panel of id("overview-data").querySelectorAll("[data-fleet-view]")) {
    panel.hidden = panel.dataset.fleetView !== ui.overviewMetric;
  }
  fleetCharts.forEach(chart => drawFleetChart(chart, bins, number, time));
  if (ui.overviewMetric === "heatmap") {
    renderSoilHeatmap(id("moisture-heatmap"), bins, moistureRows, ui.nodes, number, time);
  }
}

async function send(payload, messageId) {
  if (ui.busy || !ui.selected) return;
  ui.busy = true;
  controls();
  const status = id(messageId);
  status.hidden = false;
  status.textContent = "Đang chờ trạng thái từ node…";
  try {
    await api("/api/nodes/" + ui.selected + "/command", payload);
    status.hidden = true;
    showResult(payload.pump ? "Bơm đã bật" : "Bơm đã tắt");
  } catch (error) {
    status.hidden = true;
    showResult("Thao tác chưa thành công", error.message, "error");
  } finally {
    ui.busy = false;
    await refresh();
  }
}

id("node").onchange = () => {
  location.hash = "nodes/" + id("node").value + "/" + ui.view;
};
id("node-filter").onchange = dashboard;
id("alert-filter").onchange = requestHistory;
id("analysis-scopes").onchange = event => {
  location.hash = event.target.value ? "analysis/" + event.target.value : "analysis";
};
id("analysis-filters").onchange = event => {
  analysisOutcome = event.target.value;
  requestHistory();
};
id("history-node").onchange = () => { location.hash = "history/" + id("history-node").value; };
id("minutes").onchange = requestHistory;
id("history-legend").onclick = event => {
  const button = event.target.closest("button[data-series]");
  if (!button) return;
  const key = button.dataset.series;
  if (hiddenSeries.has(key)) hiddenSeries.delete(key);
  else hiddenSeries.add(key);
  button.setAttribute("aria-pressed", String(!hiddenSeries.has(key)));
  draw();
};
id("download-history").onclick = () => {
  if (!ui.samples.length || !ui.plotRange) return;
  const {start, end} = ui.plotRange;
  location.assign("/api/nodes/" + ui.selected + "/history?" + new URLSearchParams({start,end,format:"csv"}));
};
id("pump-form").onsubmit = event => event.preventDefault();
id("pump-options").onchange = controls;
id("seconds").oninput = controls;
id("pump").onclick = async () => {
  const button = id("pump");
  if (button.disabled) return;
  if (button.dataset.running === "true") {
    await send({pump:false}, "pump-message");
  } else if (id("pump-timed").checked) {
    if (id("seconds").reportValidity()) await send({pump:true,seconds:id("seconds").valueAsNumber}, "pump-message");
  } else if (!id("pump-untimed").disabled) {
    await send({pump:true,seconds:0}, "pump-message");
  }
};
window.addEventListener("hashchange", route);
new ResizeObserver(draw).observe(id("chart"));
const fleetObserver = new ResizeObserver(drawActivity);
fleetCharts.forEach(chart => fleetObserver.observe(chart.parentElement));

const rgbNames = {
  healthy:"Đủ ẩm", needsWater:"Cần tưới", pumping:"Đang tưới", fault:"Lỗi",
  otaPreparing:"OTA chuẩn bị", otaReceiving:"OTA đang nhận", otaVerifying:"OTA xác minh",
  otaSuccess:"OTA thành công", otaFailure:"OTA thất bại"
};
const adminForms = Object.fromEntries([...document.querySelectorAll("[data-admin]")].map(form => [form.dataset.admin, form]));

function adminVisibility() {
  const thresholds = id("admin-thresholds");
  thresholds.hidden = thresholds.disabled = adminForms.irrigation.elements.mode.value === "manual";
  const rgb = adminForms.lights.elements.rgbLed.checked;
  id("admin-rgb").hidden = !rgb;
  for (const field of id("admin-rgb").querySelectorAll("input")) field.disabled = !rgb;
}

function fillAdmin(config) {
  const colors = id("admin-colors");
  colors.replaceChildren();
  for (const [key, label] of Object.entries(rgbNames)) {
    const entry = document.createElement("label"), input = document.createElement("input");
    input.type = "color"; input.name = key; input.value = config.colors[key];
    entry.append(label,input); colors.append(entry);
  }
  for (const form of Object.values(adminForms)) {
    fillFields(form, config);
    form.hidden = false;
  }
  adminVisibility();
}

function fillFields(form, values) {
  for (const field of form.elements) {
    const value = values[field.name];
    if (value === undefined) continue;
    if (field.type === "checkbox") field.checked = value;
    else field.value = value;
  }
}

function formValues(form) {
  const values = {};
  for (const field of form.elements) {
    if (!field.name || field.matches(":disabled")) continue;
    values[field.name] = field.type === "checkbox" ? field.checked :
      field.type === "number" ? field.valueAsNumber : field.value;
  }
  return values;
}

function manage(node, address, operation, values, password) {
  return api("/api/nodes/" + node + "/manage", {address, operation, values, password});
}

function bindAdmin(form, callback) {
  form.onsubmit = async event => {
    event.preventDefault();
    const button = event.submitter;
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try { await callback(); }
    catch (error) { showResult("Thao tác chưa thành công", error.message, "error"); }
    finally { if (button) button.disabled = false; }
  };
}

for (const [key, form] of Object.entries(adminForms)) {
  form.onchange = adminVisibility;
  form.addEventListener("input", () => {
    if (cachedSettings?.node === ui.selected) cachedSettings.dirty = true;
  });
  bindAdmin(form, async () => {
    const values = formValues(form);
    if (key === "lights" && values.rgbLed) {
      values.colors = {};
      for (const color of Object.keys(rgbNames)) {
        values.colors[color] = values[color];
        delete values[color];
      }
    }
    const settings = cachedSettings;
    if (!settings || settings.node !== ui.selected) return;
    const result = await api("/api/nodes/" + settings.node + "/settings", {base:settings.revision, settings:values});
    if (result.ok === false) throw new Error(result.message || "Board từ chối cấu hình.");
    settings.dirty = false;
    showResult("Đã lưu yêu cầu", "Trạng thái áp dụng hiển thị tại mục vừa chỉnh.");
    await refresh();
  });
}

const networkDialog = id("node-network-dialog");
const networkAuth = id("node-network-auth");
const networkForms = [...document.querySelectorAll("[data-node-network-form]")];
let networkEdit;

function setNetworkBusy(busy) {
  networkDialog.setAttribute("aria-busy", String(busy));
  id("close-node-network").disabled = busy;
}

networkDialog.addEventListener("cancel", event => {
  if (networkDialog.getAttribute("aria-busy") === "true") event.preventDefault();
});
networkDialog.addEventListener("close", () => {
  networkEdit = undefined;
  networkAuth.reset();
  networkForms.forEach(form => form.reset());
});
id("close-node-network").onclick = () => networkDialog.close();

async function loadNodeNetwork(password) {
  const {node, address, form} = networkEdit;
  setNetworkBusy(true);
  networkAuth.hidden = true;
  notice("node-network-feedback", "Đang tải cấu hình mạng…");
  try {
    const {settings} = await manage(node, address, "read", undefined, password);
    networkEdit.password = password;
    fillFields(form, settings.network);
    form.hidden = false;
    notice("node-network-feedback", "");
  } catch (error) {
    notice("node-network-feedback", error.message, true);
    networkAuth.hidden = false;
  } finally {
    setNetworkBusy(false);
  }
}

for (const button of document.querySelectorAll("[data-node-network]")) {
  button.onclick = () => {
    const node = ui.nodes.find(item => item.id === ui.selected);
    if (!node?.online || !node.state?.lanIp || networkDialog.open) return;
    const kind = button.dataset.nodeNetwork;
    const form = networkForms.find(item => item.dataset.nodeNetworkForm === kind);
    networkEdit = {node:node.id, address:node.state.lanIp, form};
    networkForms.forEach(item => { item.hidden = true; });
    id("node-network-title").textContent = kind === "wifi" ? "Wi-Fi của " + node.id : "MQTT của " + node.id;
    networkDialog.showModal();
    loadNodeNetwork();
  };
}
bindAdmin(networkAuth, async () => {
  const {password} = formValues(networkAuth);
  networkAuth.reset();
  await loadNodeNetwork(password);
});
for (const form of networkForms) {
  bindAdmin(form, async () => {
    const {node, address, password} = networkEdit;
    const kind = form.dataset.nodeNetworkForm;
    setNetworkBusy(true);
    try {
      await manage(node, address, kind, formValues(form), password);
      networkDialog.close();
      showResult(kind === "wifi" ? "Board đang kết nối Wi-Fi mới" : "Đã lưu MQTT của chậu");
    } catch (error) {
      notice("node-network-feedback", error.message, true);
    } finally {
      setNetworkBusy(false);
    }
  });
}

id("admin-reboot").onclick = async () => {
  const node = ui.nodes.find(item => item.id === ui.selected);
  const address = node?.state?.lanIp;
  if (!node?.online || !address || !await confirmAction("Khởi động lại chậu này?")) return;
  try {
    await manage(node.id, address, "reboot", {});
    showResult("Đã gửi yêu cầu khởi động lại");
    controls();
  } catch (error) { showResult("Thao tác chưa thành công", error.message, "error"); }
};

id("admin-reset").onclick = async () => {
  const node = ui.selected;
  if (!node || !await confirmAction(
    "Khôi phục cài đặt gốc?",
    "Board sẽ dừng bơm, xóa cấu hình và ngắt ghép nối. Thiết lập lại tại chậu sau khi board khởi động.",
    "Khôi phục"
  )) return;
  if (node !== ui.selected) return;
  try {
    await api("/api/nodes/" + node + "/reset", {confirm: true});
    adminForms.lights.hidden = adminForms.irrigation.hidden = true;
    cachedSettings = null;
    showResult("Board đã nhận yêu cầu", "Kết nối Wi-Fi cài đặt của board để thiết lập và ghép lại.");
  } catch (error) { showResult("Chưa thể khôi phục", error.message, "error"); }
};

async function detachNode(node) {
  if (!node || !await confirmAction(
    "Gỡ " + node + " khỏi Gateway?",
    "Gateway bỏ vị trí và giữ lịch sử. Board giữ cấu hình tại chỗ. Sau khi board nhận lệnh qua MQTT, nhấn BOOT để lấy mã mới.",
    "Gỡ thiết bị"
  )) return;
  try {
    await api("/api/nodes/" + node + "/detach", {confirm:true});
    if (ui.selected === node && ui.view !== "nodes") location.hash = "#nodes";
    await refresh();
    showResult("Đã gỡ " + node + " khỏi Gateway");
  } catch (error) {
    showResult("Chưa gỡ được thiết bị", error.message, "error");
  }
}

id("device-directory").addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  if (button.dataset.action === "position") openPositionEditor(button.dataset.node);
  if (button.dataset.action === "detach") detachNode(button.dataset.node);
});

const {refreshPackage} = bindFirmwareUpdate({
  refreshAccessForms, batchTargets, deviceRow, gatewayCanAuthenticate,
  getNode: node => ui.nodes.find(item => item.id === node)
});

let cachedSettings = null;
const positionForm = id("node-position");
const positionDialog = id("position-dialog");
const pairForm = id("pair-node");
function updatePositionForm(form, node = "") {
  updatePositionFields(form, ui.nodes, ui.gardenLimits, node);
}
function openPositionEditor(node) {
  const current = ui.nodes.find(item => item.id === node);
  if (!current || !ui.gardenLimits || positionDialog.open) return;
  fillPositionFields(positionForm, current.position);
  positionForm.dataset.node = node;
  updatePositionForm(positionForm, node);
  id("position-title").textContent = "Sửa vị trí " + node;
  positionDialog.showModal();
}
id("cancel-position").onclick = () => positionDialog.close();
positionDialog.addEventListener("cancel", event => {
  if (positionForm.getAttribute("aria-busy") === "true") event.preventDefault();
});
pairForm.addEventListener("input", () => updatePositionForm(pairForm, pairForm.elements.node.value));
pairForm.elements.node.addEventListener("change", () => {
  const node = ui.nodes.find(item => item.id === pairForm.elements.node.value);
  fillPositionFields(pairForm, node?.position);
  updatePositionForm(pairForm, pairForm.elements.node.value);
});
positionForm.addEventListener("input", () => updatePositionForm(positionForm, positionForm.dataset.node));
for (const form of [pairForm, positionForm]) {
  form.querySelector(".zone-options").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    form.elements.zone.value = button.textContent;
    updatePositionForm(form, form === pairForm ? pairForm.elements.node.value : positionForm.dataset.node);
  });
}
bindAdmin(positionForm, async () => {
  const node = positionForm.dataset.node;
  const position = readPosition(positionForm);
  positionForm.setAttribute("aria-busy", "true");
  id("cancel-position").disabled = true;
  try {
    await api("/api/nodes/" + node + "/position", position);
  } finally {
    positionForm.removeAttribute("aria-busy");
    id("cancel-position").disabled = false;
  }
  positionDialog.close();
  await refresh();
  showResult("Đã lưu vị trí chậu", positionLabel(position));
});

async function refreshOperations() {
  if (positionDialog.open && positionForm.getAttribute("aria-busy") !== "true") {
    updatePositionForm(positionForm, positionForm.dataset.node);
  }
  if (!pairForm.hidden) {
    const {nodes} = await api("/api/pairing");
    if (pairForm.hidden) return;
    const picker = id("pair-node").elements.node;
    fillPicker(picker, [["", nodes.length ? "Chọn board" : "Chưa có yêu cầu ghép"], ...nodes.map(node => [node,node])],
      nodes.includes(picker.value) ? picker.value : nodes.length === 1 ? nodes[0] : "");
    updatePositionForm(pairForm, picker.value);
    notice("pair-feedback", "");
  }
  if (["water", "admin"].includes(ui.view) && ui.selected) {
    const node = ui.selected;
    const result = await api("/api/nodes/" + node + "/settings");
    if (node !== ui.selected || !["water", "admin"].includes(ui.view)) return;
    if (result.revision && (cachedSettings?.node !== node ||
        (!cachedSettings.dirty && cachedSettings.revision !== result.revision))) {
      cachedSettings = {node, revision:result.revision};
      fillAdmin(result.settings);
    }
    const empty = id("node-config-empty");
    const message = "Đang chờ cấu hình từ board.";
    empty.hidden = Boolean(result.revision);
    empty.textContent = message;
    id("watering-config-empty").hidden = Boolean(result.revision);
    id("watering-config-empty").textContent = message;
    const status = {pending:"Đang chờ board áp dụng.", applied:"Board đã lưu cấu hình.",
      conflict:"Cấu hình tại board đã đổi. Mở lại mục Cấu hình để tải số liệu mới.", rejected:"Board từ chối cấu hình."};
    const feedback = status[result.pending?.status] || "";
    for (const id of ["settings-sync", "watering-sync"]) notice(id, feedback, ["conflict","rejected"].includes(result.pending?.status));
  }

}

bindAdmin(pairForm, async () => {
  const position = readPosition(pairForm);
  await api("/api/pairing/" + pairForm.elements.node.value, {code:pairForm.elements.code.value, position});
  pairForm.reset();
  location.hash = "#nodes";
  showResult("Đã ghép chậu", positionLabel(position));
  await refresh();
});
let resuming = false;
async function resumeWatering(nodeId) {
  const node = ui.nodes.find(item => item.id === nodeId);
  if (resuming || !node?.online || !node.state?.aiPaused) return;
  resuming = true;
  try {
    if (!await confirmAction("Tiếp tục tưới cho " + nodeId + "?",
        "Board sẽ đánh giá điều kiện tưới ngay và có thể bật bơm.", "Tiếp tục tưới")) return;
    await api("/api/nodes/" + nodeId + "/resume", {});
    showResult("Board đã xác nhận tiếp tục tưới");
    await refresh();
  } catch (error) {
    showResult("Chưa tiếp tục được", error.message, "error");
  } finally {
    resuming = false;
  }
}
id("resume-ai").onclick = () => resumeWatering(ui.selected);
id("latest-analysis").addEventListener("click", event => {
  const button = event.target.closest("[data-resume-node]");
  if (button) resumeWatering(button.dataset.resumeNode);
});

async function refresh() {
  const status = id("connection-error");
  try {
    updateNodes(await api("/api/nodes"));
  } catch (error) {
    console.error("Không tải được danh sách thiết bị", error);
    ui.gatewayUnavailable = true;
    ui.nodes.forEach(node => { node.online = false; });
    dashboard();
    controls();
    status.textContent = "Mất kết nối với Gateway.";
    status.hidden = false;
    return;
  }
  status.hidden = true;
  await requestHistory();
  try {
    await refreshOperations();
  } catch (error) {
    console.error("Không tải được dữ liệu thao tác", error);
    status.textContent = "Không tải được dữ liệu của trang.";
    status.hidden = false;
  }
}
async function poll() {
  await refresh();
  setTimeout(poll, 2000);
}
route();
poll();
