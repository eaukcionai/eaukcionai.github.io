"use strict";

const FILTERS_KEY = "eaukcionai.filters";
const FILTER_NAMES = [
  "q", "name", "kind", "subtype", "municipality", "settlement", "paskirtis", "status",
  "price_min", "price_max", "end_from", "end_to",
];
const MULTI_FILTERS = ["kind", "subtype", "municipality", "settlement"];
const WINDOW_DAYS = 90;
// Stored in place of the date, so a remembered or shared default window moves with the calendar.
const WINDOW_TOKEN = `${WINDOW_DAYS}d`;

function defaultFilters(now = new Date()) {
  const from = new Date(now);
  from.setDate(from.getDate() - WINDOW_DAYS);
  return { end_from: from.toISOString().slice(0, 10) };
}

function parseFilters(params, windowStart) {
  const values = {};
  for (const name of FILTER_NAMES) {
    const given = [...new Set(params.getAll(name))].filter(Boolean);
    if (given.length) values[name] = MULTI_FILTERS.includes(name) ? given : given.at(-1);
  }
  if (values.end_from === WINDOW_TOKEN) values.end_from = windowStart;
  return values;
}

function filterEntries(values) {
  return FILTER_NAMES.flatMap((name) => [values[name] ?? []].flat().map((value) => [name, value]));
}

function dumpFilters(values, windowStart) {
  return filterEntries(values).map(([name, value]) => [
    name, name === "end_from" && value === windowStart ? WINDOW_TOKEN : value,
  ]);
}

function withoutFilter(values, name, value) {
  const { [name]: current, ...rest } = values;
  const left = MULTI_FILTERS.includes(name) ? current.filter((v) => v !== value) : [];
  return left.length ? { ...rest, [name]: left } : rest;
}

// The page writes a sort with every state, so a sort alone means that every filter was cleared.
function holdsFilters(params) {
  return params.has("sort") || FILTER_NAMES.some((name) => params.getAll(name).some(Boolean));
}

// A link wins over the saved filters. Null means neither has any, and the defaults apply.
function chooseSource(link, saved) {
  return [link, saved].find(holdsFilters) ?? null;
}

const Filters = {
  FILTERS_KEY,
  MULTI_FILTERS,
  WINDOW_DAYS,
  defaultFilters,
  parseFilters,
  filterEntries,
  dumpFilters,
  withoutFilter,
  chooseSource,
};

if (typeof module === "object" && module && module.exports) module.exports = Filters;
if (typeof window !== "undefined") window.Filters = Filters;
