"use strict";

function restoreState() {
  const link = new URLSearchParams(location.hash.slice(1));
  const requestedPage = Number(link.get("page"));
  if (Number.isInteger(requestedPage) && requestedPage >= 1) page = requestedPage;
  if (link.get("view") === "stats") view = "stats";
  if (["day", "week", "month"].includes(link.get("grain"))) grain = link.get("grain");
  if (["municipality", "settlement"].includes(link.get("place"))) placeLevel = link.get("place");

  const params = Filters.chooseSource(link, rememberedParams());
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

const IMPORTED_KEY = "eaukcionai.imported";

// A browser keeps marks and filters per address, so the page at the old address sends them along on every visit.
// They are taken once. Taken again, they would bring back a mark the visitor has since removed here.
function importFromOldAddress() {
  const link = new URLSearchParams(location.hash.slice(1));
  const oldMarks = link.get("old_watch");
  const oldFilters = link.get("old_filters");
  if (oldMarks === null && oldFilters === null) return;
  try {
    if (localStorage.getItem(IMPORTED_KEY) === null) {
      if (oldMarks) localStorage.setItem(Watch.WATCH_KEY, Watch.dumpMarks(Watch.mergeMarks(localStorage.getItem(Watch.WATCH_KEY), oldMarks)));
      if (oldFilters && localStorage.getItem(Filters.FILTERS_KEY) === null) localStorage.setItem(Filters.FILTERS_KEY, oldFilters);
      localStorage.setItem(IMPORTED_KEY, "1");
    }
  } catch (error) {
    console.warn("marks and filters not saved:", error);
  }
  link.delete("old_watch");
  link.delete("old_filters");
  const rest = link.toString();
  history.replaceState(null, "", rest ? `#${rest}` : location.pathname + location.search);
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
const MODEL_URL = "model.json";
const MODEL_WAIT_MS = 10_000;

// GitHub Pages lets a browser reuse a file for 10 minutes without asking, and a forced reload skips files a script loads.
// "no-cache" asks every time and downloads only what has changed.
const FRESH = { cache: "no-cache" };

function fetchBytes(url) {
  // A refresh aborts the request. arrayBuffer resolves only for a whole file, so a cancelled download is never opened and never stored. The next page starts from the recent file again.
  return fetch(url, FRESH).then((response) => {
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.arrayBuffer();
  });
}

// The page works without predictions, so a missing model only leaves the column out.
async function loadModel() {
  try {
    const response = await fetch(MODEL_URL, { ...FRESH, signal: AbortSignal.timeout(MODEL_WAIT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    console.warn("no predictions:", error);
    return null;
  }
}

function addPredictions() {
  try {
    if (model && model.features_version !== archiveMeta().features_version) throw new Error("the model was trained on other features");
    const predictions = model ? query("SELECT * FROM features").map((row) => ({ id: row.auction_id, ...Predict.predict(model, row) })) : [];
    db.run("BEGIN");
    for (const { id, p_bid, p_up50 } of predictions) db.run("INSERT INTO predictions VALUES (?, ?, ?)", [id, p_bid, p_up50]);
    db.run("COMMIT");
  } catch (error) {
    console.warn("no predictions:", error);
    model = null;
  }
  if (!model && sort.key === "p_bid") sort = DEFAULT_SORT;
  fillSortSelect();
}

function archiveMeta() {
  return Object.fromEntries(query("SELECT key, value FROM meta").map((row) => [row.key, row.value]));
}

function readCoverage() {
  const meta = archiveMeta();
  scope = meta.scope === "recent" ? "recent" : "full";
  coveredFrom = meta.end_from || null;
}

function install(buffer) {
  const next = new sqlEngine.Database(new Uint8Array(buffer));
  next.create_function("fold", fold);
  const previous = db;
  db = next;
  itemCountByAuction = null;
  db.run("CREATE TABLE predictions (auction_id INTEGER PRIMARY KEY, p_bid REAL, p_up50 REAL)");
  // Hides the archive's own view, so filtering and sorting see the predictions as two more columns.
  db.run(
    "CREATE TEMP VIEW item_rows AS SELECT r.*, p.p_bid, p.p_up50"
      + " FROM main.item_rows r LEFT JOIN predictions p ON p.auction_id = r.auction_id",
  );
  addPredictions();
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
  importFromOldAddress();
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
    restoreState();
    showUpdated();
    // Starts after the recent file has arrived, so the first list never shares its connection with the model.
    const predicted = loadModel().then((loaded) => {
      model = loaded;
      addPredictions();
    });
    if (sort.key === "p_bid") await predicted;
    else predicted.then(render);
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
  debounce = setTimeout(applyFilters, 150);
});
// Inside the form, but not a filter: the form's handler would save the filters of a shared link.
sortSelect.addEventListener("input", (event) => event.stopPropagation());
sortSelect.addEventListener("change", () => {
  const [key, dir] = sortSelect.value.split(".");
  sort = { key, dir };
  applyOrder();
});
pageSizeSelect.addEventListener("change", () => {
  pageSize = Number(pageSizeSelect.value);
  applyOrder();
});
document.getElementById("reset").addEventListener("click", () => {
  writeForm(DEFAULT_FILTERS);
  sort = DEFAULT_SORT;
  grain = "week";
  placeLevel = "municipality";
  applyFilters();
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
// A link pasted into an open tab changes only the hash. The page's own updates do not fire this event.
window.addEventListener("hashchange", () => location.reload());
window.addEventListener("storage", (event) => {
  if (event.key !== Watch.WATCH_KEY && event.key !== Watch.WATCH_ONLY_KEY) return;
  loadWatch();
  if (db) render();
});
if (matchMedia("(max-width: 760px)").matches) document.getElementById("more").open = false;
main();
