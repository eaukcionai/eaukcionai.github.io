"use strict";

function rememberedParams() {
  try {
    return new URLSearchParams(localStorage.getItem(Filters.FILTERS_KEY) ?? "");
  } catch {
    return new URLSearchParams();
  }
}

// The page always writes a sort, also when every filter is cleared.
function holdsFilters(params) {
  return params.has("sort") || Filters.filterEntries(Filters.parseFilters(params, DEFAULT_FILTERS.end_from)).length > 0;
}

function restoreState() {
  const link = new URLSearchParams(location.hash.slice(1));
  const requestedPage = Number(link.get("page"));
  if (Number.isInteger(requestedPage) && requestedPage >= 1) page = requestedPage;
  if (link.get("view") === "stats") view = "stats";
  if (["day", "week", "month"].includes(link.get("grain"))) grain = link.get("grain");
  if (["municipality", "settlement"].includes(link.get("place"))) placeLevel = link.get("place");

  const params = [link, rememberedParams()].find(holdsFilters);
  if (!params) {
    writeForm(DEFAULT_FILTERS);
    return;
  }
  const [key, dir] = (params.get("sort") ?? "").split(".");
  if (COLUMNS.some((c) => c.key === key) && (dir === "asc" || dir === "desc")) sort = { key, dir };
  const requestedSize = Number(params.get("page_size"));
  if (PAGE_SIZES.includes(requestedSize)) pageSize = requestedSize;
  const values = Filters.parseFilters(params, DEFAULT_FILTERS.end_from);
  if (values.status) values.status = AuctionStats.filterGroup(values.status);
  writeForm(values);
}

function loadWatch() {
  try {
    marks = Watch.parseMarks(localStorage.getItem(Watch.WATCH_KEY));
    watchOnly = Watch.parseWatchOnly(localStorage.getItem(Watch.WATCH_ONLY_KEY));
  } catch {
    marks = [];
    watchOnly = false;
  }
}

const RECENT_URL = "auctions-recent.sqlite";
const FULL_URL = "auctions.sqlite";

function fetchBytes(url) {
  // A refresh aborts the request. arrayBuffer resolves only for a whole file, so a cancelled download is never opened and never stored. The next page starts from the recent file again.
  return fetch(url).then((response) => {
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.arrayBuffer();
  });
}

function readCoverage() {
  scope = "full";
  coveredFrom = null;
  try {
    const meta = Object.fromEntries(query("SELECT key, value FROM meta").map((row) => [row.key, row.value]));
    if (meta.scope === "recent") {
      scope = "recent";
      coveredFrom = meta.end_from || null;
    }
  } catch {
    // The full archive has no meta table.
  }
}

function install(buffer) {
  const next = new sqlEngine.Database(new Uint8Array(buffer));
  next.create_function("fold", fold);
  const previous = db;
  db = next;
  itemCountByAuction = null;
  readCoverage();
  archiveState = scope === "recent" ? "loading" : "ready";
  if (previous) previous.close();
}

function showUpdated() {
  const latest = query("SELECT max(last_fetched) AS t FROM auctions")[0].t;
  if (latest) document.getElementById("updated").textContent = `Atnaujinta ${latest.replace("T", " ").replace("Z", " UTC")}`;
}

function showLoadError(error) {
  countEl.textContent = "";
  for (const nav of pagers) nav.hidden = true;
  results.innerHTML = "";
  const p = document.createElement("p");
  p.className = "error";
  p.textContent = `Nepavyko įkelti duomenų: ${error.message}`;
  results.append(p);
}

async function loadFull(generation) {
  try {
    const buffer = await fetchBytes(FULL_URL);
    if (generation !== loadGeneration) return;
    const values = readForm();
    install(buffer);
    fillSelects();
    writeForm(values);
    showUpdated();
    render();
  } catch (error) {
    if (generation !== loadGeneration) return;
    archiveState = "failed";
    if (db) render();
  }
}

async function main() {
  const generation = ++loadGeneration;
  loadWatch();
  try {
    sqlEngine = await initSqlJs({ locateFile: (file) => SQL_JS_DIR + file });
    let buffer;
    try {
      buffer = await fetchBytes(RECENT_URL);
    } catch {
      buffer = await fetchBytes(FULL_URL);
    }
    if (generation !== loadGeneration) return;
    install(buffer);
    fillSelects();
    fillSortSelect();
    restoreState();
    showUpdated();
    render();
    if (scope === "recent") await loadFull(generation);
  } catch (error) {
    if (generation !== loadGeneration) return;
    showLoadError(error);
  }
}

let debounce;
form.addEventListener("input", () => {
  clearTimeout(debounce);
  debounce = setTimeout(applyChange, 150);
});
pageSizeSelect.addEventListener("change", () => {
  pageSize = Number(pageSizeSelect.value);
  applyChange();
});
document.getElementById("reset").addEventListener("click", () => {
  writeForm(DEFAULT_FILTERS);
  sort = { key: "end_date", dir: "desc" };
  grain = "week";
  placeLevel = "municipality";
  applyChange();
});
document.getElementById("view-list").addEventListener("click", () => {
  view = "list";
  if (db) render();
});
document.getElementById("view-stats").addEventListener("click", () => {
  view = "stats";
  if (db) render();
});
document.getElementById("watch-only").addEventListener("click", () => {
  const next = !watchOnly;
  try {
    if (next) localStorage.setItem(Watch.WATCH_ONLY_KEY, "1");
    else localStorage.removeItem(Watch.WATCH_ONLY_KEY);
  } catch {
    return;
  }
  watchOnly = next;
  page = 1;
  render();
});
window.addEventListener("storage", (event) => {
  if (event.key !== Watch.WATCH_KEY && event.key !== Watch.WATCH_ONLY_KEY) return;
  loadWatch();
  if (db) render();
});
if (matchMedia("(max-width: 760px)").matches) document.getElementById("more").open = false;
main();
