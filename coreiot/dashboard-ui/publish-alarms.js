const transformType = "org.thingsboard.rule.engine.transform.TbTransformMsgNode";
const telemetryType = "org.thingsboard.rule.engine.telemetry.TbMsgTimeseriesNode";

async function enableAlarmEvents(device) {
    const profileId = device.deviceProfileId?.id;
    if (!profileId) throw Error("Không tìm thấy hồ sơ Plant-Node.");
    const profile = await call(http.get("/api/deviceProfile/" + profileId));
    const chainId = profile.defaultRuleChainId?.id;
    if (profile.name !== "Plant-Node" || !chainId) throw Error("Chưa gán rule chain SmartPlant cho hồ sơ Plant-Node.");
    const chain = await call(http.get("/api/ruleChain/" + chainId));
    if (chain.name !== "SmartPlant · Số đo và cảnh báo" || chain.root) {
        throw Error("Rule chain của hồ sơ không khớp cấu hình SmartPlant.");
    }
    const metadata = await call(http.get("/api/ruleChain/" + chainId + "/metadata"));
    const typeSwitch = metadata.nodes[metadata.firstNodeIndex];
    if (!typeSwitch?.type.endsWith(".TbMsgTypeSwitchNode")) throw Error("Không tìm thấy nút phân loại bản tin.");
    const title = "Cảnh báo công khai · " + device.name;
    const saveTitle = "Lưu sự kiện · " + device.name;
    const existing = metadata.nodes.findIndex(node => node.name === title);
    const storage = metadata.nodes.findIndex(node => node.name === saveTitle);
    if ((existing < 0) !== (storage < 0)) throw Error("Nhánh cảnh báo đang thiếu một nút.");
    const configuration = {scriptLang: "JS",
        jsScript: "var targetDeviceId = " + JSON.stringify(device.id.id) + ";\n" + alarmEventScript,
        tbelScript: null};
    const saveConfiguration = {defaultTTL: 0, useServerTs: false,
        processingSettings: {type: "ON_EVERY_MESSAGE"}};
    const sources = metadata.nodes.flatMap((node, index) => {
        if (!node.configuration?.alarmType?.startsWith("SmartPlant · ")) return [];
        if (node.type.endsWith(".TbCreateAlarmNode")) return [[index, "Created"]];
        if (node.type.endsWith(".TbClearAlarmNode")) return [[index, "Cleared"]];
        return [];
    });
    if (!sources.length) throw Error("Không thấy các nút cảnh báo SmartPlant đang hoạt động.");
    const transformIndex = existing < 0 ? metadata.nodes.length : existing;
    const saveIndex = storage < 0 ? transformIndex + 1 : storage;
    if (existing >= 0 && (metadata.nodes[existing].type !== transformType || metadata.nodes[storage].type !== telemetryType)) {
        throw Error("Tên nút cảnh báo công khai đã được dùng cho cấu hình khác.");
    }
    const links = [
        ...sources.map(([fromIndex, type]) => ({fromIndex, type, toIndex: transformIndex})),
        ...["Entity Created", "Entity Updated", "Alarm Created", "Alarm Severity Updated",
            "Alarm Acknowledged", "Alarm Cleared"]
            .map(type => ({fromIndex: metadata.firstNodeIndex, type, toIndex: transformIndex})),
        {fromIndex: transformIndex, type: "Success", toIndex: saveIndex}
    ];
    if (existing >= 0 && metadata.nodes[existing].configuration?.jsScript === configuration.jsScript &&
        links.every(link => metadata.connections.some(current => current.fromIndex === link.fromIndex &&
            current.toIndex === link.toIndex && current.type === link.type))) return;
    const y = Math.max(...metadata.nodes.map(node => Number(node.additionalInfo?.layoutY) || 0)) + 130;
    const node = (name, type, configuration, layoutX, configurationVersion) => ({
        name, type, configuration, configurationVersion, debugSettings: null, singletonMode: false, queueName: null,
        additionalInfo: {layoutX, layoutY: y}
    });
    if (existing < 0) {
        metadata.nodes.push(node(title, transformType, configuration, 1150, 0),
            node(saveTitle, telemetryType, saveConfiguration, 1450, 1));
    } else {
        metadata.nodes[existing].configuration = configuration;
    }
    for (const link of links) {
        if (!metadata.connections.some(current => current.fromIndex === link.fromIndex &&
            current.toIndex === link.toIndex && current.type === link.type)) metadata.connections.push(link);
    }
    const saved = await call(http.post("/api/ruleChain/metadata", metadata));
    if (!saved.nodes?.some(node => node.name === title)) throw Error("Core IoT chưa lưu nhánh cảnh báo công khai.");
}

dialogs.customDialog(htmlTemplate, vm => {
    vm.working = true;
    vm.ready = false;
    vm.status = "Đang kiểm tra Entity View…";
    vm.close = () => vm.dialogRef.close();
    let device;
    let view;
    async function load() {
        if (!deviceId(entityId)) throw Error("Chọn chậu cần đồng bộ trong bảng.");
        device = await call(devices.getDevice(entityId.id));
        if (device.type !== "Plant-Node" || !/^SP-[0-9A-F]{6}$/.test(device.name)) {
            throw Error("Thiết bị không thuộc SmartPlant.");
        }
        vm.name = device.name;
        const matches = await matchingEntities("/api/tenant/entityViews", candidate =>
            managedView(candidate, device.name) && candidate.entityId?.entityType === "DEVICE" &&
            candidate.entityId.id === device.id.id,
        {type: publicViewType, textSearch: publicViewName(device.name)});
        if (matches.length !== 1) throw Error("Chậu cần có đúng một Entity View SmartPlant Public trỏ vào thiết bị.");
        [view] = matches;
        vm.status = "";
        vm.ready = true;
    }

    vm.publish = async () => {
        if (!vm.ready || vm.working) return;
        vm.working = true;
        vm.status = "Đang kiểm tra luồng đồng bộ và cảnh báo gốc…";
        try {
            let eventError;
            try { await enableAlarmEvents(device); }
            catch (error) { eventError = errorText(error, "Chưa bật được cập nhật tự động."); }
            const asOf = Date.now();
            const published = new Map();
            for (let page = 0; ; page++) {
                const query = new URLSearchParams({pageSize: 100, page, sortProperty: "createdTime",
                    sortOrder: "DESC", searchPropagatedAlarms: "false"});
                const result = await call(http.get("/api/alarm/DEVICE/" + device.id.id + "?" + query));
                for (const alarm of result.data) {
                    if (alarm.originator?.entityType !== "DEVICE" || alarm.originator.id !== device.id.id ||
                        !alarm.type?.startsWith("SmartPlant · ")) continue;
                    const kind = spAlarmKinds.indexOf(alarm.type.slice("SmartPlant · ".length));
                    const severity = spAlarmSeverities.indexOf(alarm.severity);
                    if (kind < 0 || severity < 0 || !Number.isSafeInteger(alarm.createdTime)) continue;
                    published.set(alarm.id.id, [alarm.createdTime, kind, severity, Number(alarm.clearTs) || 0,
                        alarm.acknowledged === true || Number(alarm.ackTs) > 0 ? 1 : 0]);
                }
                if (!result.hasNext) break;
            }
            const archive = [...published.values()].sort((left, right) => right[0] - left[0]);
            await call(http.post("/api/plugins/telemetry/DEVICE/" + device.id.id + "/timeseries/ANY",
                {ts: asOf, values: {publicAlarmArchive: JSON.stringify({asOf, records: archive})}}));
            const timeseries = view.keys?.timeseries || [];
            const keys = eventError ? ["publicAlarmArchive"] : ["publicAlarmArchive", ...spAlarmEventKeys];
            if (keys.some(key => !timeseries.includes(key))) {
                view = await call(http.post("/api/entityView", {...view, keys: {...view.keys,
                    timeseries: [...new Set([...timeseries, ...keys])]}}));
            }
            const closed = archive.filter(record => record[3] > 0).length;
            vm.status = "Đã đồng bộ " + (archive.length - closed) + " cảnh báo đang mở và " + closed + " cảnh báo đã đóng. " +
                (eventError ? "Chưa bật cập nhật tự động. " + eventError : "Đã bật cập nhật khi cảnh báo thay đổi.");
        } catch (error) {
            vm.status = errorText(error, "Chưa đồng bộ được cảnh báo.");
        } finally {
            vm.working = false;
        }
    };
    load().catch(error => { vm.status = errorText(error, "Không kiểm tra được chậu."); })
        .finally(() => { vm.working = false; });
}).subscribe();
