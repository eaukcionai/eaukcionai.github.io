"use strict";
const SQL_JS_DIR = "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.14.2/";
const LIVE_STATUSES = new Set(AuctionStats.ACTIVE_STATUSES);
// Read once. In a tab left open past midnight, the date in the form is still the default window.
const DEFAULT_FILTERS = Filters.defaultFilters();
const DEFAULT_SORT = { key: "end_date", dir: "desc" };
const PAGE_SIZES = [50, 100, 200, 500];
const DEFAULT_PAGE_SIZE = 100;

const COLUMNS = [
  { key: "name", label: "Turtas", sql: "name" },
  { key: "municipality", label: "Savivaldybė", sql: "municipality" },
  { key: "settlement", label: "Vietovė", sql: "settlement" },
  { key: "subtype", label: "Potipis", sql: "subtype" },
  { key: "paskirtis", label: "Paskirtis", sql: "paskirtis" },
  { key: "kind", label: "Rūšis", sql: "kind" },
  { key: "status", label: "Būsena", sql: "status" },
  { key: "starting_price_eur", label: "Pradinė kaina", sql: "starting_price_eur", format: "number" },
  { key: "highest_bid_eur", label: "Didžiausia kaina", sql: "highest_bid_eur", format: "number" },
  { key: "p_bid", label: "Prognozė", sql: "p_bid", format: "chance" },
  { key: "area_m2", label: "Plotas, m²", sql: "area_m2", format: "number" },
  { key: "price_per_m2", label: "Eur/m²", sql: "price_per_m2", format: "perM2" },
  { key: "first_seen", label: "Paskelbta", sql: "first_seen", format: "date" },
  { key: "end_date", label: "Pabaiga", sql: "end_date", format: "date" },
];
const SELECTS = ["name", "paskirtis", "status"];
// One-off titles (a vehicle, a named debt) stay in the search box. "Butas Nr. 2" rolls up into Butas.
const NAME_MIN_COUNT = 30;

const form = document.getElementById("filters");
const results = document.getElementById("results");
const countEl = document.getElementById("count");
const sortSelect = document.getElementById("sort");
const pageSizeSelect = document.getElementById("page-size");
const pagers = [document.getElementById("pager"), document.getElementById("pager-bottom")];
let db;
let model = null;
let sqlEngine;
let loadGeneration = 0;
let scope = "full";
let coveredFrom = null;
let archiveState = "ready";
let sort = DEFAULT_SORT;
let page = 1;
let pageSize = DEFAULT_PAGE_SIZE;
let view = "list";
let grain = "week";
let placeLevel = "municipality";
let itemCountByAuction;
let marks = [];
let watchOnly = false;
const pct = new Intl.NumberFormat("lt-LT", { style: "percent", maximumFractionDigits: 1 });
const chance = new Intl.NumberFormat("lt-LT", { style: "percent", maximumFractionDigits: 0 });

const fold = (s) => (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("lt");
const eur = new Intl.NumberFormat("lt-LT", { maximumFractionDigits: 2 });
const perM2Small = new Intl.NumberFormat("lt-LT", { maximumSignificantDigits: 2 });
const FORMATS = {
  text: { text: (v) => v, firstDir: "asc", sqlOrder: false },
  number: { text: (v) => eur.format(v), className: "num", firstDir: "desc", sqlOrder: true },
  perM2: { text: (v) => formatPerM2(v), className: "num", firstDir: "desc", sqlOrder: true },
  chance: { text: (v) => chance.format(v), className: "num", firstDir: "desc", sqlOrder: true },
  date: { text: (v) => v.replace("T", " ").slice(0, 16), className: "date", firstDir: "desc", sqlOrder: true },
};
const formatOf = (column) => FORMATS[column.format ?? "text"];
for (const column of COLUMNS) {
  if (column.format && !FORMATS[column.format]) throw new Error(`unknown format ${column.format} on ${column.key}`);
}
const shownColumns = () => COLUMNS.filter((column) => column.key !== "p_bid" || model);
const ITEM_WORD = { one: "objektas", few: "objektai" };
const plural = new Intl.PluralRules("lt");
const items = (n) => `${n} ${ITEM_WORD[plural.select(n)] ?? "objektų"}`;

function query(sqlText, params = []) {
  const stmt = db.prepare(sqlText);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function distinctValues(name) {
  return query(`SELECT DISTINCT ${name} AS v FROM item_rows WHERE ${name} IS NOT NULL`).map((r) => r.v);
}

function skipsWindow(f) {
  return Watch.skipDefaultWindow(watchOnly, f.end_from, f.end_to, DEFAULT_FILTERS.end_from);
}

function fillSelects() {
  for (const name of SELECTS) {
    const select = form.elements[name];
    if (name === "status") {
      const present = query("SELECT DISTINCT status AS v FROM item_rows WHERE status IS NOT NULL AND status != ''").map((r) => r.v);
      const active = new Option(AuctionStats.ACTIVE, AuctionStats.ACTIVE);
      const inactive = new Option(AuctionStats.INACTIVE, AuctionStats.INACTIVE);
      active.title = AuctionStats.statusMembers(AuctionStats.ACTIVE, present).join(", ");
      inactive.title = AuctionStats.statusMembers(AuctionStats.INACTIVE, present).join(", ");
      select.replaceChildren(new Option("Visos", ""), active, inactive);
      if (!select.dataset.tipBound) {
        select.dataset.tipBound = "1";
        select.classList.add("has-tip");
        bindTip(select, AuctionStats.statusFilterTip(present), {
          focusable: false,
          toggleOnClick: false,
          place: "above",
          maxWidth: 520,
          keepWhileFocused: true,
          hideOnChange: true,
        });
      }
      continue;
    }
    if (name === "name") {
      const values = query(
        "SELECT name AS v FROM item_rows WHERE name IS NOT NULL GROUP BY name HAVING count(*) >= ?",
        [NAME_MIN_COUNT],
      ).map((r) => r.v).filter((v) => !/ Nr\.?\s*\d/.test(v));
      values.sort((a, b) => String(a).localeCompare(String(b), "lt"));
      select.replaceChildren(new Option("Visi", ""), ...values.map((v) => new Option(v, v)));
      continue;
    }
    const values = distinctValues(name);
    values.sort((a, b) => String(a).localeCompare(String(b), "lt"));
    select.replaceChildren(new Option("Visos", ""), ...values.map((v) => new Option(v, v)));
  }
}

function likeLiteral(value) {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function buildWhere(f, { dates = true } = {}) {
  const where = [];
  const params = [];
  if (f.q) {
    for (const word of fold(f.q).split(/\s+/).filter(Boolean)) {
      where.push("fold(name || ' ' || coalesce(address, '')) LIKE ?");
      params.push(`%${word}%`);
    }
  }
  for (const name of SELECTS) if (f[name]) {
    if (name === "status") {
      const clause = AuctionStats.statusClause(f[name]);
      where.push(clause.sql);
      params.push(...clause.params);
    } else if (name === "name") {
      where.push("(name = ? OR name LIKE ? ESCAPE '\\')");
      params.push(f.name, `${likeLiteral(f.name)} Nr%`);
    } else {
      where.push(`${name} = ?`);
      params.push(f[name]);
    }
  }
  for (const name of Filters.MULTI_FILTERS) if (f[name]) {
    where.push(`${name} IN (${f[name].map(() => "?").join(", ")})`);
    params.push(...f[name]);
  }
  if (f.price_min) { where.push("starting_price_eur >= ?"); params.push(Number(f.price_min)); }
  if (f.price_max) { where.push("starting_price_eur <= ?"); params.push(Number(f.price_max)); }
  const skipDates = skipsWindow(f);
  if (dates && !skipDates && f.end_from) { where.push("end_date >= ?"); params.push(f.end_from); }
  if (dates && !skipDates && f.end_to) { where.push("end_date < ?"); params.push(`${f.end_to}T24`); }
  const watched = Watch.watchClause(watchOnly, marks);
  if (watched) {
    where.push(watched.sql);
    params.push(...watched.params);
  }
  return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}
