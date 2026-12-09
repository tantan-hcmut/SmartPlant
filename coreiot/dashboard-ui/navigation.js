const state = ctx.settings.current;
const parameters = ctx.stateController.getStateParams() || {};
const publicView = ctx.settings.spPublicNavigation;
if (isPublic && !publicView) {
  const nodes = {
    node: "publicNode", nodeAi: "publicNodeAi", nodeConfig: "publicNodeConfig", nodeHistory: "publicNodeHistory"
  };
  const states = [{id: "public", params: {}}];
  if (nodes[state] && parameters.entityId?.entityType === "ENTITY_VIEW") {
    states.push({id: nodes[state], params: parameters});
  }
  location.replace(route(states).replaceAll("&amp;", "&"));
  return '<p class="sp-empty">Đang mở chế độ chỉ xem…</p>';
}
const nodeView = publicView ? state.startsWith("publicNode") : state.startsWith("node");
const root = publicView ? "public" : "default";
const symbols = {
  default: "space_dashboard", plants: "grass", analysis: "insights", alerts: "notifications_active",
  history: "history", maintenance: "build", node: "grass", nodeAi: "insights",
  nodeConfig: "tune", nodeHistory: "history", public: "space_dashboard", publicPlants: "grass",
  publicAnalysis: "insights", publicAlerts: "notifications_active", publicHistory: "history",
  publicMaintenance: "build", publicNode: "grass", publicNodeAi: "insights",
  publicNodeConfig: "tune", publicNodeHistory: "history"
};
const entries = ctx.settings.entries.map(([id, label]) => {
  const routeParts = [{id: root, params: {}}];
  if (id !== root) routeParts.push({id, params: nodeView ? parameters : {}});
  return '<a href="' + route(routeParts) + '" ' + (id === state ? 'aria-current="page"' : '') + '>' +
    icon(symbols[id]) + '<span>' + escape(label) + '</span></a>';
}).join("");
const systemPath = ctx.settings.spSystemUrl || location.pathname;
const showBack = nodeView || (publicView && ctx.settings.spSystemUrl);
const back = publicView ? route([{id: "public", params: {}}], systemPath) : escape(systemPath);
const navigation = (showBack ? '<a class="sp-nav-back" href="' + back + '">' +
  icon("arrow_back") + '<span>Toàn vườn</span></a>' : "") + entries;
return '<nav class="sp-nav' + (nodeView ? " sp-nav-node" : "") +
  '" aria-label="Điều hướng dashboard">' + navigation + '</nav>';
