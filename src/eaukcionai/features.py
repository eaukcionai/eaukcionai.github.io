import hashlib
import re
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from eaukcionai import address, lifecycle
from eaukcionai.model import Auction, Item
from eaukcionai.store import State

type Value = str | int | float | None
type Row = dict[str, Value]

# The code a feature's meaning depends on. The page uses a model only on features of the version it was trained on.
# train.yml trains again when one of these files changes.
_SOURCES = (__file__, address.__file__, lifecycle.__file__)
FEATURES_VERSION = hashlib.sha256(b"".join(Path(source).read_bytes() for source in _SOURCES)).hexdigest()[:12]

CATEGORICAL = ("kind", "type", "subtype", "municipality", "paskirtis")
_SHARE = re.compile(r"^(\d+(?:[.,]\d+)?)\s*/\s*(\d+(?:[.,]\d+)?)$")
_BUILDING_NR = re.compile(r"^\d\d(\d\d-\d)")
_NOT_WORD = re.compile(r"\W+")


@dataclass
class _Past:
    # What happened to one property in the auctions that have already ended.
    auctions: int = 0
    with_bids: int = 0
    silent_streak: int = 0
    had_bid: bool = False
    ended: datetime = datetime.min
    first_price: float = 0
    last_price: float = 0
    last_high: float | None = None

    def add(self, auction: Auction, price: float, ended: datetime) -> None:
        self.had_bid = auction.highest_bid_eur is not None
        self.auctions += 1
        self.with_bids += self.had_bid
        self.silent_streak = 0 if self.had_bid else self.silent_streak + 1
        self.first_price = self.first_price or price
        self.last_price = price
        self.last_high = auction.highest_bid_eur or self.last_high
        self.ended = ended


def is_live(auction: Auction) -> bool:
    return auction.status in lifecycle.LIVE_STATUSES


def is_decided(auction: Auction) -> bool:
    return lifecycle.is_final_status(auction.status) and not auction.status.startswith("Atšaukt")


def is_sold(auction: Auction) -> bool:
    return is_decided(auction) and not auction.status.startswith("Neįvyk") and auction.highest_bid_eur is not None


def _share(text: str | None) -> float | None:
    match = _SHARE.match(text or "")
    if match is None:
        return None
    part, whole = (float(number.replace(",", ".")) for number in match.groups())
    return part / whole if whole and part <= whole else None


def _built_year(item: Item) -> int | None:
    # Digits 3 to 5 of a building's number are the end of its build year: 1097-5012-3012 was built in 1975.
    # Numbers that start with 44 were issued later and carry no year.
    match = _BUILDING_NR.match(item.unique_nr or "")
    if match is None or item.subtype == "Sklypai" or match[0].startswith("44"):
        return None
    year = int(match[1].replace("-", ""))
    return 1000 + year if year >= 800 else 2000 + year if year <= 40 else None


def _property_key(item: Item) -> str | None:
    if item.unique_nr:
        return item.unique_nr
    # A movable thing has no number. A long name with a digit, such as a car with its plate, is specific enough.
    name = _NOT_WORD.sub(" ", item.name.lower()).strip()
    return f"N:{name}" if len(name) >= 12 and any(ch.isdigit() for ch in name) else None


def _known(values: Iterator[Value]) -> list:
    return [value for value in values if value is not None]


def _listing(auction: Auction, items: tuple[Item, ...], start: datetime, end: datetime) -> Row:
    land = _known(item.share_area_m2 for item in items if item.subtype == "Sklypai")
    rooms = _known(item.share_area_m2 for item in items if item.subtype != "Sklypai")
    area = max(rooms, default=None) or sum(land) or None
    price = auction.starting_price_eur
    reg_start, reg_end = (
        datetime.fromisoformat(text) if text else None
        for text in (auction.registration_start, auction.registration_end)
    )
    return {
        "kind": auction.kind,
        "type": auction.type,
        "subtype": items[0].subtype if items else None,
        "municipality": next(iter(_known(address.municipality(item.address) for item in items)), None),
        "paskirtis": next(iter(_known(item.paskirtis for item in items)), None),
        "starting_price_eur": price,
        "items": len(items),
        "subtypes": len({item.subtype for item in items}),
        "share_min": min(_known(_share(item.share_sold) for item in items), default=None),
        "area_m2": area,
        "land_m2": sum(land) or None,
        "price_per_m2": price / area if area else None,
        "built_year": max(_known(_built_year(item) for item in items), default=None),
        # Whole days only. A bid moves the clock time of end_date, so that time would give the answer away.
        "planned_days": (end - start).days,
        "registration_days": (reg_end - reg_start).days if reg_start and reg_end else None,
        "registration_gap_days": (start - reg_end).days if reg_end else None,
        "start_month": start.month,
    }


def _history(past: _Past | None, price: float, start: datetime) -> Row:
    past = past or _Past()
    seen = past.auctions > 0
    return {
        "past_auctions": past.auctions,
        "past_with_bids": past.with_bids,
        "past_silent_streak": past.silent_streak,
        "last_had_bid": int(past.had_bid) if seen else None,
        "days_since_last": (start - past.ended).days if seen else None,
        "price_vs_last": price / past.last_price if seen else None,
        "price_vs_first": price / past.first_price if seen else None,
        "last_high_vs_price": past.last_high / price if past.last_high else None,
    }


def auction_features(state: State) -> dict[int, Row]:
    # Each row holds only what was known on the day the auction started. Training and the page both rely on that.
    priced = [auction for auction in state.auctions.values() if auction.starting_price_eur]
    events = []
    for auction in priced:
        # At the same moment a start (0) comes before an end (1), so an auction never sees a result from its own minute.
        events.append((datetime.fromisoformat(auction.start_date), 0, auction.auction_id))
        if is_decided(auction):
            events.append((datetime.fromisoformat(auction.end_date), 1, auction.auction_id))
    # In the order of the lot. A set would break ties between properties differently on every run.
    keys = {
        auction.auction_id: dict.fromkeys(
            _known(_property_key(item) for item in state.items.get(auction.auction_id, ()))
        )
        for auction in priced
    }
    past: dict[str, _Past] = {}
    rows = {}
    for moment, ended, auction_id in sorted(events):
        auction = state.auctions[auction_id]
        price = auction.starting_price_eur
        if ended:
            for key in keys[auction_id]:
                past.setdefault(key, _Past()).add(auction, price, moment)
            continue
        best = max(
            (past[key] for key in keys[auction_id] if key in past), key=lambda p: (p.auctions, p.ended), default=None
        )
        end = datetime.fromisoformat(auction.end_date)
        rows[auction_id] = _listing(auction, state.items.get(auction_id, ()), moment, end) | _history(
            best, price, moment
        )
    return rows
