const selected = widgetContext.stateController.getStateParams()?.entityId;
if (!deviceId(selected)) return;

const horizonMs = 60 * 60_000;
const historyMs = 6 * horizonMs;
const intervalMs = 10 * 60_000;
const toleranceMs = 60_000;
const sampleLimit = 20_000;
const keys = "soil,forecast,forecast_issued_at,pumpActive";
const format = new Intl.NumberFormat("vi-VN", {maximumFractionDigits:1});
const clock = new Intl.DateTimeFormat("vi-VN", {hour:"2-digit", minute:"2-digit", timeZone:"Asia/Ho_Chi_Minh"});

function series(data, name) {
    return (data[name] || []).filter(item =>
        Number.isFinite(Number(item.ts)) && item.value !== null && item.value !== "" && Number.isFinite(Number(item.value)))
        .map(item => ({ts:Number(item.ts), value:Number(item.value)}))
        .sort((first, second) => first.ts - second.ts);
}

function firstAtOrAfter(series, time) {
    let start = 0, end = series.length;
    while (start < end) {
        const middle = Math.floor((start + end) / 2);
        if (series[middle].ts < time) start = middle + 1;
        else end = middle;
    }
    return start;
}

function nearest(series, time) {
    const index = firstAtOrAfter(series, time);
    return [series[index - 1], series[index]]
        .filter(item => item && Math.abs(item.ts - time) <= toleranceMs)
        .sort((first, second) => Math.abs(first.ts - time) - Math.abs(second.ts - time))[0];
}

dialogs.customDialog(htmlTemplate, vm => {
    vm.close = () => vm.dialogRef.close();
    vm.results = [];
    vm.summary = null;
    vm.status = "Đang đọc lịch sử chậu…";
    const end = Date.now();
    const query = new URLSearchParams({
        keys, startTs:end - historyMs, endTs:end, limit:sampleLimit, agg:"NONE", orderBy:"ASC",
    });
    const path = "/api/plugins/telemetry/DEVICE/" + selected.id + "/values/timeseries?" + query;
    call(widgetContext.http.get(path)).then(data => {
        const soil = series(data, "soil");
        const pump = series(data, "pumpActive");
        const issuedAt = new Map(series(data, "forecast_issued_at").map(item => [item.ts, item.value]));
        const forecasts = series(data, "forecast").map(item => ({...item, ts:issuedAt.get(item.ts) ?? item.ts}))
            .sort((first, second) => first.ts - second.ts);
        let latestUsed = -Infinity, error = 0, baseline = 0, pairs = 0;
        for (const issued of forecasts) {
            const due = issued.ts + horizonMs;
            if (issued.ts - latestUsed < intervalMs || due > end) continue;
            const first = nearest(soil, issued.ts), actual = nearest(soil, due);
            if (!first || !actual) continue;
            latestUsed = issued.ts;

            const begin = firstAtOrAfter(pump, issued.ts + 1);
            const prior = pump[begin - 1];
            const watering = prior?.value === 1 || pump.slice(begin, firstAtOrAfter(pump, due + 1)).some(item => item.value === 1);
            if (prior && !watering) {
                error += Math.abs(issued.value - actual.value);
                baseline += Math.abs(first.value - actual.value);
                pairs++;
            }
            vm.results.push({
                from:clock.format(issued.ts), to:clock.format(due), forecast:format.format(issued.value),
                soil:format.format(actual.value), note:watering ? "Có" : prior ? "Không" : "Thiếu dữ liệu",
            });
        }
        vm.results.reverse();
        vm.status = vm.results.length ? "" : "Chưa có dự báo đến hạn ghép được với số đo trong 6 giờ qua.";
        if (pairs) vm.summary = {error:format.format(error / pairs), baseline:format.format(baseline / pairs), pairs};
        else if (vm.results.length) vm.status = "Chưa có cặp đủ dữ liệu trong khoảng không tưới để tính sai số.";
    }).catch(() => { vm.status = "Không đọc được lịch sử chậu."; });
}).subscribe();
