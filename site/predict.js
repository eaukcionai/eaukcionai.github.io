"use strict";

function readRow(model, row) {
  return model.features.map((name) => {
    if (!(name in row)) throw new Error(`the archive has no feature ${name}`);
    const values = model.categories[name];
    // A value the training never saw gets -1, which is in no split's list.
    return values && row[name] != null ? values.indexOf(row[name]) : row[name];
  });
}

function goesLeft(value, threshold, missingLeft) {
  if (Array.isArray(threshold)) return threshold.includes(value);
  return value == null ? Boolean(missingLeft) : value <= threshold;
}

function leafValue(tree, values) {
  let at = tree.feature.length ? 0 : -1;
  while (at >= 0) {
    const left = goesLeft(values[tree.feature[at]], tree.threshold[at], tree.missing_left[at]);
    at = left ? tree.left[at] : tree.right[at];
  }
  return tree.leaf[~at];
}

function predict(model, row) {
  const values = readRow(model, row);
  return Object.fromEntries(Object.entries(model.models).map(([target, { trees }]) => {
    const sum = trees.reduce((total, tree) => total + leafValue(tree, values), 0);
    return [target, 1 / (1 + Math.exp(-sum))];
  }));
}

const Predict = { predict };

if (typeof module === "object" && module && module.exports) module.exports = Predict;
if (typeof window !== "undefined") window.Predict = Predict;
