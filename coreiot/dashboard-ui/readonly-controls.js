return '<div class="sp-readonly-controls" role="group" aria-label="Thao tác SmartPlant · Chỉ xem">' +
  ctx.settings.controls.map(([symbol, label]) =>
    '<button type="button" disabled aria-label="' + escape(label) + ' · Chỉ xem">' + icon(symbol) +
    '<span>' + escape(label) + '</span><span class="sp-readonly-label">' + icon("lock") +
    'Chỉ xem</span></button>').join("") + '</div>';
