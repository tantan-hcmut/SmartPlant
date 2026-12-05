const { $injector: injector } = widgetContext.$scope;
const service = name => injector.get(widgetContext.servicesMap.get(name));
const dialogs = service("customDialog");
const attributes = service("attributeService");
const selected = widgetContext.stateController.getStateParams().entityId;
if (selected?.entityType !== "DEVICE") return;

const lights = [
    ["healthy", "Đủ ẩm"], ["needsWater", "Đất khô"], ["pumping", "Đang tưới"], ["fault", "Lỗi cảm biến"],
    ["otaPreparing", "OTA chuẩn bị"], ["otaReceiving", "OTA đang nhận"], ["otaVerifying", "OTA xác minh"],
    ["otaSuccess", "OTA thành công"], ["otaFailure", "OTA thất bại"]
].map(([key, label]) => ({key, label}));
const ranges = {
    dryThreshold: [0, 99], wetThreshold: [1, 100], waterSeconds: [1, 60],
    soakSeconds: [5, 3600], rgbBrightness: [0, 100]
};
const waterFields = Object.keys(ranges).filter(key => key !== "rgbBrightness");
const colorPattern = /^#[0-9a-f]{6}$/i;
const states = {
    pending: "Đã lưu yêu cầu. Đang chờ board áp dụng.",
    applied: "Board đã xác nhận cấu hình.",
    conflict: "Cấu hình trên board đã đổi. Kiểm tra lại giá trị trước khi lưu.",
    rejected: "Board hoặc Gateway từ chối yêu cầu.",
    factory_reset: "Board đã khôi phục cài đặt gốc."
};
function decode(value) {
    if (typeof value !== "string") return value;
    try { return JSON.parse(value); }
    catch { return null; }
}

dialogs.customDialog(htmlTemplate, vm => {
    vm.form = vm.fb.group({
        mode: [null], dryThreshold: [null], wetThreshold: [null], waterSeconds: [null], soakSeconds: [null],
        singleLed: [false], rgbLed: [false], rgbBrightness: [null],
        colors: vm.fb.group(Object.fromEntries(lights.map(({key}) => [key, [null]])))
    });
    vm.lights = lights;
    vm.ranges = ranges;
    vm.waiting = false;
    vm.baseline = null;
    vm.status = "";
    vm.close = () => vm.dialogRef.close();

    vm.load = () => {
        vm.waiting = true;
        attributes.getEntityAttributes(selected, "CLIENT_SCOPE", ["reportedConfig", "configSync"]).subscribe({
            next: rows => {
                vm.waiting = false;
                const read = key => decode(rows.find(row => row.key === key)?.value);
                const reported = read("reportedConfig");
                if (!reported?.revision || !reported.settings) {
                    vm.baseline = null;
                    vm.status = "Đang chờ Gateway gửi cấu hình của chậu.";
                    return;
                }
                vm.baseline = reported;
                vm.form.reset(reported.settings);
                vm.status = states[read("configSync")?.status] || "";
            },
            error: () => { vm.waiting = false; vm.status = "Không đọc được cấu hình từ Core IoT."; }
        });
    };

    vm.submit = () => {
        if (vm.waiting || !vm.baseline) return;
        const {colors, ...values} = vm.form.getRawValue();
        if (values.mode === "manual") waterFields.forEach(key => delete values[key]);
        else if (values.dryThreshold >= values.wetThreshold) {
            vm.status = "Ngưỡng khô phải thấp hơn ngưỡng ẩm.";
            return;
        }
        if (!values.rgbLed) delete values.rgbBrightness;
        for (const [key, value] of Object.entries(values)) {
            if (!ranges[key]) continue;
            const [min, max] = ranges[key];
            if (!Number.isInteger(value) || value < min || value > max) {
                vm.status = "Kiểm tra giới hạn của các thông số đang hiển thị.";
                return;
            }
        }
        const settings = {};
        const original = vm.baseline.settings;
        for (const [key, value] of Object.entries(values)) {
            if (original[key] !== value) settings[key] = value;
        }
        if (values.rgbLed) {
            const changes = {};
            for (const {key} of lights) {
                const value = colors[key];
                if (!value) continue;
                if (!colorPattern.test(value)) { vm.status = "Màu RGB không hợp lệ."; return; }
                if (value.toUpperCase() !== original.colors?.[key]?.toUpperCase()) changes[key] = value.toUpperCase();
            }
            if (Object.keys(changes).length) settings.colors = changes;
        }
        if (!Object.keys(settings).length) { vm.status = "Chưa có thay đổi để lưu."; return; }
        vm.waiting = true;
        const desired = {id: crypto.randomUUID(), base: vm.baseline.revision, settings};
        attributes.saveEntityAttributes(selected, "SHARED_SCOPE", [{key: "desiredConfig", value: desired}]).subscribe({
            next: () => { vm.waiting = false; vm.status = states.pending; vm.baseline = null; },
            error: () => { vm.waiting = false; vm.status = "Core IoT chưa lưu được yêu cầu."; }
        });
    };
    vm.load();
}).subscribe();
