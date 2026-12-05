const zoneKey = zone => zone.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi");

export function positionLabel(position) {
  return position ? position.zone + " · Luống " + position.bed + " · Ô " + position.slot : "Chưa xếp vị trí";
}

export function readPosition(form) {
  return {zone: form.elements.zone.value, bed: Number(form.elements.bed.value), slot: Number(form.elements.slot.value)};
}

function setOptions(select, count, selected, disabled) {
  const options = [new Option("Chọn", "")];
  for (let index = 1; index <= count; index++) {
    const option = new Option(String(index), String(index));
    option.disabled = disabled.has(index);
    options.push(option);
  }
  select.replaceChildren(...options);
  select.value = disabled.has(Number(selected)) ? "" : selected;
}

export function updatePositionFields(form, nodes, limits, editing) {
  if (!limits) return;
  const {zone, bed, slot} = form.elements;
  zone.maxLength = limits.zone;
  const zones = [...new Map(nodes.flatMap(({position}) => position ? [[zoneKey(position.zone), position.zone]] : [])).values()]
    .sort((left, right) => left.localeCompare(right, "vi"));
  const suggestions = form.querySelector(".zone-options");
  const zoneSignature = JSON.stringify(zones);
  if (suggestions.dataset.content !== zoneSignature) {
    suggestions.replaceChildren(...zones.map(value => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = value;
      return button;
    }));
    suggestions.dataset.content = zoneSignature;
  }
  const chosenZone = zoneKey(zone.value);
  suggestions.hidden = !zones.length;
  for (const button of suggestions.children) {
    button.setAttribute("aria-pressed", String(zoneKey(button.textContent) === chosenZone));
  }
  const chosenBed = Number(bed.value || bed.dataset.selected);
  const occupied = nodes.filter(node => node.id !== editing && node.position &&
    zoneKey(node.position.zone) === chosenZone && node.position.bed === chosenBed)
    .map(node => node.position.slot);
  const signature = JSON.stringify([chosenZone, chosenBed, occupied, limits]);
  if (form.dataset.positionOptions !== signature) {
    setOptions(bed, limits.bed, bed.value || bed.dataset.selected || "", new Set());
    setOptions(slot, limits.slot, slot.value || slot.dataset.selected || "", new Set(occupied));
    delete bed.dataset.selected;
    delete slot.dataset.selected;
    form.dataset.positionOptions = signature;
  }
  slot.disabled = !chosenZone || !bed.value;
  const hint = form.querySelector(".position-hint");
  hint.textContent = !slot.disabled && occupied.length === limits.slot ? "Luống này đã hết ô trống." : "";
  hint.hidden = !hint.textContent;
}

export function fillPositionFields(form, position) {
  const {zone, bed, slot} = form.elements;
  zone.value = position?.zone || "";
  bed.value = slot.value = "";
  bed.dataset.selected = String(position?.bed || "");
  slot.dataset.selected = String(position?.slot || "");
  delete form.dataset.positionOptions;
}

export function renderPositions(container, nodes, issue) {
  const signature = JSON.stringify(nodes.map(node => [node.id, node.position, node.online, node.state?.pump, issue(node)?.label]));
  if (container.dataset.content === signature) return;
  container.dataset.content = signature;
  const groups = new Map();
  for (const node of nodes) {
    if (!node.position) continue;
    const {zone, bed} = node.position;
    const key = zoneKey(zone);
    if (!groups.has(key)) groups.set(key, {zone, beds: new Map()});
    const beds = groups.get(key).beds;
    if (!beds.has(bed)) beds.set(bed, []);
    beds.get(bed).push(node);
  }
  const sectionNodes = [...groups.values()].sort((a, b) => a.zone.localeCompare(b.zone, "vi")).map(({zone, beds}) => {
    const section = document.createElement("section");
    section.className = "garden-zone";
    const heading = document.createElement("h3");
    heading.textContent = zone;
    const rows = document.createElement("div");
    rows.className = "garden-beds";
    const count = document.createElement("span");
    count.textContent = [...beds.values()].reduce((total, members) => total + members.length, 0) + " chậu";
    const header = document.createElement("header");
    header.append(heading, count);
    section.append(header, rows);
    const lastSlot = Math.max(...[...beds.values()].flat().map(node => node.position.slot));
    for (const [bed, members] of [...beds.entries()].sort(([a], [b]) => a - b)) {
      const bedRow = document.createElement("div");
      bedRow.className = "garden-bed";
      const label = document.createElement("strong");
      label.textContent = "Luống " + bed;
      const track = document.createElement("div");
      track.className = "garden-track";
      const positions = new Map(members.map(node => [node.position.slot, node]));
      for (let slot = 1; slot <= lastSlot; slot++) {
        const node = positions.get(slot);
        const number = document.createElement("span");
        number.className = "garden-slot-number";
        number.textContent = "Ô " + slot;
        if (!node) {
          number.classList.add("garden-slot-empty");
          number.title = "Ô " + slot + " còn trống";
          track.append(number);
          continue;
        }
        const link = document.createElement("a");
        link.href = "#nodes/" + node.id;
        const problem = issue(node);
        link.dataset.status = problem?.kind || (node.state?.pump ? "water" : "online");
        link.title = [problem?.label, node.online && node.state?.pump ? "Đang tưới" : ""].filter(Boolean).join(" · ") || "Trực tuyến";
        link.setAttribute("aria-label", [number.textContent, node.id, link.title].join(" · "));
        link.append(number, document.createTextNode(node.id));
        track.append(link);
      }
      bedRow.append(label, track);
      rows.append(bedRow);
    }
    return section;
  });
  if (!sectionNodes.length) {
    const empty = document.createElement("p");
    empty.className = "quiet";
    empty.textContent = "Chưa xếp chậu vào khu trồng.";
    sectionNodes.push(empty);
  }
  container.replaceChildren(...sectionNodes);
}
