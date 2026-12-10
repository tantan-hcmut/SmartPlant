(() => {
  "use strict";
  const demo = SmartPlantDemo;
  const minute = demo.minute;
  const now = Date.now();
  const availableBoard = "SP-DE1004";
  const pairCode = "DEMA2345DEMA2345";
  document.addEventListener("DOMContentLoaded", () => { document.querySelector("#pair-node [name=code]").placeholder = pairCode; });
  const gardenLimits = {bed:24, slot:24, zone:40};
  const nodes = new Map();
  const archived = new Map();
  const operations = [];
  const scores = [];
  const connections = {
    mqtt:{host:"127.0.0.1", port:1883, username:"smartplant", secretSet:false},
    coreiot:{host:"coreiot.example", port:8883, tls:true, secretSet:false},
  };
  const mode = ["manual", "ai", "auto"];
  const threshold = 36.658;

  function addNode(id, index, position) {
    const online = index !== 2;
    const ts = now - (online ? index * minute : 42 * minute);
    const reading = {...demo.readings(index, 0), ts};
    if (index === 1) Object.assign(reading, {soil:32, forecast:29});
    const settings = {
      mode:mode[index % 3], dryThreshold:35, wetThreshold:58, waterSeconds:14, soakSeconds:60,
      manualSeconds:12, singleLed:true, rgbLed:true, rgbBrightness:30, colors:{...demo.colors},
    };
    archived.delete(id);
    nodes.set(id, {
      id, index, position, online, reading, settings, revision:1, status:null, pumpUntil:0,
      state:{mode:settings.mode, untimedPump:true, available:online, pump:false,
        version:"1.0.0", lanIp:online ? "192.0.2." + (10 + index) : ""},
      health:{forecast_valid:online, soil_valid:true, dht_valid:true, soil_alarm:index === 1},
      network:{ssid:"SmartPlant Demo", brokerHost:"192.0.2.20", brokerPort:1883, brokerUser:"smartplant"},
    });
  }
  [["SP-DE1001","Khu A",1,2],["SP-DE1002","Khu A",1,5],["SP-DE1003","Khu B",2,8]]
    .forEach(([id, zone, bed, slot], index) => addNode(id, index, {zone, bed, slot}));

  function log(node, kind, value, ts = Date.now()) {
    operations.push({node, kind, value, ts});
  }

  for (const node of nodes.values()) {
    for (let i = 43; i >= 0; i--) {
      const ts = now - (i + 1) * 10 * minute;
      const anomaly = node.index === 1 && [1, 8, 17].includes(i);
      const unscored = i % 12 === 0;
      scores.push({node:node.id, ts, status:unscored ? "watering_or_soaking" : "scored",
        anomaly:unscored ? null : anomaly, score:unscored ? null : anomaly ? 52 + i : 2.1 + (i % 7) * 1.4});
    }
    for (let i = 1; i <= 12; i++) {
      const ts = now - (i * 29 + node.index * 5) * minute;
      log(node.id, "pump", true, ts);
      log(node.id, "pump", false, ts + minute);
      log(node.id, "water_trigger", "dry", ts);
    }
  }

  function readings(from, to, node, fixedStep = 0) {
    const step = fixedStep || Math.max(4 * minute, Math.ceil((to - from) / (300 * minute)) * minute);
    const lower = Math.max(from, now - 32 * 1440 * minute);
    const upper = Math.min(to, node.online ? Date.now() : node.reading.ts);
    const rows = [];
    for (let ts = Math.floor(lower / step) * step + step; ts <= upper; ts += step) {
      rows.push({ts, ...demo.readings(node.index, (ts - now) / minute)});
    }
    return rows;
  }

  function range(query, fallback) {
    const end = Number(query.get("end") || Date.now());
    const start = Number(query.get("start") || end - Number(query.get("minutes") || fallback) * minute);
    return {start, end};
  }

  function activity() {
    const width = 30 * minute;
    const current = Date.now();
    const start = Math.floor((current - 360 * minute) / width) * width;
    const bins = [], soil = [];
    for (let bucket = start; bucket <= current; bucket += width) {
      const values = [...nodes.values()].filter(node => node.online || node.reading.ts >= bucket)
        .map(node => ({node:node.id, bucket, ...demo.readings(node.index, (bucket-now) / minute)}));
      soil.push(...values);
      const average = key => values.length ? values.reduce((sum, row) => sum + row[key], 0) / values.length : null;
      bins.push({bucket, nodes:values.length, samples:values.length * 7,
        temperature:average("temperature"), humidity:average("humidity"), soil:average("soil"),
        soil_min:values.length ? Math.min(...values.map(row => row.soil)) : null,
        soil_max:values.length ? Math.max(...values.map(row => row.soil)) : null,
        pump_starts:operations.filter(row => row.kind === "pump" && row.value === true && row.ts >= bucket && row.ts < bucket + width).length});
    }
    return {bins, soil};
  }

  function analysis(query) {
    const {start, end} = range(query, 360);
    const filter = query.get("node");
    const rows = scores.filter(row => !filter || filter === row.node).sort((a, b) => b.ts - a.ts);
    const outcome = row => row.status !== "scored" ? "unscored" : row.anomaly ? "anomaly" : "normal";
    const trend = rows.filter(row => row.ts > start && row.ts <= end);
    const counts = {normal:0, anomaly:0, unscored:0};
    for (const row of trend) counts[outcome(row)]++;
    return {model:{threshold, model_version:"gateway_anomaly_v1", lag_minutes:10, minimum_bucket_samples:2}, counts, window:{start, end},
      trend:filter ? [...trend].reverse() : [],
      results:rows.filter(row => !query.has("outcome") || outcome(row) === query.get("outcome")).slice(0,100)};
  }

  function csv(filename, headers, records) {
    const encode = value => '"' + String(value ?? "").replaceAll('"','""') + '"';
    const body = [headers, ...records].map(row => row.map(encode).join(",")).join("\r\n");
    return new Response("\uFEFF" + body,
      {headers:{"Content-Type":"text/csv; charset=utf-8", "X-Preview-Filename":filename}});
  }

  function snapshot() {
    const list = [...nodes.values()].map(node => {
      if (node.pumpUntil && Date.now() >= node.pumpUntil) {
        node.pumpUntil = 0;
        node.state.pump = false;
        log(node.id, "pump", false);
      }
      const ai = scores.findLast(row => row.node === node.id);
      if (node.online) {
        const ts = Date.now();
        node.reading = {...demo.readings(node.index, (ts - now) / minute), ts};
        if (node.index === 1) Object.assign(node.reading, {soil:32, forecast:29});
      }
      const {id, position, online, reading, state, health} = node;
      return {id, position, online, reading, state, health, ai};
    });
    return {nodes:list, mqtt:true, coreiot:true, gardenLimits, timedPumpMaxSeconds:60};
  }

  function positionConflict(position, except) {
    const {zone, bed, slot} = position;
    const zoneKey = name => name.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi");
    if ([...nodes.values()].some(node => node.id !== except &&
        zoneKey(node.position.zone) === zoneKey(zone) &&
        node.position.bed === bed && node.position.slot === slot)) {
      return demo.failure("Ô này đã có chậu.");
    }
  }

  function alerts(node) {
    return scores.filter(row => row.anomaly && (!node || row.node === node))
      .sort((a, b) => b.ts - a.ts);
  }

  function nodeAction(node, action, query, method, body) {
    if (!node) return demo.failure("Chậu không còn trong bản xem thử.");
    if (method === "GET" && action === "history") {
      const {start, end} = range(query, 30);
      const bucket = end - start > 360 * minute ? Math.max(minute, Math.ceil((end - start) / 420)) : 0;
      const samples = readings(start, end, node, bucket);
      if (query.get("format") === "csv") return csv(node.id + "-lich-su.csv",
        ["time_utc","temperature_c","air_rh_pct","soil_pct","forecast_pct"],
        samples.map(row => [new Date(row.ts).toISOString(),row.temperature,row.humidity,row.soil,row.forecast]));
      return {samples, start, end, bucket, alerts:alerts(node.id)};
    }
    if (method === "GET" && action === "settings") {
      return {revision:String(node.revision), settings:node.settings, pending:node.status};
    }
    if (method !== "POST") return;
    if (action === "command") {
      node.state.pump = body.pump === true;
      node.pumpUntil = node.state.pump && body.seconds ? Date.now() + body.seconds * 1000 : 0;
      log(node.id, "pump", node.state.pump);
    } else if (action === "settings") {
      Object.assign(node.settings, body.settings);
      node.state.mode = node.settings.mode;
      node.revision++;
      node.status = {status:"applied"};
      log(node.id, "mode", node.state.mode);
    } else if (action === "position") {
      const conflict = positionConflict(body, node.id);
      if (conflict) return conflict;
      node.position = body;
    } else if (action === "manage") {
      if (body.operation === "read") return {settings:{network:node.network}};
      if (["wifi","mqtt"].includes(body.operation)) {
        const keys = body.operation === "wifi" ? ["ssid","openWifi"] : ["brokerHost","brokerPort","brokerUser"];
        for (const key of keys) if (key in body.values) node.network[key] = body.values[key];
      } else if (body.operation === "reboot") {
        node.state.pump = false;
      }
    } else if (action === "update") {
      node.state.version = "2.0.0";
      log(node.id,"ota",{ota_state:"UPDATED"});
      return {verified:true, message:"Đã thử cập nhật lên 2.0.0 trong phiên xem thử."};
    } else if (action === "detach" || action === "reset") {
      archived.set(node.id, {...node, online:false});
      nodes.delete(node.id);
    } else if (action === "resume") {
      node.state.aiPaused = false;
    } else {
      return;
    }
    return {ok:true};
  }

  demo.handle = ([route, target, action], query, method, body) => {
    if (route === "nodes" && target) {
      const node = nodes.get(target) || (method === "GET" && action === "history" ? archived.get(target) : null);
      return nodeAction(node, action, query, method, body);
    }
    if (method === "GET") {
      if (route === "nodes") return snapshot();
      if (route === "activity") return activity();
      if (route === "analysis" && target && action) {
        const result = scores.find(row => row.node === target && row.ts === Number(action));
        const node = nodes.get(target) || archived.get(target);
        if (!result || !node) return demo.failure("Không tìm thấy lần phân tích mẫu.");
        const windows = [20, 10].map(offset => {
          const start = result.ts - offset * minute;
          const sample = demo.readings(node.index,(start-now)/minute);
          return {start, end:start + 10 * minute, valid:4, samples:4, disturbed:false,
            median:{temp_c:sample.temperature, air_rh_pct:sample.humidity, soil_pct:sample.soil}};
        });
        return {result, windows};
      }
      if (route === "analysis") return analysis(query);
      if (route === "alerts") return {alerts:alerts(query.get("node"))};
      if (route === "connections") return connections;
      if (route === "pairing") return {nodes:nodes.has(availableBoard) ? [] : [availableBoard]};
      if (route === "ota" && target === "coreiot") return {title:"SmartPlant OTA Demo", version:"2.0.0", checksum:"demo"};
      if (route === "history") {
        const {start,end} = range(query,30);
        const summaries = [...nodes.values(), ...archived.values()].flatMap(node => {
          const rows = readings(start,end,node);
          return rows.length ? [{node:node.id, samples:rows.length, latest:rows.at(-1).ts,
            lowest_soil:Math.min(...rows.map(row => row.soil)), highest_soil:Math.max(...rows.map(row => row.soil))}] : [];
        });
        return {nodes:summaries, start, end};
      }
      if (route === "operations") {
        const {start,end} = range(query,360);
        const rows = operations.filter(row => row.ts >= start && row.ts <= end &&
          (!query.has("node") || row.node === query.get("node")) &&
          (!query.has("kind") || row.kind === query.get("kind"))).sort((a,b) => b.ts - a.ts);
        if (query.get("format") === "csv") return csv("smartplant-van-hanh.csv",
          ["time_utc","node","event","value"], rows.map(row => [new Date(row.ts).toISOString(),row.node,row.kind,JSON.stringify(row.value)]));
        const page = Number(query.get("page") || 1);
        return {events:rows.slice((page-1)*25,page*25), page, hasMore:rows.length>page*25, start, end};
      }
    }
    if (method === "POST" && route === "pairing" && target === availableBoard && !nodes.has(target)) {
      if (body.code.trim().toUpperCase() !== pairCode) return demo.failure("Dùng mã xem thử " + pairCode + ".");
      const conflict = positionConflict(body.position);
      if (conflict) return conflict;
      addNode(target,3,body.position);
      return {ok:true};
    }
    if (method === "POST" && route === "connections" && target in connections) {
      const current = connections[target];
      const {password, token, ...settings} = body;
      if (action === "save") {
        Object.assign(current, settings);
        current.secretSet ||= Boolean(password || token);
      }
      return {secretSet:current.secretSet, message:action === "save" ?
        "Đã lưu cho phiên xem thử." : "Kết nối mẫu hoạt động."};
    }
  };
})();
