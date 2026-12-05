const context = widgetContext.stateController.getStateParams();
const gatewayName = widgetContext.settings.gatewayDeviceName;

function packageLabel(pkg) {
    if (/\brollback\b/i.test(pkg.title)) return "Thử rollback";
    if (pkg.title === "SmartPlant · YOLO UNO · Dự báo LCD") return pkg.version + " · Dự báo LCD";
    if (pkg.title === "SmartPlant · YOLO UNO") return pkg.version;
    return pkg.title + " · " + pkg.version;
}

dialogs.customDialog(htmlTemplate, vm => {
    vm.singleTarget = singleTarget;
    vm.nodes = [];
    vm.packages = [];
    vm.waiting = true;
    vm.accepted = false;
    vm.status = "Đang đọc kho OTA…";
    vm.form = vm.fb.group({package: [null], targets: [[]], confirm: [false]});
    vm.close = () => vm.dialogRef.close();
    vm.selectAll = () => vm.form.get("targets").setValue(vm.nodes.filter(n => n.active !== false).map(n => n.name));
    let gateway;

    async function load() {
        try {
            const [found, plants] = await Promise.all([call(devices.findByName(gatewayName)), listPlants()]);
            gateway = found;
            vm.nodes = singleTarget ? plants.filter(node => node.id.id === context.entityId?.id) : plants;
            vm.target = singleTarget ? vm.nodes[0] : null;
            const result = await call(widgetContext.http.get("/api/otaPackages/" + gateway.deviceProfileId.id +
                "/FIRMWARE?pageSize=100&page=0&sortProperty=createdTime&sortOrder=DESC"));
            vm.packages = result.data.filter(p => p.hasData !== false && /^[a-f0-9]{64}$/i.test(p.checksum || ""))
                .map(p => ({...p, label: packageLabel(p)}));
            vm.selectAll();
            if (!vm.nodes.length) vm.status = "Chưa có chậu để cập nhật.";
            else if (vm.target?.active === false) vm.status = "Chậu đang ngoại tuyến.";
            else vm.status = vm.packages.length ? "" : "Chưa có gói firmware SHA-256 cho Gateway.";
        } catch (error) {
            vm.status = errorText(error, "Không tải được kho OTA.");
        } finally {
            vm.waiting = false;
        }
    }

    vm.submit = async () => {
        const {package: packageId, targets, confirm} = vm.form.value;
        if (vm.waiting || vm.accepted || !confirm) return;
        const pack = vm.packages.find(p => p.id.id === packageId);
        const first = vm.nodes.find(n => targets.includes(n.name) && n.active !== false);
        if (!pack || !first) return;
        vm.waiting = true;
        vm.status = "Đang gán gói và gửi lệnh…";
        try {
            const current = await call(devices.getDevice(gateway.id.id));
            if (current.firmwareId?.id !== pack.id.id) {
                gateway = await call(devices.saveDevice({...current, firmwareId: pack.id}));
            }
            const result = await rpc(first.id.id, "startFleetOta", {nodes: targets, checksum: pack.checksum.toLowerCase()});
            vm.accepted = result?.ok === true;
            vm.status = vm.accepted ? "Đã nhận " + result.total + " chậu. Xem kết quả trong bảng Cập nhật firmware." :
                result?.message || "Gateway chưa nhận yêu cầu.";
        } catch (error) {
            vm.status = errorText(error, "Không thể gửi yêu cầu cập nhật.");
        } finally {
            vm.waiting = false;
        }
    };
    load();
}).subscribe();
