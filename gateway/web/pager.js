export function pager(id, render, pageSize = 15) {
  const panel = document.getElementById(id);
  const [previous, next] = panel.querySelectorAll("button");
  const position = panel.querySelector("span");
  let rows = [], page = 0, key;

  function draw() {
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    page = Math.min(page, pages - 1);
    panel.hidden = pages === 1;
    previous.disabled = page === 0;
    next.disabled = page >= pages - 1;
    position.textContent = `Trang ${page + 1} / ${pages}`;
    render(rows.slice(page * pageSize, (page + 1) * pageSize));
  }

  previous.onclick = () => { if (page > 0) { page--; draw(); } };
  next.onclick = () => { if (!next.disabled) { page++; draw(); } };
  return (data, filter) => {
    if (key !== filter) page = 0;
    key = filter;
    rows = data;
    draw();
  };
}
