const publicViewType = "SmartPlant Public";
const publicViewName = node => "SmartPlant · " + node;
const emptySource = {name: "SmartPlant · Chậu chưa ghép", type: "SmartPlant Public Source"};
const http = widgetContext.http;
const registrationTimeoutMs = 30_000;
const registrationPollMs = 1_000;

async function matchingEntities(path, matches, query = {}) {
    const found = [];
    for (let page = 0; ; page++) {
        const params = new URLSearchParams({pageSize: 100, page, sortProperty: "name", sortOrder: "ASC", ...query});
        const result = await call(http.get(path + "?" + params));
        found.push(...result.data.filter(matches));
        if (!result.hasNext) return found;
    }
}

function managedView(view, node) {
    return view.type === publicViewType && view.name === publicViewName(node);
}

async function findEmptySource(create) {
    const [found] = await matchingEntities("/api/tenant/assets", asset => asset.name === emptySource.name,
        {textSearch: emptySource.name});
    if (found && (found.type !== emptySource.type || found.id?.entityType !== "ASSET")) {
        throw Error("Tên tài sản chờ ghép đang được dùng bởi cấu hình khác.");
    }
    if (found || !create) return found;
    const asset = await call(http.post("/api/asset", emptySource));
    if (asset?.type !== emptySource.type || asset.id?.entityType !== "ASSET") {
        throw Error("Core IoT chưa tạo được nguồn chờ ghép.");
    }
    return asset;
}

function movePublicView(view, target) {
    return call(http.post("/api/entityView", {...view, entityId: target}));
}

async function deletePlant(plant, detach) {
    const views = await matchingEntities("/api/tenant/entityViews", view =>
        view.entityId?.entityType === "DEVICE" && view.entityId.id === plant.id.id);
    if (views.some(view => !managedView(view, plant.name))) {
        throw Error("Thiết bị còn Entity View ngoài SmartPlant. Kiểm tra liên kết trước khi xóa.");
    }
    const view = views[0];
    const source = view && await findEmptySource(true);
    await detach();
    if (view) await movePublicView(view, source.id);
    try {
        await call(devices.deleteDevice(plant.id.id));
    } catch (error) {
        if (error?.status === 404) return;
        if (view && error?.status >= 400 && error.status < 500) {
            await movePublicView(view, plant.id);
        }
        throw Error("Đã gỡ khỏi Gateway. Core IoT chưa xác nhận xóa. " + errorText(error, "Có thể thử lại."));
    }
}

async function parkedPublicView(node) {
    const [view] = await matchingEntities("/api/tenant/entityViews", view => managedView(view, node),
        {type: publicViewType, textSearch: publicViewName(node)});
    if (view?.entityId?.entityType !== "ASSET") return;
    const source = await findEmptySource(false);
    return view.entityId.id === source?.id.id ? view : undefined;
}

async function restorePublicView(node) {
    const view = await parkedPublicView(node);
    const deadline = Date.now() + registrationTimeoutMs;
    do {
        const [plant] = await matchingEntities("/api/tenant/deviceInfos", entry =>
            entry.name === node && entry.type === "Plant-Node" && deviceId(entry.id),
            {type: "Plant-Node", textSearch: node});
        if (plant) {
            if (!view) return false;
            const updated = await movePublicView(view, plant.id);
            if (updated.id?.id !== view.id.id || updated.entityId?.id !== plant.id.id) {
                throw Error("Core IoT chưa xác nhận nguồn số đo của link công khai.");
            }
            return true;
        }
        await new Promise(resolve => setTimeout(resolve, registrationPollMs));
    } while (Date.now() < deadline);
    throw Error("Core IoT chưa thấy thiết bị. Thử đồng bộ lại để hoàn tất.");
}
