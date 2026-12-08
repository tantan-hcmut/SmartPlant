import {api} from "./api.js";
import {confirmAction, notice, showResult} from "./dialogs.js";

const id = name => document.getElementById(name);
const PACKAGE_TIMEOUT_MS = 12000;
// Allow the Gateway to finish the board upload and restart verification.
const LOCAL_UPDATE_TIMEOUT_MS = 300000;
const CLOUD_UPDATE_TIMEOUT_MS = 330000;

export function bindFirmwareUpdate({refreshAccessForms, batchTargets, deviceRow, gatewayCanAuthenticate, getNode}) {
  const updateForm = id("update-form");
  let corePackage = null;
  let packageRequest = 0;
  let installing = false;
  let batchInstalling = false;

  function showUpdateSource() {
    const cloud = updateForm.elements.source.value === "coreiot";
    refreshAccessForms();
    id("update-local").hidden = cloud;
    id("update-cloud").hidden = !cloud;
    updateForm.elements.firmware.disabled = cloud;
    updateForm.elements.firmware.required = !cloud;
    id("update-submit").disabled = installing || (cloud && !corePackage);
  }

  async function refreshPackage() {
    const current = ++packageRequest;
    corePackage = null;
    showUpdateSource();
    if (installing || updateForm.elements.source.value !== "coreiot") return;
    const label = id("update-package");
    label.textContent = "Đang đọc gói từ Core IoT…";
    try {
      const pack = await api("/api/ota/coreiot", undefined, PACKAGE_TIMEOUT_MS);
      if (current !== packageRequest) return;
      corePackage = pack;
      label.textContent = `${pack.title} · ${pack.version}`;
    } catch (error) {
      if (current === packageRequest) label.textContent = error.message;
    } finally {
      showUpdateSource();
    }
  }

  id("check-package").onclick = refreshPackage;
  updateForm.elements.source.onchange = refreshPackage;
  updateForm.elements.address.oninput = showUpdateSource;
  updateForm.onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (installing || batchInstalling || event.submitter?.disabled) return;
    const payload = new FormData(form);
    const node = payload.get("node");
    const address = payload.get("address").trim();
    payload.set("address", address);
    const cloud = payload.get("source") === "coreiot";
    if (cloud && !corePackage) return;
    const filename = cloud ? `${corePackage.title} · ${corePackage.version}` : payload.get("firmware").name;
    if (cloud) payload.set("checksum", corePackage.checksum);
    if (!await confirmAction(`Cập nhật ${node}?`, filename, "Cập nhật")) return;
    if (installing || batchInstalling) return;
    installing = true;
    form.elements.source.disabled = id("check-package").disabled = true;
    showUpdateSource();
    notice("update-message", cloud ? "Đang tải từ Core IoT và cập nhật board…" : "Đang gửi tệp và chờ board khởi động lại…");
    try {
      const timeout = cloud ? CLOUD_UPDATE_TIMEOUT_MS : LOCAL_UPDATE_TIMEOUT_MS;
      const result = await api("/api/nodes/" + node + "/update", payload, timeout);
      notice("update-message", result.message);
      const title = result.verified ? "Đã cập nhật firmware" :
        result.unconfirmed ? "Chưa xác minh được bản cập nhật" : "Cập nhật không thành công";
      showResult(title, result.message, result.verified ? "success" : result.unconfirmed ? "info" : "error");
    } catch (error) {
      notice("update-message", error.message, true);
    } finally {
      installing = false;
      form.elements.source.disabled = id("check-package").disabled = false;
      form.elements.password.value = "";
      showUpdateSource();
    }
  };

  id("batch-update-form").onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget, button = event.submitter || form.querySelector('button[type="submit"]');
    if (installing || batchInstalling || button.disabled) return;
    const targets = batchTargets();
    if (!targets.length) {
      id("batch-results").replaceChildren(deviceRow("", "Chọn ít nhất một node trực tuyến.", ""));
      id("batch-results").querySelector("a")?.remove();
      return;
    }
    const firmware = form.elements.firmware.files[0];
    const password = form.elements.password.value;
    const usePasswordForAll = form.dataset.manualAuth === "1";
    if (!firmware || !await confirmAction("Cập nhật lần lượt " + targets.length + " node đã chọn?")) return;
    if (installing || batchInstalling) return;
    batchInstalling = true;
    button.disabled = true;
    const rows = targets.map(node => deviceRow(node.id, "Chờ đến lượt", ""));
    id("batch-results").replaceChildren(...rows);
    try {
      for (const [index, node] of targets.entries()) {
        const status = rows[index].querySelector("span");
        const payload = new FormData();
        payload.set("address", node.state.lanIp);
        if (usePasswordForAll || !gatewayCanAuthenticate(node)) payload.set("password", password);
        payload.set("firmware", firmware);
        status.textContent = "Đang cập nhật…";
        const live = getNode(node.id);
        if (!live?.online || live.state?.lanIp !== node.state.lanIp || live.state?.pump) {
          status.textContent = "Bỏ qua · kiểm tra kết nối, IP và trạng thái bơm";
          continue;
        }
        try {
          const result = await api("/api/nodes/" + node.id + "/update", payload, LOCAL_UPDATE_TIMEOUT_MS);
          status.textContent = result.message;
        } catch (error) {
          status.textContent = error.message;
        }
      }
    } finally {
      form.elements.password.value = "";
      batchInstalling = false;
      button.disabled = false;
    }
  };

  return {refreshPackage};
}
