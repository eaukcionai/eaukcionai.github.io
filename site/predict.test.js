"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { predict } = require("./predict.js");

const LEAVES = { yes: 2, no: -2 };
const chanceOf = (sum) => 1 / (1 + Math.exp(-sum));

function oneSplit(feature, threshold, missingLeft) {
  return {
    feature: [feature], threshold: [threshold], missing_left: [missingLeft], left: [-1], right: [-2],
    leaf: [LEAVES.yes, LEAVES.no],
  };
}

function modelOf(...trees) {
  return {
    features: ["price", "kind"],
    categories: { kind: ["Antstolių", "Nuomos", "Kiti"] },
    models: { p_bid: { trees } },
  };
}

test("a number at the threshold goes left, and a missing number follows its split", () => {
  const model = modelOf(oneSplit(0, 100, 1));
  assert.equal(predict(model, { price: 100, kind: null }).p_bid, chanceOf(LEAVES.yes));
  assert.equal(predict(model, { price: 100.01, kind: null }).p_bid, chanceOf(LEAVES.no));
  assert.equal(predict(model, { price: null, kind: null }).p_bid, chanceOf(LEAVES.yes));
  assert.equal(predict(modelOf(oneSplit(0, 100, 0)), { price: null, kind: null }).p_bid, chanceOf(LEAVES.no));
});

test("a category goes left only when the split lists it", () => {
  const model = modelOf(oneSplit(1, [0, 2], 0));
  assert.equal(predict(model, { price: 1, kind: "Kiti" }).p_bid, chanceOf(LEAVES.yes));
  assert.equal(predict(model, { price: 1, kind: "Nuomos" }).p_bid, chanceOf(LEAVES.no));
  assert.equal(predict(model, { price: 1, kind: "Nauja rūšis" }).p_bid, chanceOf(LEAVES.no));
  assert.equal(predict(model, { price: 1, kind: null }).p_bid, chanceOf(LEAVES.no));
});

test("trees add up, deeper splits are followed, and a tree may be a single leaf", () => {
  const deep = {
    feature: [0, 1], threshold: [100, [1]], missing_left: [0, 0], left: [1, -1], right: [-3, -2], leaf: [0.5, 0.25, -1],
  };
  const constant = { feature: [], threshold: [], missing_left: [], left: [], right: [], leaf: [0.1] };
  const model = modelOf(deep, constant);
  assert.equal(predict(model, { price: 50, kind: "Nuomos" }).p_bid, chanceOf(0.5 + 0.1));
  assert.equal(predict(model, { price: 50, kind: "Kiti" }).p_bid, chanceOf(0.25 + 0.1));
  assert.equal(predict(model, { price: 500, kind: "Kiti" }).p_bid, chanceOf(-1 + 0.1));
});

test("a feature the archive does not have is an error, not a guess", () => {
  assert.throws(() => predict(modelOf(oneSplit(0, 100, 1)), { kind: "Kiti" }), /no feature price/);
});
