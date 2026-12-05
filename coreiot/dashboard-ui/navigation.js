const state = ctx.settings.current;
const parameters = ctx.stateController.getStateParams() || {};
const symbols = {
  default: "space_dashboard", plants: "grass", analysis: "insights", alerts: "notifications_active",
  history: "history", maintenance: "build", node: "grass", nodeAi: "insights",
  nodeConfig: "tune", nodeHistory: "history"
};
const entries = ctx.settings.entries.map(([id, label]) => {
  const routeParts = [{id: "default", params: {}}];
  if (id !== "default") routeParts.push({id, params: id.startsWith("node") ? parameters : {}});
  return '<a href="' + route(routeParts) + '" ' + (id === state ? 'aria-current="page"' : '') + '>' +
    icon(symbols[id]) + '<span>' + escape(label) + '</span></a>';
}).join("");
const navigation = state.startsWith("node") ?
  '<a class="sp-nav-back" href="' + escape(ctx.settings.spSystemUrl || location.pathname) + '">' +
  icon("arrow_back") + '<span>Toàn vườn</span></a>' + entries : entries;
return '<nav class="sp-nav' + (state.startsWith("node") ? " sp-nav-node" : "") +
  '" aria-label="Điều hướng dashboard">' + navigation + '</nav>';
