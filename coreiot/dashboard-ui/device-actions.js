const { $injector: injector } = widgetContext.$scope;
const service = name => injector.get(widgetContext.servicesMap.get(name));
const dialogs = service("customDialog");
const devices = service("deviceService");
const call = observable => new Promise((resolve, reject) => observable.subscribe({next: resolve, error: reject}));
const errorText = (error, fallback) => error?.error?.message || error?.message || fallback;
const deviceId = id => id?.entityType === "DEVICE" && /^[a-f0-9-]{36}$/i.test(id.id || "");
const rpcTimeoutMs = 12_000;
const rpc = (id, method, params) => call(devices.sendTwoWayRpcCommand(id, {
    method, params, timeout: rpcTimeoutMs, persistent: false
}));

async function listPlants() {
    const plants = [];
    for (let page = 0; ; page++) {
        const result = await call(widgetContext.http.get(
            "/api/tenant/deviceInfos?pageSize=100&page=" + page + "&type=Plant-Node"));
        plants.push(...result.data.filter(node => deviceId(node.id) && /^SP-[0-9A-F]{6}$/.test(node.name)));
        if (!result.hasNext) return plants.sort((a, b) => a.name.localeCompare(b.name));
    }
}
