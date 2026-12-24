from dataclasses import replace
from datetime import UTC, date, datetime

from eaukcionai.features import auction_features
from eaukcionai.model import Auction, Item
from eaukcionai.store import State


def _auction(auction_id: int, start: str, end: str, **fields) -> Auction:
    return Auction(
        **{
            "auction_id": auction_id,
            "number": auction_id,
            "url": "",
            "kind": "Antstolių varžytynės",
            "type": "Pirmosios",
            "status": "Neįvykusios",
            "start_date": start,
            "end_date": end,
            "registration_start": None,
            "registration_end": None,
            "starting_price_eur": 1000,
            "highest_bid_eur": None,
            "first_seen": date(2026, 1, 1),
            "last_seen": date(2026, 1, 1),
            "last_fetched": datetime(2026, 1, 1, tzinfo=UTC),
            "final_status_seen_at": None,
            "done": True,
        }
        | fields
    )


def _features(*auctions: Auction, **item_fields) -> dict[int, dict]:
    item = {"name": "Butas", "unique_nr": "1097-5012-3012"} | item_fields
    return auction_features(
        State(
            auctions={a.auction_id: a for a in auctions},
            items={a.auction_id: (Item(auction_id=a.auction_id, item_no=1, **item),) for a in auctions},
        )
    )


def test_history_holds_only_auctions_that_ended_before_this_one_started():
    rows = _features(
        _auction(1, "2026-01-01T09:00:00", "2026-02-01T09:00:00", highest_bid_eur=1500, status="Įvykusios"),
        _auction(2, "2026-01-20T09:00:00", "2026-02-20T09:00:00"),
        _auction(3, "2026-02-01T09:00:00", "2026-03-01T09:00:00"),
        _auction(4, "2026-04-01T09:00:00", "2026-05-01T09:00:00", starting_price_eur=750),
    )

    assert [rows[n]["past_auctions"] for n in (1, 2, 3, 4)] == [0, 0, 0, 3]
    assert rows[2]["last_had_bid"] is None
    history = {name: rows[4][name] for name in rows[4] if "last" in name or name.startswith(("past", "price_vs"))}
    assert history == {
        "past_auctions": 3,
        "past_with_bids": 1,
        "past_silent_streak": 2,
        "last_had_bid": 0,
        "days_since_last": 31,
        "price_vs_last": 0.75,
        "price_vs_first": 0.75,
        "last_high_vs_price": 2,
    }


def test_a_lot_of_equally_known_properties_takes_the_history_of_the_first():
    lot = [Item(auction_id=9, item_no=n, name="Butas", unique_nr=f"4400-0000-000{n}") for n in range(1, 9)]
    # Eight auctions of one property each, all ended at the same moment, then all eight together.
    singles = [
        _auction(n, "2026-01-01T09:00:00", "2026-02-01T09:00:00", starting_price_eur=1000 * n) for n in range(1, 9)
    ]
    together = _auction(9, "2026-03-01T09:00:00", "2026-04-01T09:00:00", starting_price_eur=1000)
    items = {n: (replace(item, auction_id=n, item_no=1),) for n, item in enumerate(lot, start=1)}
    state = State(auctions={a.auction_id: a for a in (*singles, together)}, items=items | {9: tuple(lot)})

    assert auction_features(state)[9]["price_vs_first"] == 1


def test_cancelled_and_live_auctions_are_not_history():
    rows = _features(
        _auction(1, "2026-01-01T09:00:00", "2026-01-02T09:00:00", status="Atšauktos", highest_bid_eur=1000),
        _auction(2, "2026-01-01T09:00:00", "2026-01-02T09:00:00", status="Vykstančios", highest_bid_eur=1000),
        _auction(3, "2026-02-01T09:00:00", "2026-03-01T09:00:00"),
    )

    assert rows[3]["past_auctions"] == 0


def test_a_bid_does_not_change_the_features_of_its_own_auction():
    quiet = _auction(1, "2026-01-01T09:00:10", "2026-01-31T09:00:59", status="Vykstančios")
    # The site moves the end five minutes or more past the last bid.
    with_bid = _auction(1, "2026-01-01T09:00:10", "2026-01-31T09:47:59", status="Įvykusios", highest_bid_eur=1500)

    assert _features(quiet) == _features(with_bid)


def test_built_year_comes_from_the_number_of_a_building_only():
    auction = _auction(1, "2026-01-01T09:00:00", "2026-02-01T09:00:00")

    assert _features(auction)[1]["built_year"] == 1975
    assert _features(auction, unique_nr="4400-1234-5678")[1]["built_year"] is None
    assert _features(auction, subtype="Sklypai")[1]["built_year"] is None
