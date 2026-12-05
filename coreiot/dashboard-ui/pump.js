const maxSeconds = 60;
const batchSize = 4;
const maxSampleAge = 90_000;
const truth = value => value === true || value === "true";

async function pumpState(id) {
    const readings = await call(widgetContext.http.get("/api/plugins/telemetry/DEVICE/" + id.id +
        "/values/timeseries?keys=pump,online,soil,wetThreshold,untimedPump"));
    const get = key => readings[key]?.[0]?.value;
    const online = readings.online?.[0];
    if (!truth(online?.value) || Date.now() - Number(online.ts) > maxSampleAge) {
        throw Error("Chậu đang ngoại tuyến hoặc số đo đã cũ.");
    }
    if (!["true", "false"].includes(String(get("pump")))) throw Error("Chưa có trạng thái bơm.");
    return {
        pumping: truth(get("pump")),
        untimed: truth(get("untimedPump")),
        wet: get("soil") != null && get("wetThreshold") != null && Number(get("soil")) >= Number(get("wetThreshold"))
    };
}

dialogs.customDialog(htmlTemplate, vm => {
    vm.batch = pumpAction !== "toggle";
    vm.starting = pumpAction !== "stop";
    vm.title = vm.batch ? (vm.starting ? "Tưới nhiều chậu" : "Dừng tưới nhiều chậu") : "Điều khiển bơm";
    vm.maxSeconds = maxSeconds;
    vm.nodes = [];
    vm.results = [];
    vm.waiting = true;
    vm.ready = false;
    vm.status = "Đang đọc trạng thái chậu…";
    vm.form = vm.fb.group({targets: [[]], method: ["timed"], seconds: [null], wetConfirmed: [false]});
    vm.close = () => vm.dialogRef.close();
    vm.selectAll = () => vm.form.get("targets").setValue(vm.nodes.filter(n => n.active !== false).map(n => n.id.id));
    const context = widgetContext.stateController.getStateParams();
    const selected = context.entityId;

    async function load() {
        try {
            if (vm.batch) {
                vm.nodes = await listPlants();
                vm.untimed = true;
            } else {
                if (!deviceId(selected)) throw Error("Chọn chậu trước khi điều khiển bơm.");
                const live = await pumpState(selected);
                vm.nodes = [{id: selected, name: context.entityLabel || context.entityName || entityName || "Chậu đang xem"}];
                vm.starting = !live.pumping;
                vm.title = vm.starting ? "Bật bơm" : "Tắt bơm";
                vm.untimed = live.untimed;
                vm.wet = live.wet;
                vm.form.get("method").setValue(live.untimed ? "manual" : "timed");
                vm.selectAll();
            }
            vm.ready = vm.nodes.length > 0;
            vm.status = vm.ready ? "" : "Chưa có chậu để điều khiển.";
        } catch (error) {
            vm.status = errorText(error, "Không đọc được trạng thái chậu.");
        } finally {
            vm.waiting = false;
        }
    }

    vm.submit = async () => {
        const {targets, method, seconds, wetConfirmed} = vm.form.value;
        if (vm.waiting || !vm.ready || !targets.length) return;
        const timed = method === "timed";
        if (vm.starting && timed && (!Number.isInteger(seconds) || seconds < 1 || seconds > maxSeconds)) {
            vm.status = "Nhập từ 1 đến " + maxSeconds + " giây.";
            return;
        }
        vm.waiting = true;
        vm.status = "Đang chờ board phản hồi…";
        vm.results = [];
        for (let offset = 0; offset < targets.length; offset += batchSize) {
            const batch = targets.slice(offset, offset + batchSize);
            vm.results.push(...await Promise.all(batch.map(async id => {
                const node = vm.nodes.find(item => item.id.id === id);
                try {
                    if (vm.starting) {
                        const live = await pumpState(node.id);
                        if (live.pumping) throw Error("Bơm đang chạy.");
                        if (!timed && !live.untimed) throw Error("Board chỉ hỗ trợ tưới theo thời lượng.");
                        if (live.wet && !wetConfirmed) {
                            if (!vm.batch) vm.wet = true;
                            throw Error("Đất đã đạt ngưỡng ẩm. Cần xác nhận tưới.");
                        }
                    }
                    const params = vm.starting ? {pump: true, seconds: timed ? seconds : 0} : {pump: false};
                    const response = await rpc(id, "setPump", params);
                    return {name: node.name, ok: response?.ok === true,
                        text: response?.ok ? "Board đã xác nhận" : response?.message || "Chưa có xác nhận"};
                } catch (error) {
                    return {name: node?.name || id, ok: false, text: errorText(error, "Không nhận được phản hồi")};
                }
            })));
        }
        vm.waiting = false;
        const confirmed = vm.results.filter(result => result.ok).length;
        vm.status = confirmed + "/" + targets.length + " chậu đã xác nhận.";
        if (confirmed > 0) vm.ready = false;
    };
    load();
}).subscribe();
