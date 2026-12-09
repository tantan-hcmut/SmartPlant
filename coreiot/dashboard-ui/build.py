"""Refresh the HTML widgets and presentation of the two importable dashboards."""

from copy import deepcopy
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

HERE = Path(__file__).resolve().parent
STYLE = (HERE / "dashboard.css").read_text(encoding="utf-8")
COMMON = (HERE / "common.js").read_text(encoding="utf-8")
HOUR_MS = 3_600_000
QUARTER_HOUR_MS = HOUR_MS // 4
HISTORY_MS = 7 * 24 * HOUR_MS
DHT20_MIN_C = -40
DHT20_MAX_C = 80
DHT20_TICK_C = 20
HUMIDITY_TICK_PERCENT = 20
THEME = "#eef3ed"
OUTLINE = "#d7e2d8"
TITLE_RENAMES = {"Giám sát tưới tự động": "Kết quả AI theo chậu"}
PUMP_ACTIONS = {"Tưới toàn vườn": "start", "Dừng toàn vườn": "stop", "Điều khiển bơm": "toggle"}
DATA_COLORS = {
    "soil": "#20825d", "forecast": "#7652a8", "humidity": "#2678a6", "temperature": "#ba603b",
}
CHART_TITLES = {
    "Độ ẩm đất theo chậu": ("grass", "#1f7559"),
    "Độ ẩm không khí từng chậu": ("air", "#226a8e"),
    "Nhiệt độ từng chậu": ("thermostat", "#a34f36"),
    "Hoạt động bơm theo chậu": ("water_drop", "#226a8e"),
    "Lịch sử bơm": ("water_drop", "#226a8e"),
    "Các lần bơm đổi trạng thái": ("water_drop", "#226a8e"),
    "Điểm bất thường của chậu": ("insights", "#714891"),
    "Chậu cần kiểm tra theo thời gian": ("warning", "#89501e"),
    "Kết nối và vận hành": ("sensors", "#35685d"),
    "Trực tuyến và đang tưới": ("sensors", "#35685d"),
    "Diễn biến số đo và dự báo": ("insights", "#366a54"),
    "Lịch sử số đo và dự báo": ("timeline", "#366a54"),
    "Lượt bật bơm": ("water_drop", "#226a8e"),
    "Trạng thái bơm": ("power_settings_new", "#226a8e"),
}
TABLE_CSS = """
.mat-mdc-header-cell { font-size: 14px; font-weight: 650; color: #304d40; background: #f2f7f2; }
.mat-mdc-cell { font-size: 15px !important; line-height: 1.4; color: #233b32; }
.mat-mdc-row:nth-child(even) { background-color: #f8faf7; }
.mat-mdc-row.tb-pointer:hover { background-color: #e7f2e9; }
""".strip()
ALARM_TABLE_CSS = """
.sp-alarm-kind { color: #175b67; font-weight: 650; }
@media (min-width: 1100px) {
  .mat-column-actions { flex: 0 0 150px; width: 150px; }
  .mat-mdc-cell:has(.sp-alarm-kind) { min-width: 162px; }
}
""".strip()
ALARM_TYPE_LABEL = (HERE / "alarm-label.js").read_text(encoding="utf-8")
ALARM_KINDS = ("Dry soil", "Connection lost", "OTA failure", "Sensor fault", "AI anomaly")
ALARM_SEVERITIES = ("CRITICAL", "MAJOR", "MINOR", "WARNING", "INDETERMINATE")
ALARM_EVENT_KEYS = tuple(
    "publicAlarm" + "".join(word.capitalize() for word in kind.split()) + status
    for kind in ALARM_KINDS for status in ("Open", "Closed")
)
ALARM_PROTOCOL = "\n".join(f"const {key} = {json.dumps(value)};" for key, value in (
    ("spAlarmKinds", ALARM_KINDS), ("spAlarmSeverities", ALARM_SEVERITIES), ("spAlarmEventKeys", ALARM_EVENT_KEYS),
))
TABLE_ICONS = {
    "Chậu trong vườn": "grass", "Danh sách chậu": "grass", "Các chậu được chia sẻ": "grass",
    "Cập nhật firmware": "system_update_alt", "Phân tích bất thường gần nhất": "fact_check",
    "Kết quả AI theo chậu": "fact_check", "Cảnh báo đã đóng": "task_alt",
}
ANALYSIS_LABEL = (
    'return ({normal:"Bình thường", anomaly:"Bất thường", unscored:"Không chấm"})[String(value)] ?? "—";'
)
ANALYSIS_STATUS_LABEL = (
    'return ({scored:"Đã phân tích", invalid_current_reading:"Số đo không hợp lệ", '
    'watering_or_soaking:"Bỏ qua khoảng tưới hoặc chờ ngấm", '
    'insufficient_bucket_samples:"Đang thu thập mẫu", invalid_reference_reading:"Thiếu mẫu đối chiếu"})'
    '[String(value)] ?? "—";'
)
OTA_STATUS_LABEL = (
    'return ({QUEUED:"Đang chờ", SKIPPED:"Đã bỏ qua", DOWNLOADING:"Đang tải gói", '
    'VERIFIED:"Đã xác minh gói", UPDATING:"Đang nạp", VERIFYING:"Đang kiểm tra ảnh", RESTARTING:"Chờ board xác nhận", '
    'UPDATED:"Đã xác minh", UNCONFIRMED:"Chưa xác minh", REJECTED:"Không thể bắt đầu", '
    'FAILED:"Thất bại"})[String(value)] ?? "—";'
)
OTA_SOURCE_LABEL = 'return ({board:"Web board", gateway:"Gateway", coreiot:"Core IoT"})[String(value)] ?? "—";'
WINDOW_LABEL = (
    'const ms = Number(value); return ms > 0 ? new Date(ms).toLocaleString("vi-VN",'
    '{day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit", timeZone:"Asia/Ho_Chi_Minh"}) : "—";'
)
POSITION_LABEL = (
    'try { const p = typeof value === "string" ? JSON.parse(value) : value; '
    'return p ? String(p.zone).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'
    '\'"\':"&quot;"})[c]) + " · L" + Number(p.bed) + " · Ô" + Number(p.slot) : "—"; } catch { return "—"; }'
)


def html_widget(widget, script):
    settings = widget["config"]["settings"]
    settings.update(
        useMarkdownTextFunction=True,
        markdownTextFunction=COMMON + "\n" + (HERE / f"{script}.js").read_text(encoding="utf-8"),
        markdownCss=STYLE,
        applyDefaultMarkdownStyle=False,
    )
    widget["config"].update(padding="0px", backgroundColor="transparent", dropShadow=False)


def dialog_assets(script, prefix=""):
    shared = (HERE / "device-actions.js").read_text(encoding="utf-8") if script in {"ota", "pump", "forecast", "plant-admin", "publish-alarms"} else ""
    if script in {"plant-admin", "publish-alarms"}:
        shared += "\n" + (HERE / "public-view.js").read_text(encoding="utf-8")
    if script == "publish-alarms":
        event = (HERE / "publish-alarm-event.js").read_text(encoding="utf-8")
        shared += "\n" + ALARM_PROTOCOL + "\nconst alarmEventScript = " + json.dumps(
            ALARM_PROTOCOL.replace("const ", "var ") + "\n" + event
        ) + ";\n"
    return {
        "customFunction": prefix + shared + "\n" + (HERE / f"{script}.js").read_text(encoding="utf-8"),
        "customHtml": (HERE / f"{script}.html").read_text(encoding="utf-8"),
        "customCss": (HERE / "dialog.css").read_text(encoding="utf-8"),
    }


def dialog_action(config, script, prefix=""):
    for action in config["actions"]["click"]:
        action.update(name=config["title"], **dialog_assets(script, prefix))


def plant_action(action, label, icon):
    return {
        "id": str(uuid5(NAMESPACE_URL, "smartplant/device-management/" + action)),
        "type": "customPretty", "name": label, "icon": icon, "customResources": [],
        **dialog_assets("plant-admin", f"const plantAction = {json.dumps(action)};\n"),
    }


def plant_management(widgets, table_id, button_template):
    table = widgets[table_id]["config"]
    name = table["settings"].setdefault("gatewayDeviceName", "SmartPlant Gateway")
    row_actions = table["actions"]["actionCellButton"]
    actions = [
        plant_action("edit", "Sửa vị trí", "edit"),
        plant_action("delete", "Xóa thiết bị", "delete_outline"),
        {"id": str(uuid5(NAMESPACE_URL, "smartplant/publish-alarms")),
         "type": "customPretty", "name": "Đồng bộ cảnh báo công khai", "icon": "sync",
         "customResources": [], **dialog_assets("publish-alarms")},
    ]
    managed = {action["id"] for action in actions}
    row_actions[:] = [action for action in row_actions if action["id"] not in managed] + actions

    button_id = str(uuid5(NAMESPACE_URL, "smartplant/dashboard/add-plant"))
    button = deepcopy(widgets[button_template])
    button["id"] = button_id
    config = button["config"]
    config["title"] = "Thêm chậu"
    config["settings"].update(gatewayDeviceName=name)
    config["settings"]["appearance"].update(label="Thêm chậu", icon="add")
    config["actions"] = {"click": [plant_action("add", "Thêm chậu", "add")]}
    widgets[button_id] = button
    return button_id


def add_keys(widget, *names):
    keys = widget["config"]["datasources"][0]["dataKeys"]
    present = {key["name"] for key in keys}
    keys.extend({"name": name, "label": name, "type": "timeseries", "settings": {}}
                for name in names if name not in present)


def add_connectivity(widget):
    add_keys(widget, "node_last_seen")
    keys = widget["config"]["datasources"][0]["dataKeys"]
    if not any(key["name"] == "active" for key in keys):
        keys.append({"name": "active", "label": "active", "type": "attribute", "settings": {}})


def find(pieces, state_layout, title):
    return next(key for key in state_layout["widgets"] if pieces[key]["config"]["title"] == title)


def grid(layout, positions):
    original = layout["widgets"]
    layout["widgets"] = {
        widget_id: original.get(widget_id, {}) | {
            "row": row, "col": col, "sizeX": width, "sizeY": height,
            "mobileHeight": mobile_height, "mobileOrder": order,
        }
        for order, (widget_id, row, col, width, height, mobile_height) in enumerate(positions)
    }


PUBLIC_GARDEN_TABS = (
    ("public", "Tổng quan"), ("publicPlants", "Chậu"), ("publicAnalysis", "Phân tích AI"),
    ("publicAlerts", "Cảnh báo"), ("publicHistory", "Lịch sử"), ("publicMaintenance", "Bảo trì"),
)
PUBLIC_NODE_TABS = (
    ("publicNode", "Tổng quan chậu"), ("publicNodeAi", "AI & tưới"),
    ("publicNodeConfig", "Cấu hình & OTA"), ("publicNodeHistory", "Lịch sử chậu"),
)
PUBLIC_SERIES = {
    "temperature", "humidity", "soil", "forecast", "online", "mode", "pump", "gardenPosition",
    "dht_valid", "soil_valid", "soilStatus", "soil_alarm", "forecast_valid", "node_last_seen",
    "aiPaused", "aiStatus", "aiResult", "aiWindowEndedAt", "anomalyScore", "anomalyThreshold",
    "dryThreshold", "wetThreshold", "waterTrigger", "phase", "pumpActive", "event_pump_level",
    "version", "ota_state", "ota_slot", "ota_source", "publicAlarmArchive", *ALARM_EVENT_KEYS,
}


def add_public_states(cfg, layouts, is_garden):
    widgets = cfg["widgets"]
    shared = next(key for key, alias in cfg["entityAliases"].items()
                  if alias["filter"]["type"] == "entityViewType")
    nav_template = find(widgets, layouts["node"], "Điều hướng")
    public_scene = find(widgets, layouts["publicNode"], "Trạng thái node hiện tại")
    system_path = widgets[public_scene]["config"]["settings"].get("spSystemUrl")

    def clone(state, title, alias=None, new_title=None):
        source = find(widgets, layouts[state], title)
        widget_id = str(uuid5(NAMESPACE_URL, f"smartplant/dashboard/public/{state}/{source}"))
        widget = deepcopy(widgets[source])
        widget["id"] = widget_id
        config = widget["config"]
        if new_title is not None:
            config["title"] = new_title
        config["actions"] = {}
        for data_source in [*config.get("datasources", []), config.get("alarmSource")]:
            if data_source is not None:
                if alias is not None:
                    data_source["entityAliasId"] = alias
                if widget["typeFullFqn"] != "system.alarm_widgets.alarms_table":
                    data_source["dataKeys"] = [
                        key for key in data_source.get("dataKeys", [])
                        if key["type"] == "timeseries" and key["name"] in PUBLIC_SERIES
                    ]
        if widget["typeFullFqn"] == "system.alarm_widgets.alarms_table":
            config["searchPropagatedAlarms"] = True
            config["alarmFilterConfig"]["searchPropagatedAlarms"] = True
            config["settings"].update(allowAcknowledgment=False, allowClear=False,
                                      allowAssign=False, allowAlarmDetails=False)
        widgets[widget_id] = widget
        return widget_id

    def nav(state, entries, back=None):
        widget_id = str(uuid5(NAMESPACE_URL, f"smartplant/dashboard/public-nav/{state}"))
        widget = deepcopy(widgets[nav_template])
        widget["id"] = widget_id
        widget["config"]["settings"].update(current=state, entries=entries,
                                             spSystemUrl=back, spPublicNavigation=True)
        html_widget(widget, "navigation")
        widgets[widget_id] = widget
        return widget_id

    def add_state(state, name, entries, content, back=None):
        if state not in layouts:
            layout = deepcopy(layouts["public"])
            layout["widgets"] = {}
            cfg["states"][state] = {"name": name, "root": False, "layouts": {"main": layout}}
            layouts[state] = layout
        grid(layouts[state], [(nav(state, entries, back), 0, 0, 24, 1, 2),
                              *((key, row + 1, col, width, height, mobile)
                                for key, row, col, width, height, mobile in content)])

    def existing_content(state):
        return [(key, pos["row"], pos["col"], pos["sizeX"], pos["sizeY"], pos["mobileHeight"])
                for key, pos in layouts[state]["widgets"].items()
                if widgets[key]["config"]["title"] != "Điều hướng"]

    def with_readonly_controls(state, content, row, controls):
        key = str(uuid5(NAMESPACE_URL, f"smartplant/dashboard/read-only/{state}"))
        widget = deepcopy(widgets[nav_template])
        widget["id"] = key
        widget["config"].update(title="Thao tác chỉ xem", showTitle=False, datasources=[], actions={},
                                settings={"controls": controls})
        html_widget(widget, "readonly-controls")
        widgets[key] = widget
        return sorted(
            [(key, row, 0, 24, 1, len(controls) + 1),
             *((item, y + int(y >= row), col, width, height, mobile)
               for item, y, col, width, height, mobile in content)],
            key=lambda pos: (pos[1], pos[2]),
        )

    def public_alarms(state, template, closed):
        title = "Cảnh báo đã đóng" if closed else "Cảnh báo đang mở"
        key = visual_widget(widgets, f"{state}-{'closed' if closed else 'open'}", template, "", title,
                            ("publicAlarmArchive", *ALARM_EVENT_KEYS), script="public-alarms")
        config = widgets[key]["config"]
        config["actions"] = {}
        config["settings"].update(spAlarmClosed=closed, spAlarmEventKeys=ALARM_EVENT_KEYS)
        pick_columns(config, "publicAlarmArchive", *ALARM_EVENT_KEYS)
        return key

    if is_garden:
        plots = find(widgets, layouts["public"], "Sơ đồ chậu công khai")
        widgets[plots]["config"]["settings"].pop("nodeDashboardPath", None)
        overview = with_readonly_controls("public", existing_content("public"), 9, (
            ("water_drop", "Tưới toàn vườn"), ("water_drop", "Dừng toàn vườn"),
        ))
        add_state("public", "Toàn vườn", PUBLIC_GARDEN_TABS, overview)
        roster = find(widgets, layouts["public"], "Các chậu được chia sẻ")
        add_state("publicPlants", "Chậu", PUBLIC_GARDEN_TABS,
                  [(plots, 0, 0, 24, 3, 3), (roster, 3, 0, 24, 6, 6)])
        ai = clone("analysis", "Kết quả AI theo chậu", shared)
        risk = clone("analysis", "Nguy cơ khô trong 60 phút", shared)
        add_state("publicAnalysis", "Phân tích AI", PUBLIC_GARDEN_TABS, [
            (ai, 0, 0, 24, 5, 5), (risk, 5, 0, 24, 5, 5),
        ])
        template = find(widgets, layouts["public"], "Vườn SmartPlant")
        active = public_alarms("publicAlerts", template, False)
        closed = public_alarms("publicAlerts", template, True)
        add_state("publicAlerts", "Cảnh báo", PUBLIC_GARDEN_TABS, [
            (active, 0, 0, 24, 6, 7), (closed, 6, 0, 24, 7, 8),
        ])
        history_charts = [clone("history", title, shared) for title in (
            "Độ ẩm đất theo chậu", "Nhiệt độ từng chậu", "Độ ẩm không khí từng chậu", "Lịch sử bơm",
        )]
        add_state("publicHistory", "Lịch sử", PUBLIC_GARDEN_TABS, [
            (key, index // 2 * 6, index % 2 * 12, 12, 6, 6)
            for index, key in enumerate(history_charts)
        ])
        ota_status = clone("maintenance", "Trạng thái cập nhật", shared)
        ota_table = clone("maintenance", "Cập nhật firmware", shared, "Trạng thái firmware")
        maintenance = with_readonly_controls("publicMaintenance", [
            (ota_status, 0, 0, 24, 2, 3), (ota_table, 2, 0, 24, 5, 5),
        ], 2, (("system_update_alt", "Chọn gói OTA"),))
        add_state("publicMaintenance", "Bảo trì", PUBLIC_GARDEN_TABS, maintenance)
    else:
        roster = find(widgets, layouts["public"], "Các chậu được chia sẻ")
        table = deepcopy(widgets[find(widgets, layouts["default"], "Danh sách chậu")])
        table["id"] = roster
        config = table["config"]
        config["title"] = config["settings"]["entitiesTitle"] = "Các chậu được chia sẻ"
        config["datasources"][0]["entityAliasId"] = shared
        for actions in config["actions"].values():
            for action in actions:
                action.update(targetDashboardStateId="publicNode", name="Mở chi tiết chậu")
        widgets[roster] = table
        add_state("public", "Chọn chậu", (("public", "Chậu"),), existing_content("public"), system_path)

    widgets[public_scene]["config"]["settings"]["spPublicNavigation"] = True
    back = None if is_garden else system_path
    node_overview = with_readonly_controls("publicNode", existing_content("publicNode"), 8, (
        ("water_drop", "Điều khiển bơm"), ("tune", "Cấu hình"),
    ))
    add_state("publicNode", "Chi tiết chậu", PUBLIC_NODE_TABS, node_overview, back)
    charts = {
        "publicNodeAi": ("AI & tưới", "nodeAi", ("Dự báo và quy tắc tưới",
                                               "Phân tích bất thường gần nhất", "Điểm bất thường của chậu")),
        "publicNodeConfig": ("Cấu hình & OTA", "nodeConfig", ("Trạng thái cài đặt", "Cập nhật firmware")),
        "publicNodeHistory": ("Lịch sử chậu", "nodeHistory", ("Lịch sử số đo và dự báo",
                                                            "Trạng thái bơm", "Lượt bật bơm")),
    }
    for state, (name, source, titles) in charts.items():
        content = []
        row = 0
        for title in titles:
            key = clone(source, title)
            widget = widgets[key]
            height = 2 if widget["typeFullFqn"] == "system.cards.markdown_card" else 5
            content.append((key, row, 0, 24, height, max(height, 3)))
            row += height
        if state == "publicNodeHistory":
            content.extend((public_alarms(state, public_scene, closed), row + index * 6, 0, 24, 6, 8)
                           for index, closed in enumerate((False, True)))
        if state == "publicNodeConfig":
            content = with_readonly_controls(state, content, 2, (
                ("tune", "Cấu hình"), ("system_update_alt", "Chọn gói OTA"),
            ))
        add_state(state, name, PUBLIC_NODE_TABS, content, back)


def frame(config, icon, color):
    config.update(showTitleIcon=True, titleIcon=icon, iconSize="21px", iconColor=color,
                  titleColor="#203e37", borderRadius="13px", dropShadow=False)
    config.setdefault("titleFont", {}).update(weight="700", size=18, sizeUnit="px")
    config.setdefault("titleStyle", {}).update(fontSize="18px", fontWeight="700")
    config.setdefault("widgetStyle", {}).update(border="1px solid " + OUTLINE)


def style_chart(config):
    icon, color = CHART_TITLES.get(config["title"], ("show_chart", "#35685d"))
    frame(config, icon, color)
    config["enableFullscreen"] = False
    if "timewindowStyle" in config:
        config["timewindowStyle"].update(color="#50675f", displayTypePrefix=False)
    settings = config["settings"]
    settings["legendLabelFont"] = {"family": "Roboto", "size": 14, "sizeUnit": "px", "weight": "500"}
    settings["legendLabelColor"] = "#355044"
    x_axis = settings["xAxis"]
    x_axis.setdefault("tickLabelFont", {}).update(size=13)
    x_axis.update(tickLabelColor="#425e51", splitLinesColor="#edf1eb")
    for font in ("tooltipValueFont", "tooltipDateFont"):
        settings.setdefault(font, {}).update(size=14)
    for order, (axis_id, axis) in enumerate(settings.get("yAxes", {}).items()):
        axis.update(id=axis_id, labelColor="#385248", tickLabelColor="#425e51", splitLinesColor="#e4ebe3")
        axis.setdefault("order", order)
        for font in ("labelFont", "tickLabelFont"):
            axis.setdefault(font, {}).update(size=13)
    for source in config["datasources"]:
        for key in source["dataKeys"]:
            if config["title"] in {"Độ ẩm đất theo chậu", "Nhiệt độ từng chậu",
                                   "Độ ẩm không khí từng chậu"} and "${entityName}" in key["label"]:
                key["label"] = "${entityName}"
                key["settings"]["lineSettings"].update(lineWidth=1.5, showPoints=False)
                settings["tooltipTrigger"] = "item"
            if key["name"] in DATA_COLORS and "${entityName}" not in key["label"]:
                key["color"] = DATA_COLORS[key["name"]]
            if key["name"] == "forecast":
                key["label"] = "Dự báo +60 phút"
                key["settings"]["lineSettings"].update(showPoints=False)
            if key["name"] == "anomalyScore":
                key["settings"]["lineSettings"].update(showLine=True, showPoints=False, lineWidth=1.5)
            if key["name"] == "anomalyThreshold":
                key["settings"]["lineSettings"].update(lineWidth=1, lineType="dashed", step=True, stepType="end")
            if key["name"] == "fleet_attention":
                key["settings"]["lineSettings"].update(step=True, stepType="end", lineWidth=2)
                key["color"] = "#ad6634"
            if key["name"] in {"fleet_online", "fleet_watering"}:
                line = key["settings"]["lineSettings"]
                line.update(step=True, stepType="end", lineWidth=2)
                if key["name"] == "fleet_watering":
                    line["fillAreaSettings"] = {"type": "opacity", "opacity": .18}
    if config["title"] in {"Diễn biến số đo và dự báo", "Lịch sử số đo và dự báo"}:
        settings["yAxes"]["default"].update(label="Độ ẩm (%)", min=0, max=100, interval=HUMIDITY_TICK_PERCENT)
        settings["yAxes"]["airTemperature"].update(min=DHT20_MIN_C, max=DHT20_MAX_C, interval=DHT20_TICK_C)
        config["titleTooltip"] = "Dự báo +60 phút được đặt tại thời điểm board phát dự báo."


def pump_bars(config):
    config["titleTooltip"] = "Số lần bơm chuyển từ tắt sang bật trong mỗi khoảng 15 phút."
    config["useDashboardTimewindow"] = False
    config.update(displayTimewindow=True, enableDataExport=True)
    config["timewindow"] = {
        "selectedTab": 0,
        "realtime": {"realtimeType": 0, "timewindowMs": 6 * HOUR_MS, "interval": QUARTER_HOUR_MS},
        "history": {"historyType": 0, "timewindowMs": 6 * HOUR_MS, "interval": QUARTER_HOUR_MS},
        "aggregation": {"type": "SUM", "limit": 1000},
    }
    chart = config["settings"]
    chart["stack"] = True
    chart["yAxes"]["default"].pop("max", None)
    chart["yAxes"]["default"].update(label="Lượt bật", min=0, decimals=0)
    key = config["datasources"][0]["dataKeys"][0]
    key.update(name="event_pump_level", label="${entityName}" if "${entityName}" in key["label"] else "Bơm",
               color="#2678a6", units="", decimals=0)
    key["settings"] = {
        "yAxisId": "default", "showInLegend": True, "type": "bar",
        "barSettings": {"showBorder": False, "borderWidth": 0, "borderRadius": 4},
    }


def history_window(config):
    for key in ("realtime", "history"):
        config.setdefault(key, {}).update(timewindowMs=HISTORY_MS, interval=QUARTER_HOUR_MS)


def pump_timeline(widgets, template):
    widget_id = str(uuid5(NAMESPACE_URL, "smartplant/dashboard/node-pump-state"))
    widget = deepcopy(widgets[template])
    widget["id"] = widget_id
    config = widget["config"]
    config.update(title="Trạng thái bơm", titleTooltip="Trạng thái được ghi nhận từ board. 0 = tắt, 1 = đang tưới.",
                  useDashboardTimewindow=True, actions={}, noDataDisplayMessage="Chưa có trạng thái bơm trong khoảng đã chọn.")
    config["datasources"][0]["dataKeys"] = [{
        "name": "pumpActive", "type": "timeseries", "label": "Bơm", "color": "#2678a6",
        "units": "", "decimals": 0, "settings": {
            "yAxisId": "default", "showInLegend": True, "type": "line",
            "lineSettings": {"showLine": True, "smooth": False, "lineType": "solid",
                             "lineWidth": 2.5, "step": True, "stepType": "end", "showPoints": False,
                             "fillAreaSettings": {"type": "opacity", "opacity": .16}},
        },
    }]
    settings = config["settings"]
    settings.update(stack=False, showLegend=False, dataZoom=False)
    axis = settings["yAxes"]["default"]
    axis.pop("ticksInterval", None)
    axis.update(label="Trạng thái (0 / 1)", min=0, max=1, interval=1, decimals=0)
    style_chart(config)
    widgets[widget_id] = widget
    return widget_id


def node_anomaly_chart(widgets, template):
    widget_id = str(uuid5(NAMESPACE_URL, "smartplant/dashboard/node-anomaly"))
    widget = deepcopy(widgets[template])
    widget["id"] = widget_id
    config = widget["config"]
    config.update(title="Điểm bất thường của chậu", actions={}, displayTimewindow=True,
                  noDataDisplayMessage="Chưa có cửa sổ AI đã chấm trong khoảng thời gian này.")
    config["datasources"][0]["dataKeys"] = [
        {
            "name": name, "label": label, "type": "timeseries", "color": color, "decimals": 1,
            "settings": {"yAxisId": "default", "showInLegend": True, "type": "line",
                         "lineSettings": {"showLine": True, "smooth": False, "showPoints": False}},
        }
        for name, label, color in (
            ("anomalyScore", "Điểm bất thường", "#7652a8"),
            ("anomalyThreshold", "Ngưỡng phát hiện", "#aa6736"),
        )
    ]
    settings = config["settings"]
    settings["yAxes"] = {"default": deepcopy(settings["yAxes"]["default"])}
    axis = settings["yAxes"]["default"]
    axis.pop("max", None)
    axis.update(label="Điểm AI", units="", min=0, decimals=1)
    settings.update(dataZoom=False, stack=False)
    style_chart(config)
    widgets[widget_id] = widget
    return widget_id


def use_display_key(config, name, label, formatter, order=None):
    keys = config["datasources"][0]["dataKeys"]
    key = next((item for item in keys if item["name"] == name), None)
    if key is None:
        key = {"type": "timeseries", "name": name}
        keys.insert(order, key) if order is not None else keys.append(key)
    key["label"] = label
    key.setdefault("settings", {}).update(useCellContentFunction=True, cellContentFunction=formatter)


def visual_widget(widgets, state, template, view, title, keys=(), script="status"):
    widget_id = str(uuid5(NAMESPACE_URL, "smartplant/dashboard/status/" + state))
    widget = deepcopy(widgets[template])
    widget["id"] = widget_id
    widget["typeFullFqn"] = "system.cards.markdown_card"
    config = widget["config"]
    config.update(title=title, showTitle=False)
    config["settings"].update(statusView=view, statusTitle=title)
    html_widget(widget, script)
    add_keys(widget, *keys)
    widgets[widget_id] = widget
    return widget_id


def disable_unless(config, datasource, key):
    config["datasources"] = [deepcopy(datasource)]
    config["datasources"][0]["dataKeys"] = []
    config["settings"]["disabledState"] = {
        "action": "GET_TIME_SERIES", "defaultValue": True, "getTimeSeries": {"key": key},
        "dataToValue": {"type": "FUNCTION", "compareToValue": True,
                        "dataToValueFunction": 'return String(data) !== "true";'},
    }


def pick_columns(config, *names):
    source = config["datasources"][0]
    existing = {key["name"]: key for key in source["dataKeys"]}
    source["dataKeys"] = [existing[name] for name in names if name in existing]


def refresh(path):
    dashboard = json.loads(path.read_text(encoding="utf-8"))
    cfg = dashboard["configuration"]
    cfg["settings"].update(toolbarAlwaysOpen=True, showDashboardTimewindow=True)
    history_window(cfg["timewindow"])
    widgets = cfg["widgets"]
    layouts = {name: state["layouts"]["main"] for name, state in cfg["states"].items()}
    public_widgets = {key for state, layout in layouts.items() if state.startswith("public") for key in layout["widgets"]}
    node_scene = find(widgets, layouts["node"], "Trạng thái node hiện tại")
    chosen_node = widgets[node_scene]["config"]["datasources"][0]
    system_path = widgets[node_scene]["config"]["settings"].get("spSystemUrl")
    for layout in layouts.values():
        layout["gridSettings"].update(backgroundColor=THEME, margin=10)

    for widget_id, widget in widgets.items():
        config = widget["config"]
        title = TITLE_RENAMES.get(config["title"], config["title"])
        config["title"] = title
        if title == "Điều hướng":
            config["settings"].update(spSystemUrl=system_path)
            html_widget(widget, "navigation")
        elif title == "Chọn chậu để theo dõi":
            html_widget(widget, "status")
            config["settings"].update(statusView="picker", statusTitle=title)
            config["showTitle"] = False
        elif title == "Vườn SmartPlant":
            html_widget(widget, "garden")
            add_keys(widget, "gardenPosition", "temperature", "humidity", "soil")
            settings = config["settings"]
            route = "/dashboard/" if settings["publicView"] else "/dashboards/"
            settings.setdefault("nodeDashboardPath", route + "343cf620-f189-11f1-8f3c-9d5fb269b645")
        elif title == "Trạng thái node hiện tại":
            html_widget(widget, "plant")
            add_keys(widget, "phase", "gardenPosition")
        elif title == "Nguy cơ khô trong 60 phút":
            html_widget(widget, "operations")
            config.update(enableFullscreen=False, titleTooltip="So sánh số đo và dự báo với ngưỡng khô đã cài.")
        elif widget["typeFullFqn"] == "system.time_series_chart":
            style_chart(config)
            if title in {"Hoạt động bơm theo chậu", "Lịch sử bơm", "Các lần bơm đổi trạng thái", "Lượt bật bơm"}:
                if title == "Các lần bơm đổi trạng thái":
                    config["title"] = "Lượt bật bơm"
                pump_bars(config)
        elif widget["typeFullFqn"] == "system.action_button":
            if title in PUMP_ACTIONS:
                dialog_action(config, "pump", f"const pumpAction = {json.dumps(PUMP_ACTIONS[title])};\n")
            elif title == "Cấu hình":
                dialog_action(config, "configure")
            elif title == "Đối chiếu dự báo":
                dialog_action(config, "forecast")
            elif title == "Chọn gói OTA":
                config["settings"].setdefault("gatewayDeviceName", "SmartPlant Gateway")
                fleet = widget_id in layouts.get("maintenance", {}).get("widgets", {})
                dialog_action(config, "ota", f"const singleTarget = {json.dumps(not fleet)};\n")
            appearance = config["settings"]["appearance"]
            appearance["labelFont"].update(size=16, weight="700")
            appearance.update(iconSize=21, borderRadius="11px")
            if title in {"Tưới toàn vườn", "Điều khiển bơm"}:
                appearance.update(type="filled", mainColor="#19543e", backgroundColor="#ffffff", icon="water_drop")
                if title == "Tưới toàn vườn":
                    appearance.update(label="Tưới nhiều chậu")
            elif title == "Dừng toàn vườn":
                appearance.update(type="outlined", mainColor="#903f30", backgroundColor="#fffaf7",
                                  icon="stop_circle", label="Dừng tưới nhiều chậu")
            elif title == "Cài đặt gốc":
                appearance.update(type="outlined", mainColor="#883d33", backgroundColor="#fffaf7", icon="restart_alt")
            elif title == "Chọn gói OTA":
                appearance.update(type="filled", mainColor="#19543e", backgroundColor="#fff")
            elif title == "Xem xét tiếp tục tưới":
                appearance.update(type="outlined", mainColor="#745a9c", backgroundColor="#fff", label="Gỡ tạm dừng do AI")
                disable_unless(config, chosen_node, "aiPaused")
            elif title == "Đối chiếu dự báo":
                appearance.update(type="outlined", mainColor="#745a9c", backgroundColor="#fff", label=title)
            else:
                appearance.update(type="outlined", mainColor="#24584a", backgroundColor="#fff")
        elif title in {"Kết quả AI theo chậu", "Phân tích bất thường gần nhất"}:
            keys = config["datasources"][0]["dataKeys"]
            keys[:] = [item for item in keys if item["name"] not in {"anomaly", "anomalyScore", "anomalyThreshold"}]
            use_display_key(config, "aiResult", "Kết quả", ANALYSIS_LABEL, 1)
            use_display_key(config, "aiWindowEndedAt", "Lúc đánh giá", WINDOW_LABEL, 2)
            use_display_key(config, "aiStatus", "Trạng thái phân tích", ANALYSIS_STATUS_LABEL)
            config["settings"]["entitiesTitle"] = title
            if title == "Phân tích bất thường gần nhất":
                config["settings"].update(displayPagination=False, enableSearch=False, enableSelectColumnDisplay=False)
                for key in keys:
                    if key["name"] == "waterTrigger":
                        key["label"] = "Lý do tưới"
        elif title == "Chậu trong vườn":
            use_display_key(config, "gardenPosition", "Vị trí", POSITION_LABEL, 1)
        if widget["typeFullFqn"] == "system.alarm_widgets.alarms_table":
            frame(config, TABLE_ICONS.get(title, "notifications_active"), "#8a522b")
            config["widgetCss"] = TABLE_CSS + "\n" + ALARM_TABLE_CSS
            for key in config["alarmSource"]["dataKeys"]:
                if key["name"] == "type":
                    key.setdefault("settings", {}).update(useCellContentFunction=True, cellContentFunction=ALARM_TYPE_LABEL)
        if widget["typeFullFqn"] == "system.cards.entities_table":
            frame(config, TABLE_ICONS.get(title, "view_list"), "#356a5c")
            config["widgetCss"] = TABLE_CSS
            if config["settings"].get("entityNameColumnTitle") == "Node":
                config["settings"]["entityNameColumnTitle"] = "Chậu"
            if title == "Cập nhật firmware":
                add_keys(widget, "version")
                use_display_key(config, "ota_state", "Tiến độ OTA", OTA_STATUS_LABEL)
                use_display_key(config, "ota_source", "Bắt đầu từ", OTA_SOURCE_LABEL)
                keys = config["datasources"][0]["dataKeys"]
                version = next(key for key in keys if key["name"] == "version")
                keys.remove(version)
                keys.insert(0, version)
                version["label"] = "Bản đang chạy"
                if config["settings"].get("displayEntityName"):
                    config["settings"]["enableSearch"] = True
        if widget_id not in public_widgets and title in {
            "Vườn SmartPlant", "Trạng thái node hiện tại", "Nguy cơ khô trong 60 phút"
        }:
            add_connectivity(widget)
            if title == "Trạng thái node hiện tại":
                add_keys(widget, "dryThreshold", "wetThreshold")
        if widget["typeFullFqn"] == "system.cards.entities_table" and title in {
            "Chậu trong vườn", "Danh sách chậu", "Các chậu được chia sẻ"
        }:
            keys = config["datasources"][0]["dataKeys"]
            for key in keys:
                if key["name"] in {"online", "pump"}:
                    key["label"] = {"online": "Kết nối ghi nhận", "pump": "Bơm ghi nhận"}[key["name"]]
            if widget_id not in public_widgets:
                use_display_key(config, "node_last_seen", "Cập nhật lần cuối", WINDOW_LABEL)
                use_display_key(config, "gardenPosition", "Vị trí", POSITION_LABEL, 0)
                pick_columns(config, "gardenPosition", "online", "soil", "pump", "node_last_seen")

    if "Vườn SmartPlant" in {w["config"]["title"] for w in widgets.values()}:
        layout = layouts["default"]
        get = lambda title: find(widgets, layout, title)
        plants_template = get("Vườn SmartPlant")
        plant_button_template = get("Tưới toàn vườn")
        watch_widget = visual_widget(widgets, "overview-watch", plants_template, "", "Cần kiểm tra", script="watch")
        plots_widget = visual_widget(widgets, "overview-plots", plants_template, "", "Sơ đồ khu trồng", script="plots")
        fleet_chart = next(key for key, item in widgets.items() if item["config"]["title"] == "Trực tuyến và đang tưới")
        grid(layout, [
            (get("Điều hướng"), 0, 0, 24, 1, 1),
            (plants_template, 1, 0, 24, 6, 6),
            (plots_widget, 7, 0, 24, 3, 3),
            (get("Tưới toàn vườn"), 10, 0, 12, 1, 1),
            (get("Dừng toàn vườn"), 10, 12, 12, 1, 1),
            (watch_widget, 11, 15, 9, 6, 5),
            (get("Độ ẩm đất theo chậu"), 11, 0, 15, 6, 6),
        ])
        layout = layouts["plants"]
        get = lambda title: find(widgets, layout, title)
        overview_id = visual_widget(widgets, "plants", plants_template, "plants", "Tình trạng các chậu")
        table = get("Chậu trong vườn")
        add_plant = plant_management(widgets, table, plant_button_template)
        grid(layout, [
            (get("Điều hướng"), 0, 0, 24, 1, 1),
            (overview_id, 1, 0, 24, 2, 3),
            (add_plant, 3, 0, 7, 1, 1),
            (table, 4, 0, 24, 7, 7),
        ])
        layout = layouts["public"]
        get = lambda title: find(widgets, layout, title)
        public_garden = get("Vườn SmartPlant")
        public_plots = visual_widget(widgets, "public-plots", public_garden, "", "Sơ đồ chậu công khai", script="plots")
        grid(layout, [
            (public_garden, 0, 0, 24, 6, 6),
            (public_plots, 6, 0, 24, 3, 3),
            (get("Độ ẩm đất theo chậu"), 9, 0, 24, 6, 6),
            (get("Các chậu được chia sẻ"), 15, 0, 24, 5, 5),
        ])
        layout = layouts["alerts"]
        get = lambda title: find(widgets, layout, title)
        active_id = get("Cảnh báo toàn vườn")
        closed_id = str(uuid5(NAMESPACE_URL, "smartplant/dashboard/closed-alarms"))
        if closed_id not in widgets:
            closed = deepcopy(widgets[active_id])
            closed["id"] = closed_id
            config = closed["config"]
            config["title"] = "Cảnh báo đã đóng"
            config["alarmFilterConfig"]["statusList"] = ["CLEARED"]
            config["settings"].update(alarmsTitle="Cảnh báo đã đóng", entitiesTitle="Cảnh báo đã đóng",
                                      allowAcknowledgment=False)
            widgets[closed_id] = closed
        grid(layout, [
            (get("Điều hướng"), 0, 0, 24, 1, 1),
            (active_id, 1, 0, 24, 5, 5),
            (closed_id, 6, 0, 24, 5, 5),
            (get("Chậu cần kiểm tra theo thời gian"), 11, 0, 24, 4, 5),
        ])
        layout = layouts["analysis"]
        ai_alarm_id = str(uuid5(NAMESPACE_URL, "smartplant/dashboard/ai-alarms"))
        if ai_alarm_id not in widgets:
            ai_alarms = deepcopy(widgets[active_id])
            ai_alarms["id"] = ai_alarm_id
            alarm_config = ai_alarms["config"]
            alarm_config.update(title="Lịch sử cảnh báo AI",
                                alarmTypeList=["SmartPlant · AI anomaly"])
            alarm_config["alarmFilterConfig"].update(statusList=[], typeList=alarm_config["alarmTypeList"])
            alarm_config["settings"].update(alarmsTitle=alarm_config["title"], entitiesTitle=alarm_config["title"])
            widgets[ai_alarm_id] = ai_alarms
        get = lambda title: find(widgets, layout, title)
        for action in widgets[get("Kết quả AI theo chậu")]["config"]["actions"].values():
            for link in action:
                if link["type"] == "openDashboardState":
                    link.update(targetDashboardStateId="nodeAi", name="Mở phân tích chậu")
        grid(layout, [
            (get("Điều hướng"), 0, 0, 24, 1, 1),
            (get("Kết quả AI theo chậu"), 1, 0, 24, 5, 5),
            (get("Nguy cơ khô trong 60 phút"), 6, 0, 9, 5, 5),
            (ai_alarm_id, 6, 9, 15, 5, 5),
        ])
        layout = layouts["maintenance"]
        get = lambda title: find(widgets, layout, title)
        readiness = visual_widget(widgets, "maintenance", plants_template, "maintenance",
                                  "Trạng thái cập nhật", ("ota_state",))
        grid(layout, [
            (get("Điều hướng"), 0, 0, 24, 1, 1),
            (readiness, 1, 0, 24, 2, 3),
            (get("Chọn gói OTA"), 3, 0, 10, 1, 1),
            (get("Cập nhật firmware"), 4, 0, 24, 6, 6),
        ])
        layout = layouts["history"]
        get = lambda title: find(widgets, layout, title)
        grid(layout, [
            (get("Điều hướng"), 0, 0, 24, 1, 1),
            (get("Độ ẩm đất theo chậu"), 1, 0, 24, 7, 6),
            (get("Nhiệt độ từng chậu"), 8, 0, 12, 6, 5),
            (get("Độ ẩm không khí từng chậu"), 8, 12, 12, 6, 5),
            (get("Lịch sử bơm"), 14, 0, 13, 6, 5),
            (fleet_chart, 14, 13, 11, 6, 5),
        ])

    for state_name in ("node", "publicNode"):
        layout = layouts[state_name]
        get = lambda title: find(widgets, layout, title)
        scene = get("Trạng thái node hiện tại")
        chart = get("Diễn biến số đo và dự báo")
        if state_name == "node":
            grid(layout, [
                (get("Điều hướng"), 0, 0, 24, 1, 1),
                (scene, 1, 0, 24, 8, 8),
                (get("Điều khiển bơm"), 9, 0, 12, 1, 1),
                (get("Cấu hình"), 9, 12, 12, 1, 1),
                (chart, 10, 0, 24, 7, 7),
                (get("Cảnh báo của chậu"), 17, 0, 24, 5, 5),
            ])
        else:
            grid(layout, [(scene, 0, 0, 24, 8, 8), (chart, 8, 0, 24, 7, 7)])

    layout = layouts["nodeAi"]
    get = lambda title: find(widgets, layout, title)
    node_risk = visual_widget(widgets, "nodeAi", node_scene, "nodeAi", "Dự báo và quy tắc tưới")
    node_score = node_anomaly_chart(widgets, find(widgets, layouts["node"], "Diễn biến số đo và dự báo"))
    grid(layout, [
        (get("Điều hướng"), 0, 0, 24, 1, 1),
        (node_risk, 1, 0, 24, 2, 3),
        (get("Đối chiếu dự báo"), 3, 0, 12, 1, 1),
        (get("Xem xét tiếp tục tưới"), 3, 12, 12, 1, 1),
        (get("Phân tích bất thường gần nhất"), 4, 0, 24, 4, 4),
        (node_score, 8, 0, 24, 5, 5),
    ])
    layout = layouts["nodeConfig"]
    get = lambda title: find(widgets, layout, title)
    node_config = visual_widget(widgets, "nodeConfig", node_scene, "nodeConfig",
                                "Trạng thái cài đặt", ("version",))
    widgets[node_config]["config"]["datasources"][0]["dataKeys"].append({
        "name": "configSync", "label": "configSync", "type": "attribute", "settings": {},
    })
    grid(layout, [
        (get("Điều hướng"), 0, 0, 24, 1, 1),
        (node_config, 1, 0, 24, 2, 3),
        (get("Cấu hình"), 3, 0, 12, 1, 1),
        (get("Chọn gói OTA"), 3, 12, 12, 1, 1),
        (get("Cập nhật firmware"), 4, 0, 24, 5, 5),
        (get("Cài đặt gốc"), 9, 16, 8, 1, 1),
    ])
    layout = layouts["nodeHistory"]
    get = lambda title: find(widgets, layout, title)
    timeline = pump_timeline(widgets, get("Lượt bật bơm"))
    grid(layout, [
        (get("Điều hướng"), 0, 0, 24, 1, 1),
        (get("Lịch sử số đo và dự báo"), 1, 0, 24, 7, 7),
        (timeline, 8, 0, 14, 5, 5),
        (get("Lượt bật bơm"), 8, 14, 10, 5, 5),
        (get("Lịch sử cảnh báo"), 13, 0, 24, 5, 5),
    ])
    if path.stem == "dashboard-node":
        for state_name, title in (("default", "Danh sách chậu"), ("public", "Các chậu được chia sẻ")):
            layout = layouts[state_name]
            picker = find(widgets, layout, "Chọn chậu để theo dõi")
            widgets[picker]["config"]["settings"]["spRedirectPublicPicker"] = state_name == "default"
            grid(layout, [
                (picker, 0, 0, 24, 2, 3),
                (find(widgets, layout, title), 2, 0, 24, 6, 6),
            ])
    for layout in layouts.values():
        for widget_id, position in layout["widgets"].items():
            if widgets[widget_id]["config"]["title"] == "Điều hướng":
                position["mobileHeight"] = 2

    for state in ("history", "nodeHistory"):
        if state not in layouts:
            continue
        for widget_id in layouts[state]["widgets"]:
            widget = widgets[widget_id]
            if widget["typeFullFqn"] != "system.time_series_chart":
                continue
            config = widget["config"]
            config["enableDataExport"] = True
            if config["title"] in {"Lịch sử bơm", "Lượt bật bơm"}:
                history_window(config["timewindow"])
                config.setdefault("timewindowStyle", {}).update(displayTypePrefix=True)
            else:
                config["useDashboardTimewindow"] = True

    add_public_states(cfg, layouts, path.stem == "dashboard")
    used = {key for layout in layouts.values() for key in layout["widgets"]}
    cfg["widgets"] = {key: widget for key, widget in widgets.items() if key in used}
    path.write_text(json.dumps(dashboard, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    for export in ("dashboard.json", "dashboard-node.json"):
        refresh(HERE.parent / export)
