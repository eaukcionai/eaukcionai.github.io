import argparse
import json
import logging
import sys
from collections.abc import Callable, Iterable
from datetime import timedelta
from pathlib import Path

import lightgbm as lgb
import numpy as np

from eaukcionai import store
from eaukcionai.features import CATEGORICAL, FEATURES_VERSION, Row, auction_features, is_decided, is_live, is_sold
from eaukcionai.model import Auction

log = logging.getLogger("eaukcionai")

TARGETS: dict[str, Callable[[Auction], bool]] = {
    "p_bid": lambda auction: auction.highest_bid_eur is not None,
    "p_up50": lambda auction: is_sold(auction) and auction.highest_bid_eur >= 1.5 * auction.starting_price_eur,
}
# Chosen on the auctions of 2025.
ROUNDS = 250
PARAMS = {
    "objective": "binary",
    "metric": "auc",
    "learning_rate": 0.03,
    "num_leaves": 63,
    "min_data_in_leaf": 60,
    "feature_fraction": 0.5,
    "bagging_fraction": 0.8,
    "bagging_freq": 1,
    "lambda_l2": 5.0,
    "cat_smooth": 30,
    "cat_l2": 20,
    "seed": 1,
    "verbosity": -1,
}
# The check trains on what had ended nine weeks ago and scores the four weeks of auctions that started next.
# The last five weeks are left out, because a month-long auction from then may still be running.
CHECK_FROM = timedelta(weeks=9)
CHECK_TO = timedelta(weeks=5)
# The worst of the 37 four-week checks between January 2024 and October 2026 scored 0.73.
MIN_AUC = 0.70


class WeakModel(RuntimeError):
    pass


def _matrix(rows: Iterable[Row], names: list[str], categories: dict[str, list[str]]) -> np.ndarray:
    codes = {name: {value: code for code, value in enumerate(values)} for name, values in categories.items()}
    return np.array(
        [[codes[name].get(row[name]) if name in codes else row[name] for name in names] for row in rows], dtype=float
    )


def _fit(
    x: np.ndarray, y: np.ndarray, names: list[str], unseen: tuple[np.ndarray, np.ndarray] | None = None
) -> lgb.Booster:
    data = lgb.Dataset(x, y, feature_name=names, categorical_feature=list(CATEGORICAL))
    return lgb.train(PARAMS, data, ROUNDS, valid_sets=[data.create_valid(*unseen)] if unseen else None)


def _flat_tree(root: dict) -> dict[str, list]:
    # Five values per split and one per leaf. A child is a split's position, or ~position for a leaf.
    tree: dict[str, list] = {"feature": [], "threshold": [], "missing_left": [], "left": [], "right": [], "leaf": []}

    def visit(node: dict) -> int:
        if "leaf_value" in node:
            tree["leaf"].append(round(node["leaf_value"], 6))
            return ~(len(tree["leaf"]) - 1)
        at = len(tree["feature"])
        tree["feature"].append(node["split_feature"])
        if node["decision_type"] == "==":
            tree["threshold"].append([int(code) for code in node["threshold"].split("||")])
            missing_left = False
        elif node["missing_type"] == "NaN":
            tree["threshold"].append(node["threshold"])
            missing_left = node["default_left"]
        else:
            # Training never saw this feature missing. LightGBM then reads a missing value as 0.
            tree["threshold"].append(node["threshold"])
            missing_left = node["threshold"] >= 0
        tree["missing_left"].append(int(missing_left))
        tree["left"].append(None)
        tree["right"].append(None)
        tree["left"][at] = visit(node["left_child"])
        tree["right"][at] = visit(node["right_child"])
        return at

    visit(root)
    return tree


def train(state: store.State) -> tuple[dict, dict]:
    rows = auction_features(state)
    names = list(next(iter(rows.values())))
    auctions = [state.auctions[auction_id] for auction_id in rows]
    decided = [auction for auction in auctions if is_decided(auction)]
    categories = {
        name: sorted({rows[auction.auction_id][name] for auction in decided} - {None}) for name in CATEGORICAL
    }
    x = _matrix((rows[auction.auction_id] for auction in decided), names, categories)
    start = np.array([auction.start_date for auction in decided], dtype="datetime64[s]")
    end = np.array([auction.end_date for auction in decided], dtype="datetime64[s]")
    now = max(auction.last_fetched for auction in auctions).replace(tzinfo=None)
    before = end < np.datetime64(now - CHECK_FROM)
    after = (start >= np.datetime64(now - CHECK_FROM)) & (start < np.datetime64(now - CHECK_TO))

    live = [auction.auction_id for auction in auctions if is_live(auction)]
    live_x = _matrix((rows[auction_id] for auction_id in live), names, categories)
    models, expected = {}, {}
    for target, happened in TARGETS.items():
        y = np.array([happened(auction) for auction in decided], dtype=int)
        auc = _fit(x[before], y[before], names, (x[after], y[after])).best_score["valid_0"]["auc"]
        log.info("%s: AUC %.3f on %d auctions the check never trained on", target, auc, after.sum())
        if not auc >= MIN_AUC:
            raise WeakModel(f"{target}: AUC {auc:.3f} is below {MIN_AUC}")
        booster = _fit(x, y, names)
        trees = [_flat_tree(tree["tree_structure"]) for tree in booster.dump_model()["tree_info"]]
        models[target] = {"trees": trees}
        expected[target] = booster.predict(live_x).tolist()
    model = {
        "trained_on": now.date().isoformat(),
        "auctions": len(decided),
        "features_version": FEATURES_VERSION,
        "features": names,
        "categories": categories,
        "models": models,
    }
    return model, {"rows": [rows[auction_id] for auction_id in live], "expected": expected}


def _write(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m eaukcionai.train")
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    parser.add_argument("--out", type=Path, default=Path("site/model.json"))
    parser.add_argument("--check", type=Path, required=True, help="write live rows and LightGBM's own answers here")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        model, check = train(store.load(args.data_dir))
    except WeakModel as error:
        log.error("keeping the old model: %s", error)
        return 1
    _write(args.check, check)
    _write(args.out, model)
    log.info("wrote %s, trained on %d auctions", args.out, model["auctions"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
