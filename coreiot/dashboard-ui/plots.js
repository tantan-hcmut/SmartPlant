const roster = route([{id: "default", params: {}}, {id: "plants", params: {}}]);

const VISIBLE_POTS = 4;
const COMPACT_POTS = 2;
const positions = rows.map(row => ({row, location:positionOf(row)}));
positions.sort((a, b) => {
  if (!a.location || !b.location) return Number(!a.location) - Number(!b.location);
  return a.location.zone.localeCompare(b.location.zone, "vi") ||
    a.location.bed - b.location.bed || a.location.slot - b.location.slot;
});
const pots = positions.slice(0, VISIBLE_POTS).map(({row, location}, index) => {
  const [tone, symbol, label] = status(row);
  const href = nodeLink(row, undefined, ctx.settings.nodeDashboardPath);
  const place = location ? escape(location.zone) + " · Luống " + location.bed + " · Ô " + location.slot :
    (isPublic ? "" : "Chưa xếp vị trí");
  const inner = '<span class="sp-pot-glyph">' + icon("grass") + '</span><span class="sp-pot-caption">' +
    (place ? '<span class="sp-pot-place">' + place + '</span>' : '') + '<span class="sp-pot-label"><b>' +
    identity(row) + '</b><span class="sp-pot-state sp-' + tone + '">' + icon(symbol) + label + '</span></span></span>';
  const className = "sp-map-pot" + (index >= COMPACT_POTS ? " sp-map-extra" : "");
  return href ? '<a class="' + className + '" href="' + href + '">' + inner + '</a>' :
    '<div class="' + className + '">' + inner + '</div>';
}).join("");
const moreInTable = limit => '+' + (positions.length - limit) + ' chậu trong bảng bên dưới';
const more = !isPublic || positions.length <= COMPACT_POTS ? '' :
  (positions.length > VISIBLE_POTS ? '<span class="sp-map-more-full">' + moreInTable(VISIBLE_POTS) + '</span>' : '') +
  '<span class="sp-map-more-compact">' + moreInTable(COMPACT_POTS) + '</span>';
return '<section class="sp-shell sp-garden"><div class="sp-garden-map"><div class="sp-map-heading"><h3>' +
  (isPublic ? "Chậu được chia sẻ" : "Sơ đồ khu trồng") + '</h3>' + more +
  (!isPublic ? '<a class="sp-garden-roster" href="' + roster + '">Danh sách chậu ' + icon("arrow_forward") + '</a>' : '') +
  '</div>' + (pots ? '<div class="sp-map-pots">' + pots + '</div>' : '<p class="sp-empty">Chưa có chậu.</p>') +
  '</div></section>';
