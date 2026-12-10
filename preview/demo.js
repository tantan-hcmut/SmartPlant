(() => {
  "use strict";
  const demo = window.SmartPlantDemo = {
    minute: 60000,
    colors: {healthy:"#28A469", needsWater:"#E29C3D", pumping:"#3289D0", fault:"#C04041",
      otaPreparing:"#7950AD", otaReceiving:"#208D93", otaVerifying:"#D8D4EC",
      otaSuccess:"#45A668", otaFailure:"#C54458"},
    readings(index, elapsed) {
      const day = elapsed / 1440;
      const heat = Math.sin(day * Math.PI * 2 + 1.4);
      const irrigation = ((elapsed + index * 95) % 470 + 470) % 470;
      const soil = 34 + 15 * (1 - irrigation / 470) + index * 7;
      const round = value => Math.round(value * 10) / 10;
      return {temperature:round(27 + heat * 4 + index * .5), humidity:round(70 - heat * 8 + index),
        soil:round(soil), forecast:round(soil - 3)};
    },
    failure(message, error = "invalid_field") {
      return Response.json({message, error}, {status:400});
    },
  };

  window.fetch = async (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) {
      return demo.failure("Yêu cầu nằm ngoài bản xem thử.");
    }
    const path = url.pathname.slice(5).split("/");
    const method = options.method || "GET";
    const body = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
    const result = await demo.handle(path, url.searchParams, method, body);
    if (result instanceof Response) return result;
    if (result === undefined) return Response.json({message:"Chưa có dữ liệu mẫu cho thao tác này."}, {status:404});
    return Response.json(result);
  };

  demo.download = async path => {
    const response = await fetch(path);
    if (!response.ok) return;
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = response.headers.get("X-Preview-Filename") || "smartplant-demo.csv";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  document.addEventListener("DOMContentLoaded", () => {
    for (const input of document.querySelectorAll('input[type="file"][accept*=".bin"]')) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary";
      button.textContent = "Chọn tệp OTA mẫu";
      button.addEventListener("click", () => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(["SmartPlant preview"], "smartplant-demo-2.0.0.bin"));
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", {bubbles:true}));
      });
      input.closest("label").after(button);
    }
  });
})();
