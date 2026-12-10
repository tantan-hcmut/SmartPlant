const REQUEST_TIMEOUT_MS = 8000;

export async function api(path, payload, timeout = REQUEST_TIMEOUT_MS) {
  const init = {signal:AbortSignal.timeout(timeout)};
  if (payload) Object.assign(init, {
    method:"POST", headers:{"X-SmartPlant":"1"}, body:payload
  });
  if (payload && !(payload instanceof FormData)) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(payload);
  }
  const response = await fetch(path, init);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || "Gateway chưa phản hồi.");
  }
  return response.json();
}

