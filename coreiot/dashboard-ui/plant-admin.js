const nodeName = /^SP-[0-9A-F]{6}$/;
const gatewayName = widgetContext.settings.gatewayDeviceName;

dialogs.customDialog(htmlTemplate, vm => {
    vm.adding = plantAction === "add";
    vm.deleting = plantAction === "delete";
    vm.title = vm.adding ? "Thêm chậu" : vm.deleting ? "Xóa thiết bị" : "Sửa vị trí chậu";
    vm.offers = [];
    vm.waiting = true;
    vm.ready = false;
    vm.status = "Đang kết nối Gateway…";
    vm.form = vm.fb.group({node: [""], code: [""], zone: [""], bed: [1], slot: [1], confirm: [false]});
    vm.close = () => vm.dialogRef.close();
    let gateway;
    let plant;
    let pairedNode;

    async function manage(method, params) {
        const result = await rpc(gateway.id.id, method, params);
        if (result?.ok !== true) throw Error(result?.message || "Gateway chưa xác nhận yêu cầu.");
        return result;
    }

    vm.loadOffers = async () => {
        if (!gateway) return;
        vm.waiting = true;
        try {
            const result = await manage("getPairingOffers", {});
            vm.limits = result.limits;
            vm.offers = result.nodes.filter(name => nodeName.test(name));
            if (!vm.offers.includes(vm.form.value.node)) {
                vm.form.patchValue({node: vm.offers.length === 1 ? vm.offers[0] : "", code: ""});
            }
            vm.ready = vm.offers.length > 0;
            vm.status = vm.ready ? "" : "Nhấn BOOT để mở mã LCD trên board, rồi bấm Tìm lại.";
        } catch (error) {
            vm.ready = false;
            vm.status = errorText(error, "Không đọc được yêu cầu ghép nối.");
        } finally {
            vm.waiting = false;
        }
    };

    async function load() {
        try {
            gateway = await call(devices.findByName(gatewayName));
            if (!deviceId(gateway?.id)) throw Error("Không tìm thấy thiết bị SmartPlant Gateway.");
            if (vm.adding) {
                await vm.loadOffers();
                return;
            }
            if (!deviceId(entityId)) throw Error("Chọn một chậu trong bảng.");
            plant = await call(devices.getDevice(entityId.id));
            if (plant?.type !== "Plant-Node" || !nodeName.test(plant.name)) throw Error("Thiết bị không thuộc SmartPlant.");
            vm.name = plant.name;
            if (!vm.deleting) {
                const result = await manage("getPlantPosition", {node: plant.name});
                vm.limits = result.limits;
                vm.form.patchValue(result.position);
            }
            vm.ready = true;
            vm.status = "";
            if (!vm.deleting) {
                try {
                    vm.parkedView = await parkedPublicView(plant.name);
                } catch (error) {
                    vm.status = errorText(error, "Không đọc được trạng thái link công khai.");
                }
            }
        } catch (error) {
            vm.status = errorText(error, "Không tải được thông tin chậu.");
        } finally {
            vm.waiting = false;
        }
    }

    vm.restoreLink = async () => {
        if (vm.waiting || !vm.parkedView) return;
        vm.waiting = true;
        try {
            await movePublicView(vm.parkedView, plant.id);
            vm.parkedView = null;
            vm.status = "Đã nối lại link công khai.";
        } catch (error) {
            vm.status = errorText(error, "Chưa nối lại được link công khai.");
        } finally {
            vm.waiting = false;
        }
    };

    vm.submit = async () => {
        if (vm.waiting || !vm.ready) return;
        const {node, code, zone, bed, slot, confirm} = vm.form.value;
        const position = {zone: zone.trim(), bed, slot};
        if (vm.deleting && !confirm) return;
        if (!vm.deleting && (!position.zone || !Number.isInteger(bed) || !Number.isInteger(slot))) {
            vm.status = "Nhập khu, số luống và ô trồng hợp lệ.";
            return;
        }
        if (vm.adding && !pairedNode && (!vm.offers.includes(node) || !/^[2-9A-HJ-NP-Z]{16}$/.test(code.toUpperCase().replace(/ /g, "")))) {
            vm.status = "Chọn board và nhập đủ 16 ký tự trên LCD.";
            return;
        }
        vm.waiting = true;
        vm.status = "Đang chờ Gateway xác nhận…";
        try {
            let linked = false;
            if (vm.adding) {
                if (!pairedNode) {
                    await manage("pairPlant", {node, code, position});
                    pairedNode = node;
                    vm.form.get("code").setValue("");
                }
                vm.status = "Đã ghép board. Đang đồng bộ với Core IoT…";
                linked = await restorePublicView(pairedNode);
            } else if (vm.deleting) {
                await deletePlant(plant, () => manage("detachPlant", {node: plant.name, confirm: true}));
            } else {
                await manage("setPlantPosition", {node: plant.name, position});
            }
            widgetContext.updateAliases?.();
            vm.ready = false;
            vm.status = vm.adding ? (linked ? "Đã ghép chậu và nối lại link công khai." : "Đã ghép chậu. Thiết bị đã xuất hiện trên Core IoT.") :
                vm.deleting ? "Đã xóa thiết bị." : "Đã lưu vị trí chậu.";
        } catch (error) {
            const detail = errorText(error, "Thao tác chưa hoàn tất.");
            vm.status = pairedNode ? "Board đã ghép. " + detail : detail;
            vm.retryView = Boolean(pairedNode);
        } finally {
            vm.waiting = false;
        }
    };
    load();
}).subscribe();
