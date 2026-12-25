import logging
from datetime import UTC, date, datetime

import httpx
import pytest

from eaukcionai import store
from eaukcionai.fetch import Client
from eaukcionai.lifecycle import RECHECK_IDS, reconcile
from eaukcionai.model import AuctionFields, Detail
from eaukcionai.run import main


def client(routes: dict[str, tuple[int, str]]) -> Client:
    def handle(request: httpx.Request) -> httpx.Response:
        key = request.url.params.get("id") or f"page={request.url.params['page']}"
        status, body = routes.get(key, (400, ""))
        return httpx.Response(status, text=body)

    return Client(transport=httpx.MockTransport(handle), interval=0, sleep=lambda _: None)


def listing_html(ids: range, last_page: int) -> str:
    items = "".join(f'<li><h2 class="no"><a href="auction.do?id={i}">{i}</a></h2></li>' for i in ids)
    links = "".join(f'<a class="paginationLink" data-page="{p}">{p + 1}</a>' for p in range(last_page + 1))
    return f'<html><body><ul class="bid_list">{items}</ul>{links}</body></html>'


def seeded_state(tmp_path) -> bytes:
    fields = AuctionFields(
        number=280444,
        kind="Antstolių varžytynės",
        status="Vykstančios",
        start_date="2025-01-08T11:57:44",
        end_date="2025-02-07T11:57:59",
    )
    old = reconcile(300000, None, Detail(fields, ()), live=True, now=datetime(2025, 2, 1, tzinfo=UTC))
    store.write(tmp_path, store.State(auctions={300000: old}))
    return (tmp_path / "auctions.jsonl").read_bytes()


def test_empty_listing_aborts_before_touching_data(tmp_path):
    before = seeded_state(tmp_path)
    exit_code = main(["--data-dir", str(tmp_path)], client({"page=0": (200, "<html></html>")}))
    assert exit_code == 2
    assert (tmp_path / "auctions.jsonl").read_bytes() == before


def test_parse_failure_keeps_record_writes_the_rest_and_exits_1(tmp_path, fixture_text):
    before = seeded_state(tmp_path)
    routes = {
        "page=0": (200, fixture_text("listing_page0.html")),
        "338315": (200, fixture_text("auction_338315.html")),
        "300000": (200, "<html><body>maintenance</body></html>"),
    }
    exit_code = main(["--data-dir", str(tmp_path), "--max-pages", "1"], client(routes))

    assert exit_code == 1
    state = store.load(tmp_path)
    assert sorted(state.auctions) == [300000, 338315]
    assert (tmp_path / "auctions.jsonl").read_bytes().startswith(before)
    fetched = state.auctions[338315]
    assert (fetched.status, fetched.first_seen, fetched.done) == ("Vykstančios", datetime.now(UTC).date(), False)
    assert [i.name for i in state.items[338315]][:2] == ["Žemės sklypas", "Gyvenamas namas"]
    assert state.auctions[300000].last_seen == date(2025, 2, 1)


@pytest.mark.parametrize(("ids_behind_newest", "recorded"), [(RECHECK_IDS - 1, [338315]), (RECHECK_IDS, [])])
def test_unlisted_unrecorded_id_is_recorded_inside_the_recheck_window(
    tmp_path, caplog, fixture_text, ids_behind_newest, recorded
):
    newest = 338315 + ids_behind_newest
    routes = {
        "page=0": (200, listing_html(range(newest, newest + 1), last_page=0)),
        "338315": (200, fixture_text("auction_338315.html")),
    }
    exit_code = main(["--data-dir", str(tmp_path)], client(routes))

    assert exit_code == 0
    assert sorted(store.load(tmp_path).auctions) == recorded
    assert [r.message for r in caplog.records if "HTTP 400" in r.message] == [
        f"auction {newest}: listed but HTTP 400, skipped"
    ]


@pytest.mark.parametrize(
    ("status", "body", "exit_code"), [(500, "", 0), (200, "<html><body>maintenance</body></html>", 1)]
)
def test_unrecorded_id_fails_the_run_only_when_its_page_cannot_be_parsed(
    tmp_path, caplog, fixture_text, status, body, exit_code
):
    routes = {
        "page=0": (200, listing_html(range(338315, 338316), last_page=0)),
        "338315": (200, fixture_text("auction_338315.html")),
        "338314": (status, body),
    }
    assert main(["--data-dir", str(tmp_path)], client(routes)) == exit_code
    assert list(store.load(tmp_path).auctions) == [338315]
    assert "338314" in caplog.text


@pytest.mark.parametrize(("status", "warned"), [("Atšauktas", False), ("Baigtas", False), ("Sustabdytas", True)])
def test_warns_only_about_a_status_the_archive_has_not_seen(tmp_path, caplog, fixture_text, status, warned):
    routes = {
        "page=0": (200, listing_html(range(338315, 338316), last_page=0)),
        "338315": (200, fixture_text("auction_338315.html").replace("Vykstančios", status)),
    }
    assert main(["--data-dir", str(tmp_path)], client(routes)) == 0
    assert store.load(tmp_path).auctions[338315].status == status
    assert (f"unseen status '{status}'" in caplog.text) == warned


@pytest.mark.parametrize("smoke_args", [["--max-pages", "1"], ["--max-details", "1"]])
def test_smoke_runs_fetch_listed_auctions_only(tmp_path, fixture_text, smoke_args):
    routes = {
        "page=0": (200, listing_html(range(338315, 338316), last_page=0)),
        "338314": (200, fixture_text("auction_338314.html")),
        "338315": (200, fixture_text("auction_338315.html")),
    }
    assert main(["--data-dir", str(tmp_path), *smoke_args], client(routes)) == 0
    assert list(store.load(tmp_path).auctions) == [338315]


@pytest.mark.parametrize("extra_args", [[], ["--max-pages", "2"]])
def test_short_middle_listing_page_aborts_before_touching_data(tmp_path, caplog, extra_args):
    routes = {
        "page=0": (200, listing_html(range(100, 103), last_page=2)),
        "page=1": (200, listing_html(range(200, 202), last_page=2)),
        "page=2": (200, listing_html(range(300, 301), last_page=2)),
    }
    exit_code = main(["--data-dir", str(tmp_path / "data"), *extra_args], client(routes))

    assert exit_code == 2
    assert "listing page 1 has 2 auctions, page 0 had 3" in caplog.text
    assert list(tmp_path.iterdir()) == []


def test_short_last_listing_page_is_accepted(tmp_path, caplog):
    caplog.set_level(logging.INFO, logger="eaukcionai")
    routes = {
        "page=0": (200, listing_html(range(100, 103), last_page=2)),
        "page=1": (200, listing_html(range(200, 203), last_page=2)),
        "page=2": (200, listing_html(range(300, 301), last_page=2)),
    }
    exit_code = main(["--data-dir", str(tmp_path), "--max-details", "0"], client(routes))

    assert exit_code == 0
    assert "listing: 7 live auctions on 3 pages" in caplog.text
