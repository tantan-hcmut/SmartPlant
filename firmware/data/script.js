"use strict";

const id = name => document.getElementById(name);
const nav = [...document.querySelectorAll("[data-page]")];
const controls = ["water-form", "lights-form"].map(id);
const shell = document.querySelector(".shell");
const sidebar = id("sidebar");
const menuOpen = id("menu-open");
const menuDismiss = id("menu-dismiss");
const smallScreen = window.matchMedia("(max-width: 700px)");
const pumpToggle = id("pump-toggle");
const pumpFree = id("pump-free");
const pumpTimed = id("pump-timed");
const pumpDuration = id("pump-duration");
const waterMode = id("water-mode");
const wifiForm = id("wifi-form");
const mqttForm = id("mqtt-form");
const requestTimeoutMs = 4500;
const idlePollMs = 2000;
const activePollMs = 900;
const secondsPerMinute = 60;
const millisecondsPerSecond = 1000;
const percentScale = 100;
const sessionStart = Date.now();
const chartSeries = ["temperature", "humidity", "soil"];
const chartSamples = [];
const chart = id("readings-chart");
let chartGeometry;
let selectedTime;
const maxChartSamples = 4096;
const modeLabels = { manual: "Thủ công", auto: "Tự động", ai: "Tự động có dự báo" };

const colorLabels = {
  healthy: "Đủ ẩm", needsWater: "Cần tưới", pumping: "Đang tưới", fault: "Lỗi",
  otaPreparing: "Chuẩn bị", otaReceiving: "Đang nhận", otaVerifying: "Xác minh",
  otaSuccess: "Thành công", otaFailure: "Thất bại"
};
const errors = {
  invalid_json: "Dữ liệu không hợp lệ.",
  local_network_required: "Mở IP của board từ cùng mạng Wi-Fi hoặc Wi-Fi cài đặt.",
  invalid_field: "Kiểm tra giá trị đã nhập.",
  request_header: "Tải lại trang rồi thử lại.",
  pump_unavailable: "Bơm đang bị khóa.",
  invalid_pump: "Thời lượng tưới không hợp lệ.",
  invalid_network: "Kiểm tra tên Wi-Fi hoặc địa chỉ broker.",
  wifi_password_required: "Nhập mật khẩu Wi-Fi mới.",
  wifi_password_short: "Mật khẩu Wi-Fi quá ngắn.",
  invalid_ap_password: "Mật khẩu AP cần dùng ký tự ASCII và đúng độ dài.",
  busy: "Board đang xử lý yêu cầu trước.",
  setup_required: "Kết nối vào Wi-Fi cài đặt của board để cập nhật.",
  update_failed: "Tệp không hợp lệ hoặc ghi firmware thất bại.",
  save_failed: "Board chưa lưu được cấu hình.",
  wifi_failed: "Chưa vào được Wi-Fi. Kiểm tra tên mạng và mật khẩu.",
  reset_failed: "Board chưa thể khôi phục cài đặt gốc.",
  ap_failed: "Board chưa mở được Wi-Fi cài đặt."
};

let readingsState;
let options;
let lastSampleId;
let lastSampleTime = 0;
let activePage;
let breakTrace = false;
let online = false;
let sending = false;
let updating = false;
let otaRestart;
let wifiTrial;
let reloadNetwork = false;
let pendingPoll;
let pollTimer;
let toastTimer;
let pumpRequested;

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function showNotice(element, text, isError = false) {
  element.hidden = !text;
  element.classList.toggle("error", isError);
  setText(element, text);
}

function toast(text, isError = false) {
  const element = id("toast");
  element.classList.toggle("error", isError);
  setText(element, text);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setText(element, ""), 3500);
}

function explain(data) {
  if (data?.field === "wetThreshold") return "Ngưỡng ẩm phải lớn hơn ngưỡng khô.";

  return errors[data?.error] || "Board chưa phản hồi.";
}

async function api(path, body) {
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), requestTimeoutMs);
  const init = { cache: "no-store", signal: request.signal };
  if (body !== undefined) {
    init.method = "POST";
    init.headers = { "Content-Type": "application/json", "X-SmartPlant": "1" };
    init.body = JSON.stringify(body);
  }
  try {
    const response = await fetch("/api/" + path, init);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(explain(data));
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function setDrawer(open, restoreFocus = false) {
  const mobile = smallScreen.matches;
  open = open && mobile;
  shell.dataset.menuOpen = String(open);
  menuOpen.setAttribute("aria-expanded", String(open));
  sidebar.inert = mobile && !open;
  shell.querySelector("main").inert = open;
  shell.querySelector(".mobile-header").inert = open;
  if (open) (nav.find(link => link.hasAttribute("aria-current")) || menuDismiss).focus();
  else if (restoreFocus) menuOpen.focus();
}

menuOpen.addEventListener("click", () => setDrawer(true));
menuDismiss.addEventListener("click", () => setDrawer(false, true));
id("menu-backdrop").addEventListener("click", () => setDrawer(false, true));
smallScreen.addEventListener("change", () => {
  const focused = document.activeElement;
  setDrawer(false);
  if (smallScreen.matches && sidebar.contains(focused)) menuOpen.focus();
  else if (!smallScreen.matches && (focused === menuOpen || focused === menuDismiss)) {
    (nav.find(link => link.hasAttribute("aria-current")) || nav[0]).focus();
  }
});
document.addEventListener("keydown", event => {
  if (shell.dataset.menuOpen !== "true") return;
  if (event.key === "Escape") {
    event.preventDefault();
    setDrawer(false, true);
  } else if (event.key === "Tab") {
    const stops = [...sidebar.querySelectorAll("a[href], button:not(:disabled)")].filter(node => node.getClientRects().length);
    const boundary = event.shiftKey ? stops[0] : stops.at(-1);
    if (document.activeElement === boundary) {
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0]).focus();
    }
  }
});
for (const link of nav) link.addEventListener("click", () => {
  if (shell.dataset.menuOpen === "true") {
    setDrawer(false);
    id("page-title").focus({ preventScroll: true });
  }
});
setDrawer(false);

function selectPage(focus) {
  if (focus && shell.dataset.menuOpen === "true") setDrawer(false);
  const requested = location.hash.slice(1);
  const active = nav.find(link => link.dataset.page === requested) || nav[0];
  activePage = active.dataset.page;
  for (const link of nav) {
    const selected = link === active;
    link.toggleAttribute("aria-current", selected);
    if (selected) link.setAttribute("aria-current", "page");
    id(link.dataset.page).hidden = !selected;
  }
  setText(id("page-title"), active.querySelector("span").textContent);
  id("overview-mode").hidden = activePage !== "overview";
  id("overview-water").hidden = activePage !== "overview";
  updatePumpControls();
  if (activePage === "overview") drawChart();
  if (focus) {
    window.scrollTo(0, 0);
    id("page-title").focus({ preventScroll: true });
  }
}

function value(element, reading, unit, decimals = 0) {
  const text = Number.isFinite(reading) ? reading.toFixed(decimals) : "—";
  const current = element.firstChild;
  if (current?.nodeValue === text) return;
  element.replaceChildren(document.createTextNode(text));
  if (!Number.isFinite(reading)) return;
  const suffix = document.createElement("span");
  suffix.className = "unit";
  suffix.textContent = unit;
  element.append(suffix);
}

function fields(form) {
  const result = {};
  for (const input of form.elements) {
    if (!input.name || input.matches(":disabled")) continue;
    if (input.type === "checkbox") result[input.name] = input.checked;
    else if (input.type === "number" || input.type === "range") result[input.name] = Number(input.value);
    else result[input.name] = input.value;
  }
  return result;
}

function fill(form, values) {
  for (const input of form.elements) {
    if (!input.name || values[input.name] === undefined) continue;
    if (input.type === "checkbox") input.checked = values[input.name];
    else input.value = values[input.name];
  }
}

function applyOptions(spec) {
  options = spec;
  const [minDuration, maxDuration] = spec.limits.manualSeconds;
  Object.assign(pumpDuration, { min: minDuration, max: maxDuration, value: spec.config.manualSeconds });
  const forms = [...controls, wifiForm, mqttForm];
  for (const [name, [min, max]] of Object.entries(spec.limits)) {
    for (const form of forms) {
      const field = form.elements[name];
      if (field) Object.assign(field, { min, max });
    }
  }
  for (const [name, maxLength] of Object.entries(spec.networkLengths)) {
    const field = wifiForm.elements[name] || mqttForm.elements[name];
    if (field) field.maxLength = maxLength;
  }
  for (const form of controls) fill(form, spec.config);
  showRgbSettings();
  fillNetworkForms(spec.network);
  id("palette").replaceChildren();
  id("ota-palette").replaceChildren();
  for (const [key, labelText] of Object.entries(colorLabels)) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "color";
    input.dataset.color = key;
    input.value = spec.config.colors[key];
    label.append(labelText, input);
    id(key.startsWith("ota") ? "ota-palette" : "palette").append(label);
  }
  setText(id("brightness-value"), spec.config.rgbBrightness + "%");
}

function recordSample(readings, receivedAt) {
  const sampleTime = receivedAt - (readings.ageSeconds || 0) * millisecondsPerSecond;
  if (readings.sampleId === null) return;
  if (readings.sampleId !== undefined) {
    if (readings.sampleId === lastSampleId) return;
    if (lastSampleId !== undefined && readings.sampleId < lastSampleId) breakTrace = true;
    lastSampleId = readings.sampleId;
  } else if (sampleTime - lastSampleTime < options.config.sampleSeconds * millisecondsPerSecond * 0.8) {
    return;
  }
  // A first snapshot may have been acquired before this page was opened.
  const time = Math.max(sessionStart, lastSampleTime + 1, sampleTime);
  const expectedGap = Math.max(idlePollMs, options.config.sampleSeconds * millisecondsPerSecond);
  const gap = breakTrace || time - lastSampleTime > expectedGap * 2.5;
  chartSamples.push({ time, gap, temperature: readings.temperature, humidity: readings.humidity, soil: readings.soil });
  lastSampleTime = time;
  breakTrace = false;
  // Keep the session's first and latest readings even on long-running dashboards.
  if (chartSamples.length > maxChartSamples) {
    const middle = Math.floor(maxChartSamples / 2);
    const older = chartSamples.splice(0, middle);
    const kept = older.filter((sample, index) => {
      if (index % 2) return false;
      if (index && older[index - 1].gap) sample.gap = true;
      return true;
    });
    chartSamples[0].gap ||= older[middle - 1].gap;
    chartSamples.unshift(...kept);
  }
}

function svgNode(type, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", type);
  for (const [name, attribute] of Object.entries(attributes)) node.setAttribute(name, attribute);
  if (text !== undefined) node.textContent = text;
  return node;
}

function nearestSample(time) {
  let best = 0;
  for (let i = 1; i < chartSamples.length; i++) {
    if (Math.abs(chartSamples[i].time - time) < Math.abs(chartSamples[best].time - time)) best = i;
  }
  return best;
}

chart.addEventListener("click", event => {
  if (!chartGeometry) return;
  const { left, right, start, end, forecastTime } = chartGeometry;
  const position = Math.max(0, Math.min(1, (event.clientX - chart.getBoundingClientRect().left - left) / (right - left)));
  const time = start + position * (end - start);
  const nearest = chartSamples[nearestSample(time)].time;
  selectedTime = forecastTime && Math.abs(forecastTime - time) < Math.abs(nearest - time) ? Infinity : nearest;
  drawChart();
});
chart.addEventListener("keydown", event => {
  if (!chartGeometry || !["Home", "End", "ArrowLeft", "ArrowRight", "Escape"].includes(event.key)) return;
  event.preventDefault();
  const last = chartSamples.length - 1;
  const max = chartGeometry.forecastTime ? last + 1 : last;
  let index = selectedTime === Infinity ? max : selectedTime === undefined ? last : nearestSample(selectedTime);
  if (event.key === "Home") index = 0;
  if (event.key === "End") index = max;
  if (event.key === "ArrowLeft") index = Math.max(0, index - 1);
  if (event.key === "ArrowRight") index = Math.min(max, index + 1);
  selectedTime = event.key === "Escape" ? undefined : index > last ? Infinity : chartSamples[index].time;
  drawChart();
});

function drawChart() {
  if (activePage !== "overview") return;
  const { width, height } = chart.getBoundingClientRect();
  if (!width || !height) return;
  const latest = chartSamples.at(-1);
  if (!latest) return;
  const parts = document.createDocumentFragment();
  const frame = { left: 34, right: width - 44, top: 26, bottom: height - 30 };
  const { model, readings } = readingsState;
  const now = Date.now();
  const horizon = model.horizonMinutes * secondsPerMinute * millisecondsPerSecond;
  const target = sampleReceivedAt + horizon - model.ageSeconds * millisecondsPerSecond;
  const hasForecast = Number.isFinite(readings.forecast) && Number.isFinite(latest.soil) && target > now;
  const start = Math.min(sessionStart, chartSamples[0].time);
  const end = Math.max(latest.time, hasForecast ? target : start, start + millisecondsPerSecond);
  chartGeometry = { left:frame.left, right:frame.right, start, end, forecastTime:hasForecast ? target : null };
  const x = t => frame.left + (t - start) / (end - start) * (frame.right - frame.left);
  const y = pct => frame.bottom - pct / percentScale * (frame.bottom - frame.top);
  const degreeValues = chartSamples.map(sample => sample.temperature).filter(Number.isFinite);
  const minDegree = degreeValues.length ? Math.floor(Math.min(...degreeValues) / 5) * 5 : 0;
  const maxDegree = degreeValues.length ? Math.max(minDegree + 5, Math.ceil(Math.max(...degreeValues) / 5) * 5) : 5;
  function axisText(px, py, text, anchor) {
    parts.append(svgNode("text", { x:px, y:py, "text-anchor":anchor, fill:"#56667a", "font-size":12 }, text));
  }
  function line(x1, y1, x2, y2, stroke, dash = "") {
    parts.append(svgNode("line", { x1, y1, x2, y2, stroke, "stroke-dasharray":dash }));
  }
  axisText(frame.left - 5, 13, "%", "end");
  axisText(frame.right + 10, 13, "°C", "start");
  for (const pct of [0, 25, 50, 75, 100]) {
    line(frame.left, y(pct), frame.right, y(pct), "#e4e8ed");
    axisText(frame.left - 7, y(pct) + 4, pct, "end");
    if (degreeValues.length) {
      const degrees = minDegree + pct / percentScale * (maxDegree - minDegree);
      axisText(frame.right + 10, y(pct) + 4, Number(degrees.toFixed(1)), "start");
    }
  }
  const clock = time => new Date(time).toLocaleTimeString("vi-VN", {
    hour: "2-digit", minute: "2-digit", ...(end - start < secondsPerMinute * millisecondsPerSecond ? {second:"2-digit"} : {})
  });
  axisText(frame.left, height - 6, clock(start), "start");
  if (end - start >= 2 * millisecondsPerSecond) axisText(frame.right, height - 6, clock(end), "end");
  const presentX = x(latest.time);
  if (hasForecast && presentX > frame.left + 52 && presentX < frame.right - 52) {
    line(presentX, frame.top, presentX, frame.bottom, "#a9b1bc", "3 4");
    axisText(presentX, height - 6, "Hiện tại", "middle");
  }
  const colors = { temperature:"var(--temp)", humidity:"var(--rh)", soil:"var(--soil)", forecast:"var(--ai)" };
  function point(px, py, color) {
    parts.append(svgNode("circle", { cx:px, cy:py, r:3.4, fill:color }));
  }
  for (const name of chartSeries) {
    let path = "", segment = false, last;
    for (const sample of chartSamples) {
      const number = sample[name];
      if (!Number.isFinite(number)) { segment = false; continue; }
      const pct = name === "temperature" ? percentScale * (number - minDegree) / (maxDegree - minDegree) : number;
      last = [x(sample.time), y(pct)];
      path += (segment && !sample.gap ? "L" : "M") + last.map(n => n.toFixed(1)).join(" ");
      segment = true;
    }
    parts.append(svgNode("path", { d:path, fill:"none", stroke:colors[name], "stroke-width":2, "stroke-linejoin":"round" }));
    if (last) point(...last, colors[name]);
  }
  if (hasForecast) {
    line(x(latest.time), y(latest.soil), x(target), y(readings.forecast), colors.forecast, "6 4");
    point(x(target), y(readings.forecast), colors.forecast);
  }
  const detail = id("chart-detail");
  if (selectedTime === Infinity && !hasForecast) selectedTime = undefined;
  detail.hidden = selectedTime === undefined;
  if (!detail.hidden) {
    const forecast = selectedTime === Infinity;
    const sample = forecast ? null : chartSamples[nearestSample(selectedTime)];
    const time = forecast ? target : sample.time;
    const timestamp = new Date(time).toLocaleTimeString("vi-VN", {hour:"2-digit",minute:"2-digit",second:"2-digit"});
    const format = (v, unit) => Number.isFinite(v) ? v.toFixed(1) + unit : "—";
    const text = forecast ? "Dự báo độ ẩm đất " + format(readings.forecast, "%") :
      [format(sample.temperature, "°C"), "Ẩm khí " + format(sample.humidity, "%"), "Ẩm đất " + format(sample.soil, "%")].join(" · ");
    line(x(time), frame.top, x(time), frame.bottom, "#8c99a9", "2 3");
    setText(detail, timestamp + "  ·  " + text);
  }
  chart.setAttribute("viewBox", "0 0 " + width + " " + height);
  chart.replaceChildren(parts);
  const haveMeasurements = chartSamples.some(row => chartSeries.some(key => Number.isFinite(row[key])));
  id("history-note").hidden = haveMeasurements;
  if (!haveMeasurements) setText(id("history-note"), "Đang chờ số đo.");
}

function reportConnection(network) {
  const lanIp = network.wifi ? network.lanIp || network.ip : "";
  const address = id("network-ip");
  if (lanIp) address.href = "http://" + lanIp + "/";
  else address.removeAttribute("href");
  setText(address, lanIp || "Chưa kết nối Wi-Fi");
  setText(id("wifi-saved"), network.wifi ? network.ssid : "Chưa kết nối");
  setText(id("mqtt-status"), network.mqtt ? "Đã kết nối" : network.mqttError ? "Lỗi kết nối" : "Chưa kết nối");
  if (network.joining) {
    showNotice(id("network-feedback"), "Đang kết nối Wi-Fi…");
  } else if (network.error) {
    if (wifiTrial) showSaveResult("Chưa kết nối được Wi-Fi", explain(network));
    showNotice(id("network-feedback"), explain(network), true);
    wifiTrial = undefined;
  } else if (wifiTrial && network.ssid === wifiTrial.ssid && lanIp) {
    Object.assign(options.network, wifiTrial);
    wifiTrial = undefined;
    updateWifiFields();
    showSaveResult("Đã kết nối Wi-Fi", "Địa chỉ LAN của board: " + lanIp);
    showNotice(id("network-feedback"), "Mở http://" + lanIp + " từ thiết bị dùng cùng Wi-Fi.");
  }
}
let sampleReceivedAt;
function render(s) {
  readingsState = s;
  const { readings, water, network, hardware, model, ota } = s;
  const config = options?.config;
  sampleReceivedAt = Date.now();
  recordSample(readings, sampleReceivedAt);
  setText(id("version"), s.version);
  reportConnection(network);
  value(id("temperature"), readings.temperature, "°C", 1);
  value(id("humidity"), readings.humidity, "%");
  value(id("soil-percent"), readings.soil, "%");
  value(id("forecast"), readings.forecast, "%");
  const forecastNote = Number.isFinite(readings.forecast) ? "" : !model.healthy ? "Lỗi mô hình" :
    model.outsideRange ? "Ngoài dải dự báo" : "Đang lấy mẫu " + model.samples + "/" + model.samplesRequired;
  setText(id("forecast-note"), forecastNote);
  setText(id("ai-status"), forecastNote || "Dự báo sau " + model.horizonMinutes + " phút: " + Math.round(readings.forecast) + "%");
  if (waterMode.value === config.mode) waterMode.value = water.mode;
  config.mode = water.mode;
  setText(id("overview-mode"), modeLabels[water.mode] || "—");
  const ledOnline = network.wifi && network.mqtt;
  id("single-current").dataset.active = Boolean(config.singleLed);
  id("single-current").classList.toggle("blinking", config.singleLed && !ledOnline);
  id("single-current").title = !config.singleLed ? "LED đã tắt" : ledOnline ? "Đã kết nối Wi-Fi và MQTT" : "Chớp nhanh: mất kết nối Wi-Fi hoặc MQTT";
  id("rgb-current").style.backgroundColor = hardware.rgb === "#000000" ? "" : hardware.rgb;
  id("rgb-current").title = hardware.rgb === "#000000" ? "RGB đang tắt" : "RGB " + hardware.rgb;

  id("ota-note").hidden = otaAvailable();
  if (!updating && ota.stage === "rolled_back") {
    otaRestart = undefined;
    showNotice(id("ota-feedback"), "Board đã quay lui và đang chạy bản firmware trước.", true);
  } else if (otaRestart && hardware.appSlot !== otaRestart.slot && hardware.appConfirmed === true) {
    otaRestart = undefined;
    showNotice(id("ota-feedback"), "Đã cập nhật. Board đã khởi động lại.");
  } else if (!updating && ota.stage === "failure") {
    showNotice(id("ota-feedback"), errors.update_failed, true);
  }
  drawChart();
}

function otaAvailable() {
  const network = readingsState?.network;
  if (!network) return false;
  const onSetup = network.setup && network.apIp === location.hostname;
  const onLan = network.wifi && (network.lanIp || network.ip) === location.hostname;
  return onSetup || onLan;
}

function updatePumpControls() {
  const water = readingsState?.water;
  const board = online && Boolean(options) && !sending && !updating && !otaRestart && pumpRequested === undefined;
  const canStart = board && water?.available && !water.pump;
  pumpToggle.disabled = !board || (!water?.pump && !canStart);
  const quickStop = id("stop-active-pump");
  quickStop.hidden = activePage === "water" || !water?.pump;
  quickStop.disabled = !board;
  pumpToggle.setAttribute("aria-pressed", String(Boolean(water?.pump)));
  const phase = pumpRequested === true ? "Đang bật…" : pumpRequested === false ? "Đang tắt…" :
    !water ? "—" : water.pump ? "Đang tưới" : !water.available ? "Đang khóa" : "Đã tắt";
  const reason = {manual:"Tưới tay", dry:"Đất dưới ngưỡng khô", forecast:"Tưới sớm theo dự báo"};
  setText(id("pump-state"), water?.pump && reason[water.waterTrigger] ? reason[water.waterTrigger] : phase);
  setText(id("pump-time"), water?.pump && water.timed && water.remaining ? "Còn " + water.remaining + " giây" : "");
  const duration = pumpDuration.valueAsNumber;
  const showDuration = pumpTimed.checked && Number.isInteger(duration) && duration >= Number(pumpDuration.min) && duration <= Number(pumpDuration.max);
  const invalid = board && pumpTimed.checked && !water?.pump && !showDuration;
  pumpDuration.setAttribute("aria-invalid", String(invalid));
  id("duration-error").hidden = !invalid;
  if (invalid) {
    setText(id("duration-error"), "Nhập số giây nguyên từ " + pumpDuration.min + " đến " + pumpDuration.max + ".");
    pumpToggle.disabled = true;
  }
  setText(id("pump-label"), water?.pump ? "Tắt bơm" : showDuration ? "Tưới " + duration + " giây" : "Bật bơm");
  pumpTimed.disabled = !canStart;
  pumpFree.disabled = !canStart;
  pumpDuration.disabled = !canStart || !pumpTimed.checked;
  id("pump-duration-field").hidden = !pumpTimed.checked;
}

function enableControls() {
  const board = online && Boolean(options) && !sending && !updating && !otaRestart && pumpRequested === undefined;
  const water = readingsState?.water;
  updatePumpControls();
  waterMode.disabled = !board || !water?.available;
  id("auto-fields").hidden = waterMode.value === "manual";
  id("auto-fields").disabled = waterMode.value === "manual";
  id("ai-info").hidden = waterMode.value !== "ai";
  id("reboot-button").disabled = !board;
  id("factory-reset-button").disabled = !board;
  for (const form of [...controls, wifiForm, mqttForm]) {
    const networkBusy = (form === wifiForm || form === mqttForm) && readingsState?.network.joining;
    const unchanged = form.id === "water-form" && options && Object.entries(fields(form))
      .every(([name, value]) => options.config[name] === value);
    form.querySelector('[type="submit"]').disabled = !board || networkBusy || unchanged;
  }
  id("ota-submit").disabled = !board || !otaAvailable();
}

function poll() {
  if (pendingPoll) return pendingPoll;
  if (sending || updating) return Promise.resolve();
  pendingPoll = (async () => {
    try {
      const state = await api("state");
      if (!options) applyOptions(await api("settings"));
      else if (reloadNetwork) {
        const settings = await api("settings");
        fillNetworkForms(settings.network);
        reloadNetwork = false;
      }
      online = true;
      render(state);
      showNotice(id("app-error"), "");
    } catch {
      online = false;
      breakTrace = true;
      const text = wifiTrial ? "Đang chuyển mạng. Xem IP LAN trên LCD rồi mở địa chỉ đó từ cùng Wi-Fi." : otaRestart ? otaRestart.message :
        "Mất kết nối với board. Đang thử lại…";
      showNotice(id("app-error"), text, !otaRestart);
    }
    enableControls();
  })().finally(() => { pendingPoll = undefined; });
  return pendingPoll;
}

function schedule() {
  clearTimeout(pollTimer);
  if (document.hidden || updating) return;
  const waterBusy = readingsState?.water.remaining > 0;
  pollTimer = setTimeout(async () => {
    await poll();
    schedule();
  }, waterBusy ? activePollMs : idlePollMs);
}

function showSaveResult(title, detail = "") {
  const dialog = id("save-result");
  setText(id("save-title"), title);
  setText(id("save-detail"), detail);
  id("save-detail").hidden = !detail;
  if (!dialog.open) dialog.showModal();
}

async function act(action, success, saveResult = false) {
  if (sending || updating || !online) return false;
  sending = true;
  enableControls();
  try {
    if (pumpRequested === undefined) await pendingPoll;
    await action();
    if (success) (saveResult ? showSaveResult : toast)(success);
    return true;
  } catch (error) {
    const text = error.name === "AbortError" || error instanceof TypeError ? "Board chưa phản hồi." : error.message;
    if (saveResult) showSaveResult("Chưa lưu được", text);
    else toast(text, true);
    return false;
  } finally {
    await pendingPoll;
    sending = false;
    await poll();
    schedule();
  }
}

for (const form of controls) form.addEventListener("submit", event => {
  event.preventDefault();
  const body = fields(form);
  if (form.id === "water-form" && body.dryThreshold >= body.wetThreshold) {
    toast(explain({field: "wetThreshold"}), true);
    form.elements.wetThreshold.focus();
    return;
  }
  if (form.id === "lights-form") {
    body.colors = Object.fromEntries([...form.querySelectorAll("[data-color]")].map(input => [input.dataset.color, input.value]));
  }
  act(async () => {
    await api("settings", body);
    Object.assign(options.config, body);
    drawChart();
  }, form.id === "lights-form" ? "Đã lưu cài đặt đèn" : "Đã lưu chế độ tưới", true);
});

pumpTimed.addEventListener("change", enableControls);
pumpFree.addEventListener("change", enableControls);
id("water-form").addEventListener("input", enableControls);
id("water-form").addEventListener("change", enableControls);
pumpDuration.addEventListener("input", updatePumpControls);
pumpTimed.addEventListener("click", event => {
  if (event.detail && !pumpDuration.disabled) {
    pumpDuration.focus();
    pumpDuration.select();
  }
});
async function sendPump(run, confirmed = false) {
  if (pumpToggle.disabled || pumpRequested !== undefined) return;
  const soil = readingsState.readings?.soil;
  const wet = Number(id("water-form").elements.wetThreshold.value);
  if (run && !confirmed && Number.isFinite(soil) && wet > 0 && soil >= wet) {
    confirmDeviceAction("Bật bơm khi đất đã đủ ẩm?", "Độ ẩm đất đã đạt ngưỡng của chậu.", "Bật bơm",
      () => sendPump(true, true));
    return;
  }
  const command = { on: run };
  if (run && pumpTimed.checked) {
    if (!pumpDuration.reportValidity() || !Number.isInteger(pumpDuration.valueAsNumber)) return;
    command.seconds = pumpDuration.valueAsNumber;
  }
  pumpRequested = run;
  try { await act(() => api("pump", command)); }
  finally { pumpRequested = undefined; enableControls(); }
}
pumpToggle.addEventListener("click", () => sendPump(!readingsState.water.pump));
id("stop-active-pump").addEventListener("click", () => sendPump(false));
id("pump-form").addEventListener("submit", event => event.preventDefault());
const confirmDialog = id("confirm-action");
let confirmedAction;

function confirmDeviceAction(title, description, label, action) {
  confirmedAction = action;
  setText(id("confirm-title"), title);
  setText(id("confirm-description"), description);
  setText(id("confirm-submit"), label);
  confirmDialog.returnValue = "";
  confirmDialog.showModal();
}
confirmDialog.addEventListener("close", () => {
  if (confirmDialog.returnValue === "accept") confirmedAction?.();
  confirmedAction = undefined;
});
id("reboot-button").addEventListener("click", () => {
  confirmDeviceAction("Khởi động lại board?", "Bơm sẽ tắt khi board khởi động lại.", "Khởi động lại",
    () => act(() => api("reboot", {}), "Đang khởi động lại board."));
});
id("factory-reset-button").addEventListener("click", () => {
  confirmDeviceAction("Khôi phục cài đặt gốc?", "Board sẽ dừng bơm, xóa cấu hình và ngắt ghép nối. Sau khi khởi động, hãy kết nối Wi-Fi cài đặt để thiết lập lại.", "Khôi phục",
    () => act(async () => {
      await api("factory-reset", { confirm:true });
      wifiTrial = undefined;
      wifiForm.reset();
      mqttForm.reset();
      showNotice(id("network-feedback"), "");
      showNotice(id("mqtt-feedback"), "");
      reloadNetwork = true;
    }, "Board đang khôi phục cài đặt gốc."));
});
id("lights-form").elements.rgbBrightness.addEventListener("input", event => {
  setText(id("brightness-value"), event.target.value + "%");
});
function showRgbSettings() {
  id("rgb-settings").hidden = !id("lights-form").elements.rgbLed.checked;
}
id("lights-form").elements.rgbLed.addEventListener("change", showRgbSettings);

function fillNetworkForms(saved) {
  options.network = saved;
  fill(wifiForm, saved);
  fill(mqttForm, saved);
  updateWifiFields();
  updateMqttFields();
}

function updateWifiFields() {
  const { openWifi, ssid, wifiPassword } = wifiForm.elements;
  const keep = options?.network.ssid === ssid.value && ssid.value && !options.network.openWifi;
  wifiPassword.disabled = openWifi.checked;
  wifiPassword.required = !openWifi.checked && !keep;
  wifiPassword.placeholder = keep && !openWifi.checked ? "Giữ mật khẩu hiện tại" : "";
}

function updateMqttFields() {
  const { brokerHost, brokerPort, brokerUser, brokerPassword, clearBrokerPassword } = mqttForm.elements;
  const saved = options.network;
  const sameBroker = brokerHost.value === saved.brokerHost && brokerPort.valueAsNumber === saved.brokerPort && brokerUser.value === saved.brokerUser;
  const keep = sameBroker && saved.brokerPasswordSet;
  id("clear-password").hidden = !keep;
  clearBrokerPassword.disabled = !keep;
  if (!keep) clearBrokerPassword.checked = false;
  brokerPassword.disabled = keep && clearBrokerPassword.checked;
  brokerPassword.placeholder = keep && !clearBrokerPassword.checked ? "Giữ mật khẩu hiện tại" : "";
}

wifiForm.addEventListener("input", updateWifiFields);
mqttForm.addEventListener("input", () => { if (options) updateMqttFields(); });
wifiForm.addEventListener("submit", event => {
  event.preventDefault();
  const body = fields(wifiForm);
  act(async () => {
    await api("wifi", body);
    wifiTrial = { ssid: body.ssid, openWifi: body.openWifi };
    const { ssid, openWifi, wifiPassword } = wifiForm.elements;
    if (ssid.value === body.ssid && openWifi.checked === body.openWifi &&
        wifiPassword.value === body.wifiPassword) wifiPassword.value = "";
    showNotice(id("network-feedback"), "Đang thử Wi-Fi…");
  }, "", true);
});
mqttForm.addEventListener("submit", event => {
  event.preventDefault();
  const body = fields(mqttForm);
  const passwordRetained = !mqttForm.elements.clearBrokerPassword.disabled && !body.clearBrokerPassword;
  act(async () => {
    await api("mqtt", body);
    Object.assign(options.network, {
      brokerHost: body.brokerHost, brokerPort: body.brokerPort, brokerUser: body.brokerUser,
      brokerPasswordSet: !body.clearBrokerPassword && (Boolean(body.brokerPassword) || passwordRetained)
    });
    const { brokerHost, brokerPort, brokerUser, brokerPassword, clearBrokerPassword } = mqttForm.elements;
    if (brokerHost.value === body.brokerHost && brokerPort.valueAsNumber === body.brokerPort &&
        brokerUser.value === body.brokerUser && clearBrokerPassword.checked === Boolean(body.clearBrokerPassword) &&
        brokerPassword.value === body.brokerPassword) brokerPassword.value = "";
    updateMqttFields();
  }, "Đã lưu cấu hình MQTT", true);
});
id("ota-form").addEventListener("submit", event => {
  event.preventDefault();
  if (updating || !otaAvailable()) return;
  const file = id("ota-file").files[0];
  if (!file) return;
  const feedback = id("ota-feedback");
  if (!file.name.toLowerCase().endsWith(".bin") || !file.size || file.size > options.otaMaxBytes) {
    showNotice(feedback, "Chọn tệp firmware .bin vừa phân vùng của board.", true);
    return;
  }

  updating = true;
  enableControls();
  const progress = id("ota-progress");
  progress.value = 0;
  progress.hidden = false;
  showNotice(feedback, "Đang gửi firmware…");
  const form = new FormData();
  form.append("firmware", file);
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/ota");
  xhr.setRequestHeader("X-SmartPlant", "1");
  xhr.setRequestHeader("X-Firmware-Size", String(file.size));
  xhr.timeout = 90000;
  xhr.upload.addEventListener("progress", event => {
    if (event.lengthComputable) progress.value = Math.round(event.loaded * percentScale / event.total);
  });
  function finish(ok, text) {
    showNotice(feedback, text, !ok);
    if (ok) {
      progress.value = percentScale;
      const { hardware, network } = readingsState;
      const viaSetup = network.setup && network.apIp === location.hostname;
      otaRestart = {
        slot: hardware.appSlot,
        message: viaSetup
          ? `Kết nối lại ${network.apName} để xác nhận cập nhật.`
          : "Board đang khởi động lại. Nếu IP thay đổi, xem địa chỉ mới trên LCD."
      };
    }
    setTimeout(async () => {
      updating = false;
      await poll();
      schedule();
    }, ok ? 3500 : 0);
  }
  xhr.onload = () => {
    const ok = xhr.status === 200;
    finish(ok, ok ? "Đã ghi firmware. Board đang khởi động lại." : errors.update_failed);
  };
  xhr.onerror = xhr.ontimeout = () => finish(false, "Mất kết nối khi gửi firmware.");
  xhr.send(form);
});

window.addEventListener("hashchange", () => { selectPage(true); poll(); });
document.addEventListener("visibilitychange", async () => {
  if (!document.hidden) await poll();
  schedule();
});
new ResizeObserver(drawChart).observe(id("readings-chart"));
selectPage(false);
enableControls();
poll().then(schedule);
