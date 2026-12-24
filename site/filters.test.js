"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Filters = require("./filters.js");

const windowStart = (day) => Filters.defaultFilters(new Date(`${day}T12:00:00Z`)).end_from;
const TODAY = windowStart("2026-12-24");
const LATER = windowStart("2027-01-23");
const parse = (text, start = TODAY) => Filters.parseFilters(new URLSearchParams(text), start);
const dump = (values, start = TODAY) => new URLSearchParams(Filters.dumpFilters(values, start)).toString();

test("several choices of one filter survive a round trip", () => {
  const values = {
    q: "butas",
    municipality: ["Kauno m. sav.", "Vilniaus m. sav."],
    status: "Aktyvūs",
    price_max: "50000",
  };
  assert.deepEqual(parse(dump(values)), values);
});

test("a link made before several choices were possible still works", () => {
  assert.deepEqual(parse("municipality=Kauno+m.+sav.&subtype=Sklypai&end_from=2026-01-01"), {
    municipality: ["Kauno m. sav."],
    subtype: ["Sklypai"],
    end_from: "2026-01-01",
  });
});

test("empty, repeated and unknown values are dropped", () => {
  assert.deepEqual(parse("municipality=&municipality=A&municipality=A&q=&sort=end_date.desc&nope=1"), {
    municipality: ["A"],
  });
});

test("the default window moves with the calendar and a chosen date does not", () => {
  const saved = dump({ end_from: TODAY });
  assert.equal(saved, "end_from=90d");
  assert.deepEqual(parse(saved, LATER), { end_from: "2026-10-25" });
  assert.deepEqual(parse(dump({ end_from: "2026-09-01" }), LATER), { end_from: "2026-09-01" });
});

test("a link wins over the saved filters, and a link without filters leaves them in charge", () => {
  const source = (link, saved) => Filters.chooseSource(new URLSearchParams(link), new URLSearchParams(saved))?.toString();
  const saved = "municipality=A&end_from=90d&sort=end_date.desc";
  assert.equal(source("municipality=B", saved), "municipality=B");
  assert.equal(source("", saved), saved);
  assert.equal(source("view=stats&page=2", saved), saved);
  assert.equal(source("municipality=&nope=1", saved), saved);
  assert.equal(source("sort=end_date.desc", saved), "sort=end_date.desc");
  assert.equal(source("view=stats", ""), undefined);
});

test("removing one choice keeps the others, and removing the last removes the filter", () => {
  const values = { municipality: ["A", "B"], price_min: "10" };
  const one = Filters.withoutFilter(values, "municipality", "A");
  assert.deepEqual(one, { municipality: ["B"], price_min: "10" });
  assert.deepEqual(Filters.withoutFilter(one, "municipality", "B"), { price_min: "10" });
  assert.deepEqual(Filters.withoutFilter(one, "price_min", "10"), { municipality: ["B"] });
});
