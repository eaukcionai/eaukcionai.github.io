// Usage: node scripts/check_model.mjs MODEL CHECK
// Stops the training job when the page's own code and LightGBM disagree on any live auction.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { predict } = createRequire(import.meta.url)("../site/predict.js");
const [model, check] = process.argv.slice(2).map((path) => JSON.parse(readFileSync(path, "utf8")));

if (!check.rows.length) throw new Error("no live auctions to compare");
let worst = 0;
check.rows.forEach((row, i) => {
  for (const [target, p] of Object.entries(predict(model, row))) {
    worst = Math.max(worst, Math.abs(p - check.expected[target][i]));
  }
});
// The model file rounds each leaf to six digits, so the sums differ a little.
if (!(worst < 0.001)) throw new Error(`the page would be off by ${worst}`);
console.log(`${check.rows.length} live auctions, largest difference ${worst.toExponential(1)}`);
