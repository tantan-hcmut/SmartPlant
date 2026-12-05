export function drawFleetChart(chart, bins, number, time) {
  const selected = chart.dataset.fleetSeries;
  const counts = selected === "pump_starts";
  const values = bins.map(bin => bin[selected]).filter(Number.isFinite);
  const hasData = counts ? values.some(value => value > 0) : values.length > 0;
  const unit = selected === "temperature" ? " °C" : counts ? " lượt bật" : "%";
  const panel = chart.closest(".fleet-chart");
  const summary = panel.querySelector("[data-latest]");
  if (counts) {
    summary.textContent = number(values.length ? values.reduce((sum, value) => sum + value, 0) : undefined, "");
  } else {
    const latest = bins.findLast(bin => Number.isFinite(bin[selected]));
    summary.textContent = number(latest?.[selected], unit);
    summary.nextElementSibling.textContent = latest ? "Trung bình gần nhất · " + time(latest.bucket, true) : "Trung bình gần nhất";
  }
  if (!counts) panel.querySelector(".chart-header").hidden = !hasData;
  const rangeKey = panel.querySelector(".range-key");
  if (rangeKey) rangeKey.hidden = !bins.some(bin => Number.isFinite(bin.soil_min) && bin.soil_max > bin.soil_min);
  chart.toggleAttribute("hidden", !hasData);
  const empty = panel.querySelector(".chart-empty");
  if (empty) empty.hidden = hasData;
  if (!hasData) return;
  const width = chart.clientWidth, height = chart.clientHeight;
  if (!width || !height) return;
  const left = counts ? 26 : 48;
  const plotWidth = width - left - 14, plotHeight = height - 36;
  const gap = plotWidth / bins.length;
  const bottom = selected === "temperature" && values.length ? Math.floor(Math.min(...values)/5)*5 : 0;
  const top = counts ? Math.max(4,Math.ceil(Math.max(...values)/4)*4) :
    selected === "temperature" ? Math.max(bottom+5,Math.ceil(Math.max(...values,5)/5)*5) : 100;
  const svg = document.createDocumentFragment();
  function add(tag, attrs, value, parent = svg) {
    const child = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key,v] of Object.entries(attrs)) child.setAttribute(key,v);
    if (value !== undefined) child.textContent = value;
    parent.append(child);
    return child;
  }
  for (let tick = 0; tick <= 4; tick++) {
    const y = 10 + plotHeight * (1 - tick / 4);
    add("line", {x1:left,x2:width-14,y1:y,y2:y,class:"chart-gridline"});
    add("text", {x:left-7,y:y+4,"text-anchor":"end"}, number(bottom+(top-bottom)*tick/4,counts?"":unit));
  }
  bins.forEach((bin, index) => {
    const x = left + (index+.5)*gap;
    if (selected === "soil" && Number.isFinite(bin.soil)) {
      const y = value => 10 + plotHeight * (1 - value / 100);
      const previous = bins[index - 1];
      if (Number.isFinite(previous?.soil)) {
        const range = [[x-gap,y(previous.soil_min)],[x-gap,y(previous.soil_max)],[x,y(bin.soil_max)],[x,y(bin.soil_min)]];
        add("polygon",{points:range.map(pair => pair.join(",")).join(" "),fill:"var(--soil)",opacity:.18});
        add("line",{x1:x-gap,x2:x,y1:y(previous.soil),y2:y(bin.soil),stroke:"var(--soil)","stroke-width":2});
      }
      add("line", {x1:x,x2:x,y1:y(bin.soil_min),y2:y(bin.soil_max),stroke:"var(--soil)","stroke-width":3,opacity:.45});
      const point = add("circle",{cx:x,cy:y(bin.soil),r:3.5,fill:"var(--soil)"});
      add("title",{},time(bin.bucket,true)+" · "+bin.nodes+" chậu · TB "+number(bin.soil,"%")+" · "+number(bin.soil_min,"%")+" – "+number(bin.soil_max,"%"),point);
    } else if (!counts && Number.isFinite(bin[selected])) {
      const y = value => 10 + plotHeight * (1 - (value - bottom) / (top - bottom));
      const color = "var(--" + selected + ")";
      const previous = bins[index - 1];
      if (Number.isFinite(previous?.[selected])) {
        const y0 = y(previous[selected]), y1 = y(bin[selected]), base = 10 + plotHeight;
        add("polygon",{points:[[x-gap,base],[x-gap,y0],[x,y1],[x,base]].map(pair=>pair.join(",")).join(" "),fill:color,opacity:.11});
        add("line",{x1:x-gap,y1:y0,x2:x,y2:y1,stroke:color,"stroke-width":2});
      }
      const point = add("circle",{cx:x,cy:y(bin[selected]),r:3,fill:color});
      add("title",{},time(bin.bucket,true)+" · "+number(bin[selected],unit)+" · "+bin.nodes+" chậu",point);
    } else if (counts && bin[selected] > 0) {
      const bar = plotHeight * bin[selected] / top;
      const rect = add("rect", {x:x-gap*.3,y:10+plotHeight-bar,width:gap*.6,height:bar,rx:3,fill:"var(--blue)"});
      add("title", {}, time(bin.bucket,true) + " · " + number(bin[selected],unit), rect);
    }
    const stride = Math.max(2, Math.ceil(58 / gap));
    if (index % stride === 0) {
      add("text",{x,y:height-5,"text-anchor":"middle"},time(bin.bucket,true));
    }
  });
  chart.replaceChildren(svg);
}

export function renderSoilHeatmap(container, bins, rows, nodes, number, time) {
  const nodesWithSoil = new Map();
  for (const {node,bucket,soil} of rows) {
    if (!nodesWithSoil.has(node)) nodesWithSoil.set(node, new Map());
    nodesWithSoil.get(node).set(bucket, soil);
  }
  const series = nodes.filter(node => nodesWithSoil.has(node.id)).map(node => node.id);
  const times = bins.map(bin => bin.bucket);
  const signature = JSON.stringify([series, times, rows]);
  if (container.dataset.content === signature) return;
  container.dataset.content = signature;
  const lastScroll = container.querySelector(".heatmap-scroll")?.scrollLeft || 0;
  container.replaceChildren();
  container.hidden = !series.length;
  if (!series.length) return;

  const legend = document.createElement("div");
  legend.className = "heatmap-legend";
  legend.innerHTML = '0% <span class="heatmap-scale" aria-hidden="true"></span> 100% <span class="heatmap-missing">— Chưa đo</span>';
  const scroll = document.createElement("div");
  scroll.className = "heatmap-scroll";
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Độ ẩm đất trung bình của từng chậu theo các khoảng 30 phút");
  const table = document.createElement("table");
  table.className = "heatmap";
  const header = table.createTHead().insertRow();
  const addHeader = (row, label, scope) => {
    const cell = document.createElement("th");
    cell.textContent = label;
    cell.scope = scope;
    row.append(cell);
    return cell;
  };
  addHeader(header, "Chậu", "col");
  for (const ts of times) addHeader(header, time(ts, true), "col");
  const body = table.createTBody();
  for (const node of series) {
    const row = body.insertRow();
    const head = addHeader(row, "", "row");
    const link = document.createElement("a");
    link.href = "#history/" + node;
    link.textContent = node;
    head.append(link);
    for (const ts of times) {
      const cell = row.insertCell();
      const value = nodesWithSoil.get(node).get(ts);
      cell.textContent = Number.isFinite(value) ? String(Math.round(value)) : "—";
      cell.title = time(ts, true) + " · " + (Number.isFinite(value) ? number(value, "%") : "Chưa có số đo");
      if (Number.isFinite(value)) {
        cell.style.setProperty("--moisture", value + "%");
        cell.dataset.tone = value >= 78 ? "light" : "dark";
      }
    }
  }
  scroll.append(table);
  container.append(scroll, legend);
  scroll.scrollLeft = lastScroll;
}

export function renderForecastComparison(panel, nodes, number) {
  const readings = nodes
    .filter(node => node.online && node.health?.forecast_valid !== false &&
      Number.isFinite(node.reading?.soil) && Number.isFinite(node.reading.forecast))
    .map(({id, reading}) => ({id, soil: reading.soil, forecast: reading.forecast}))
    .sort((a, b) => a.forecast - b.forecast || a.id.localeCompare(b.id));
  panel.hidden = !readings.length;
  const signature = JSON.stringify(readings);
  if (panel.dataset.content === signature) return;
  panel.dataset.content = signature;
  const rows = readings.map(({id, soil, forecast}) => {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = "#nodes/" + id;
    link.textContent = id;
    const scale = document.createElement("div");
    scale.className = "forecast-track";
    scale.setAttribute("aria-hidden", "true");
    scale.style.setProperty("--soil-value", soil + "%");
    scale.style.setProperty("--forecast-value", forecast + "%");
    const detail = document.createElement("span");
    detail.textContent = number(soil, "%") + " → " + number(forecast, "%");
    row.append(link, scale, detail);
    return row;
  });
  panel.querySelector("ul").replaceChildren(...rows);
}
