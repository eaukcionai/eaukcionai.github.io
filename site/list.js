"use strict";

function formatPerM2(value) {
  if (value == null) return null;
  if (value !== 0 && Math.abs(value) < 0.005) return perM2Small.format(value);
  return eur.format(value);
}

function cell(tr, column, content, className) {
  const td = document.createElement("td");
  td.dataset.label = column.label;
  if (className) td.className = className;
  if (content instanceof Node) td.append(content); else td.textContent = content ?? "–";
  tr.append(td);
}

function marked(auctionId, itemNo) {
  return marks.some((pair) => pair[0] === auctionId && pair[1] === itemNo);
}

function predictionLabel(row) {
  const label = document.createElement("span");
  label.className = "prediction";
  label.textContent = chance.format(row.p_bid);
  bindTip(
    label,
    `Tikimybė, kad bus bent vienas statymas: ${chance.format(row.p_bid)}.\n`
      + `Tikimybė, kad bus parduota bent pusantro karto brangiau už pradinę kainą: ${chance.format(row.p_up50)}.`,
    { focusable: false },
  );
  return label;
}

function renderRow(row) {
  const tr = document.createElement("tr");
  const watchCell = document.createElement("td");
  watchCell.dataset.label = "Stebėti";
  const star = document.createElement("button");
  star.type = "button";
  const on = marked(row.auction_id, row.item_no);
  star.setAttribute("aria-pressed", String(on));
  star.setAttribute("aria-label", on ? "Nebestebėti" : "Stebėti");
  star.textContent = on ? "★" : "☆";
  star.addEventListener("click", () => {
    const next = Watch.toggleMark(marks, row.auction_id, row.item_no);
    try {
      localStorage.setItem(Watch.WATCH_KEY, Watch.dumpMarks(next));
    } catch {
      return;
    }
    marks = next;
    render();
  });
  watchCell.append(star);
  tr.append(watchCell);
  const title = document.createElement("span");
  const link = document.createElement("a");
  link.href = row.url;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = row.name;
  const address = document.createElement("span");
  address.className = "sub";
  address.textContent = [row.address, row.number ? `Nr. ${row.number}` : null].filter(Boolean).join(" · ");
  title.append(link, address);
  const statusText = AuctionStats.statusGroup(row.status);
  const status = iconLabel(STATUS_ICONS[statusText], statusText, LIVE_STATUSES.has(row.status) ? "status live" : "status");
  for (const column of shownColumns()) {
    const value = row[column.key];
    if (column.key === "name") cell(tr, column, title, "title");
    else if (column.key === "status") cell(tr, column, status);
    else if (column.key === "kind" && value) cell(tr, column, iconLabel(KIND_ICONS[value], value));
    else if (column.key === "p_bid" && value != null) cell(tr, column, predictionLabel(row), formatOf(column).className);
    else {
      const format = formatOf(column);
      cell(tr, column, value == null ? null : format.text(value), format.className);
    }
  }
  return tr;
}

function predictionTip() {
  return "Modelio spėjimas, ar aukcionas sulauks bent vieno statymo. Rodomas, kol aukcionas nesibaigė ir statymų dar nėra.\n"
    + `Modelis apmokytas ${model.trained_on}, pasibaigusių aukcionų: ${eur.format(model.auctions)}.`;
}

function renderHead() {
  const tr = document.createElement("tr");
  const watchTh = document.createElement("th");
  watchTh.scope = "col";
  watchTh.textContent = "Stebėti";
  tr.append(watchTh);
  for (const column of shownColumns()) {
    const th = document.createElement("th");
    th.scope = "col";
    if (formatOf(column).className) th.className = formatOf(column).className;
    if (sort.key === column.key) th.setAttribute("aria-sort", sort.dir === "asc" ? "ascending" : "descending");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = column.label;
    button.addEventListener("click", () => {
      sort = sort.key === column.key
        ? { key: column.key, dir: sort.dir === "asc" ? "desc" : "asc" }
        : { key: column.key, dir: formatOf(column).firstDir };
      applyOrder();
    });
    if (column.key === "p_bid") bindTip(button, predictionTip(), { focusable: false, toggleOnClick: false });
    th.append(button);
    tr.append(th);
  }
  const thead = document.createElement("thead");
  thead.append(tr);
  return thead;
}

function fillSortSelect() {
  sortSelect.replaceChildren(
    ...shownColumns().flatMap((c) => [new Option(`${c.label} ↑`, `${c.key}.asc`), new Option(`${c.label} ↓`, `${c.key}.desc`)]),
  );
  // Inside the form, but not a filter: the form's handler would save the filters of a shared link.
  sortSelect.addEventListener("input", (event) => event.stopPropagation());
  sortSelect.addEventListener("change", () => {
    const [key, dir] = sortSelect.value.split(".");
    sort = { key, dir };
    applyOrder();
  });
}

function pageWindow(current, count) {
  const keep = new Set([1, count]);
  for (let n = current - 2; n <= current + 2; n++) keep.add(n);
  return [...keep].filter((n) => n >= 1 && n <= count).sort((a, b) => a - b);
}

function pageButton(text, target, { disabled = false, current = false, label }) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.setAttribute("aria-label", label);
  if (current) button.setAttribute("aria-current", "page");
  button.disabled = disabled || current;
  if (!disabled && !current) button.addEventListener("click", () => goTo(target));
  return button;
}

function renderPagers(page, pageCount) {
  for (const nav of pagers) {
    nav.replaceChildren();
    nav.hidden = pageCount < 2;
    if (nav.hidden) continue;
    nav.append(pageButton("Ankstesnis", page - 1, { disabled: page === 1, label: "Ankstesnis puslapis" }));
    let previous = 0;
    for (const n of pageWindow(page, pageCount)) {
      if (n - previous > 1) {
        const gap = document.createElement("span");
        gap.className = "ellipsis";
        gap.textContent = "…";
        gap.setAttribute("aria-hidden", "true");
        nav.append(gap);
      }
      nav.append(pageButton(String(n), n, { current: n === page, label: `Puslapis ${n}` }));
      previous = n;
    }
    nav.append(pageButton("Kitas", page + 1, { disabled: page === pageCount, label: "Kitas puslapis" }));
  }
}

function goTo(next) {
  page = next;
  render();
  if (countEl.getBoundingClientRect().top < 0) countEl.scrollIntoView({ block: "start" });
}

function compareRows(a, b, column, dir) {
  const av = a[column.key];
  const bv = b[column.key];
  if (av == null && bv == null) return 0;
  if (av == null) return 1;
  if (bv == null) return -1;
  const primary = formatOf(column).className === "num" ? av - bv : String(av).localeCompare(String(bv), "lt");
  return dir === "desc" ? -primary : primary;
}

function withOrder(params) {
  params.set("sort", `${sort.key}.${sort.dir}`);
  if (pageSize === DEFAULT_PAGE_SIZE) params.delete("page_size");
  else params.set("page_size", String(pageSize));
  return params;
}

function toParams(f) {
  return new URLSearchParams(Filters.dumpFilters(f, DEFAULT_FILTERS.end_from));
}

function writeHash(f) {
  const hash = withOrder(toParams(f));
  if (page > 1) hash.set("page", String(page));
  if (view === "stats") hash.set("view", "stats");
  if (grain !== "week") hash.set("grain", grain);
  if (placeLevel !== "municipality") hash.set("place", placeLevel);
  // The bare address opens the remembered filters. A bookmark of the default view must stay bare to do that.
  const plain = toParams(DEFAULT_FILTERS);
  plain.set("sort", `${DEFAULT_SORT.key}.${DEFAULT_SORT.dir}`);
  const address = hash.toString() === plain.toString() ? location.pathname + location.search : `#${hash}`;
  history.replaceState(null, "", address);
}

function rememberedParams() {
  try {
    return new URLSearchParams(localStorage.getItem(Filters.FILTERS_KEY) ?? "");
  } catch {
    return new URLSearchParams();
  }
}

function remember(params) {
  try {
    localStorage.setItem(Filters.FILTERS_KEY, withOrder(params).toString());
  } catch {
    // Private browsing or a full store. The page works, it only forgets.
  }
}

function showFirstPage() {
  page = 1;
  if (db) render();
}

function applyFilters() {
  showFirstPage();
  if (db) remember(toParams(readForm()));
}

// Keeps the saved filters, because the ones on screen may come from a link.
function applyOrder() {
  showFirstPage();
  if (db) remember(Filters.chooseSource(rememberedParams(), toParams(DEFAULT_FILTERS)));
}

function render() {
  const watchOnlyButton = document.getElementById("watch-only");
  watchOnlyButton.textContent = `Tik stebimi (${marks.length})`;
  watchOnlyButton.setAttribute("aria-pressed", String(watchOnly));
  sortSelect.value = `${sort.key}.${sort.dir}`;
  pageSizeSelect.value = String(pageSize);
  document.querySelector(".page-size").hidden = view === "stats";
  for (const [id, selected] of [["view-list", view === "list"], ["view-stats", view === "stats"]]) {
    document.getElementById(id).setAttribute("aria-selected", String(selected));
  }
  const f = readForm();
  writeHash(f);
  renderChips(f);
  if (view === "stats" && scope === "recent") renderStatsWaiting();
  else if (view === "stats") renderStats(f);
  else renderList(f);
}

function listIsComplete(f) {
  if (scope === "full") return true;
  if (skipsWindow(f)) return false;
  return coveredFrom != null && Boolean(f.end_from) && f.end_from >= coveredFrom;
}

function listSuffix(f) {
  if (listIsComplete(f)) return "";
  return archiveState === "failed" ? " Viso archyvo atsiųsti nepavyko." : " Visas archyvas dar siunčiamas.";
}

function renderStatsWaiting() {
  hideTip();
  for (const nav of pagers) nav.hidden = true;
  countEl.textContent = archiveState === "failed" ? "Viso archyvo atsiųsti nepavyko." : "Kraunama…";
  const p = document.createElement("p");
  p.className = "empty";
  p.textContent = archiveState === "failed"
    ? "Statistikai reikia viso archyvo, o jo atsiųsti nepavyko."
    : "Statistika bus parodyta, kai bus atsiųstas visas archyvas.";
  results.replaceChildren(p);
}

function renderList(f) {
  const { sql: where, params } = buildWhere(f);
  const total = query(`SELECT count(*) AS n FROM item_rows ${where}`, params)[0].n;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const shownPage = Math.min(page, pageCount);
  // The recent file has fewer pages. Keep the page a link asked for until the full archive is here.
  if (listIsComplete(f) || archiveState === "failed") page = shownPage;
  const offset = (shownPage - 1) * pageSize;
  const column = COLUMNS.find((c) => c.key === sort.key);
  // sql.js has no Lithuanian collation. Dates and numbers stay in SQL. Text sorts in the page.
  const sqlOrder = formatOf(column).sqlOrder;
  const direction = sort.dir === "asc" ? "ASC" : "DESC";
  let rows = query(
    `SELECT * FROM item_rows ${where}`
      + (sqlOrder
        ? ` ORDER BY ${column.sql} IS NULL, ${column.sql} ${direction}, auction_id, item_no LIMIT ? OFFSET ?`
        : ""),
    sqlOrder ? [...params, pageSize, offset] : params,
  );
  if (!sqlOrder) {
    rows.sort((a, b) => compareRows(a, b, column, sort.dir) || a.auction_id - b.auction_id || a.item_no - b.item_no);
    rows = rows.slice(offset, offset + pageSize);
  }
  const shownTo = offset + rows.length;
  const label = shownPage > 1 || shownTo < total ? `Rodoma ${offset + 1}–${shownTo} iš ${total}` : items(total);
  countEl.textContent = label + listSuffix(f);
  renderPagers(shownPage, pageCount);
  if (!rows.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = watchOnly && marks.length === 0
      ? "Nėra stebimų objektų."
      : "Nieko nerasta. Pabandykite plačiau nustatyti filtrus.";
    results.replaceChildren(p);
    return;
  }
  const table = document.createElement("table");
  const tbody = document.createElement("tbody");
  tbody.append(...rows.map(renderRow));
  table.append(renderHead(), tbody);
  results.replaceChildren(table);
}
