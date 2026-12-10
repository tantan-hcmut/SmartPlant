(() => {
  "use strict";
  const demo = SmartPlantDemo;
  const nodeId = "SP-DE1001";
  const initialTime = Date.now();
  const defaults = {mode:"manual", sampleSeconds:2, dryThreshold:35, wetThreshold:58,
    waterSeconds:14, soakSeconds:60, manualSeconds:12, singleLed:true, rgbLed:true,
    rgbBrightness:30, colors:{...demo.colors}};
  const settings = {
    config:structuredClone(defaults),
    limits:{sampleSeconds:[1,60], manualSeconds:[1,60], waterSeconds:[1,60],
      soakSeconds:[5,3600], dryThreshold:[0,99], wetThreshold:[1,100],
      rgbBrightness:[0,100], brokerPort:[1,65535]},
    networkLengths:{ssid:32, wifiPassword:63, brokerHost:128, brokerUser:64, brokerPassword:128},
    network:{ssid:"SmartPlant Demo", openWifi:false, brokerHost:"192.0.2.20",
      brokerPort:1883, brokerUser:"smartplant", brokerPasswordSet:false},
    otaMaxBytes:6553600,
  };
  const board = {version:"1.0.0", slot:"app0", pumpUntil:0, timed:false, otaStage:"idle", pump:false};
  const state = () => {
    const now = Date.now();
    if (board.timed && now >= board.pumpUntil) board.pump = false;
    const readings = demo.readings(0, (now - initialTime) / 1800);
    return {
      nodeId, version:board.version,
      readings:{...readings, sampleId:Math.floor((now-initialTime)/1000)+1, ageSeconds:0,
        dhtOk:true, soilOk:true},
      water:{mode:settings.config.mode, available:true, pump:board.pump, timed:board.timed,
        remaining:board.pump ? Math.max(0, Math.ceil((board.pumpUntil-now)/1000)) : 0,
        waterTrigger:board.pump ? "manual" : "none"},
      network:{wifi:true, mqtt:true, ssid:settings.network.ssid, lanIp:"192.0.2.10"},
      hardware:{rgb:settings.config.rgbLed ? settings.config.colors[board.pump ? "pumping" : "healthy"] : "#000000",
        appSlot:board.slot, appConfirmed:true, lcdLine1:"SmartPlant", lcdLine2:nodeId},
      model:{healthy:true, horizonMinutes:60, ageSeconds:0, samples:13, samplesRequired:13},
      ota:{stage:board.otaStage},
    };
  };
  demo.firmwareHistory = Array.from({length:32}, (_, index) => {
    const elapsed = (index-32) * 2;
    return {...demo.readings(0, elapsed * 3), time:initialTime + elapsed * demo.minute, gap:false};
  });
  demo.handle = ([route, extra], params, method, value) => {
    if (extra) return;
    if (method === "GET") {
      if (route === "state") return state();
      if (route === "settings") return settings;
      return;
    }
    if (method !== "POST") return;
    if (route === "settings") {
      Object.assign(settings.config, value);
    } else if (route === "pump") {
      board.pump = value.on === true;
      board.timed = board.pump && value.seconds > 0;
      board.pumpUntil = board.timed ? Date.now() + value.seconds * 1000 : 0;
    } else if (route === "wifi") {
      settings.network.ssid = value.ssid;
      settings.network.openWifi = value.openWifi;
    } else if (route === "mqtt") {
      const {brokerHost, brokerPort, brokerUser, brokerPassword, clearBrokerPassword} = value;
      Object.assign(settings.network, {brokerHost, brokerPort, brokerUser,
        brokerPasswordSet:!clearBrokerPassword && (Boolean(brokerPassword) || settings.network.brokerPasswordSet)});
    } else if (route === "factory-reset") {
      settings.config = structuredClone(defaults);
      board.pump = false;
    } else if (route === "reboot") {
      board.pump = false;
    } else {
      return;
    }
    return {ok:true};
  };
  demo.Upload = class {
    upload = new EventTarget();
    status = 0;

    open(method, path) {
      if (method !== "POST" || path !== "/api/ota") throw new Error("Thao tác nằm ngoài bản xem thử.");
    }

    setRequestHeader() {}

    send() {
      const stages = [35, 70, 100];
      for (const [index, progress] of stages.entries()) {
        setTimeout(() => {
          this.upload.dispatchEvent(new ProgressEvent("progress", {
            lengthComputable:true, loaded:progress, total:100,
          }));
          if (progress === 100) {
            board.version = "2.0.0";
            board.slot = board.slot === "app0" ? "app1" : "app0";
            board.otaStage = "success";
            this.status = 200;
            this.onload?.();
          }
        }, (index + 1) * 280);
      }
    }
  };
})();
