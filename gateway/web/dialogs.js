const id = name => document.getElementById(name);

export function notice(idValue, message, isError = false) {
  const item = id(idValue);
  item.hidden = !message;
  item.textContent = message;
  item.classList.toggle("error", isError);
}

export function showResult(title, detail = "", tone = "success") {
  id("result-title").textContent = title;
  const description = id("result-detail");
  description.textContent = detail;
  description.hidden = !detail;
  const dialog = id("result");
  dialog.dataset.tone = tone;
  if (!dialog.open) dialog.showModal();
}

export function confirmAction(title, detail = "", action = "Xác nhận") {
  const dialog = id("confirm");
  if (dialog.open) return Promise.resolve(false);
  id("confirm-title").textContent = title;
  id("confirm-detail").textContent = detail;
  id("confirm-detail").hidden = !detail;
  dialog.querySelector('[value="yes"]').textContent = action;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), {once:true}));
}

