"""The duplicate finder: entries with exactly the same values in the fields you pick, and deleting extras."""
from datetime import date
from decimal import Decimal

import pytest

from app.db import models
from app.db.database import SessionLocal
from app.logic import duplicate_finder as df
from tests.test_expenses_bulk_update import _expense
from tests.test_group_member_data import _group_with_member


def _find(client, h, fields="date,amount,shop", **params):
    r = client.get("/api/analytics/duplicate-finder", params={"fields": fields, **params}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _ids(result):
    return [[e["id"] for e in g["entries"]] for g in result["groups"]]


# --- pure logic -----------------------------------------------------------------------------------

def _e(i, **kw):
    base = {"id": i, "date": date(2026, 12, 1), "amount": Decimal("10"), "currency": "SEK", "shop": "ICA",
            "description": "milk", "category": "Food", "source_bill_id": None}
    return base | kw


def test_parse_fields_orders_them_and_rejects_empty_or_unknown():
    assert df.parse_fields("shop, Date ,amount") == ["date", "amount", "shop"]
    for bad in ("", None, "date,colour"):
        with pytest.raises(ValueError):
            df.parse_fields(bad)


def test_all_picked_fields_must_match_and_text_ignores_case_and_spacing():
    rows = [_e(1), _e(2, shop=" ica  "), _e(3, shop="Coop"), _e(4, amount=Decimal("11")), _e(5, date=date(2026, 12, 2))]

    out = df.find_duplicates(rows, ["date", "amount", "shop"])

    assert [[e["id"] for e in g["entries"]] for g in out["groups"]] == [[1, 2]]
    assert out["group_count"] == 1 and out["entry_count"] == 2


def test_fewer_fields_gives_wider_groups():
    rows = [_e(1), _e(2, shop="Coop"), _e(3, shop="Lidl", amount=Decimal("99"))]

    assert [len(g["entries"]) for g in df.find_duplicates(rows, ["date", "amount"])["groups"]] == [2]
    assert [len(g["entries"]) for g in df.find_duplicates(rows, ["date"])["groups"]] == [3]


def test_the_same_number_in_another_currency_is_a_different_amount():
    rows = [_e(1), _e(2, currency="EUR"), _e(3, currency="sek")]

    out = df.find_duplicates(rows, ["amount"])

    assert [[e["id"] for e in g["entries"]] for g in out["groups"]] == [[1, 3]]


def test_a_blank_picked_text_field_is_not_compared():
    no_shop = [_e(1, shop=""), _e(2, shop="")]
    no_description = [_e(3, description=""), _e(4, description="")]

    assert df.find_duplicates(no_shop, ["shop"])["groups"] == []
    assert df.find_duplicates(no_description, ["description"])["groups"] == []
    # ...but they still match on the fields they do have.
    both = df.find_duplicates(no_shop + no_description, ["date", "amount"])
    assert [[e["id"] for e in g["entries"]] for g in both["groups"]] == [[1, 2, 3, 4]]


def test_identical_lines_of_one_receipt_are_not_duplicates_unless_asked():
    lines = [_e(1, source_bill_id=9), _e(2, source_bill_id=9)]
    other_receipt = [_e(3, source_bill_id=10)]

    assert df.find_duplicates(lines, ["date", "amount"])["groups"] == []
    assert len(df.find_duplicates(lines, ["date", "amount"], ignore_same_receipt=False)["groups"]) == 1
    assert len(df.find_duplicates(lines + other_receipt, ["date", "amount"])["groups"]) == 1


def test_groups_are_newest_first_and_entries_oldest_entered_first_and_capped():
    rows = [_e(i, date=date(2026, 1, 1 + n), amount=Decimal(n + 1)) for n in range(5) for i in (2 * n + 11, 2 * n + 10)]

    out = df.find_duplicates(rows, ["date", "amount"], max_groups=3)

    assert out["group_count"] == 5 and out["truncated"] and len(out["groups"]) == 3
    assert [g["entries"][0]["date"].day for g in out["groups"]] == [5, 4, 3]
    assert [e["id"] for e in out["groups"][0]["entries"]] == [18, 19]


# --- API ------------------------------------------------------------------------------------------

def test_finds_groups_with_exactly_the_picked_fields(client, make_user):
    _, h = make_user()
    a = _expense(client, h, date="2026-12-01", amount=100, shop="ICA", description="x")
    b = _expense(client, h, date="2026-12-01", amount=100, shop="ICA", description="y")
    c = _expense(client, h, date="2026-12-01", amount=100, shop="Coop", description="x")
    d = _expense(client, h, date="2026-12-02", amount=100, shop="ICA", description="x")

    assert _ids(_find(client, h, "date,amount,shop")) == [[a, b]]
    assert _ids(_find(client, h, "date,amount")) == [[a, b, c]]
    assert _ids(_find(client, h, "amount,shop,description")) == [[a, d]]
    out = _find(client, h, "date,amount,shop")
    assert out["fields"] == ["date", "amount", "shop"] and out["searched"] == 4 and out["searched_everything"]
    matched = out["groups"][0]["matched"]
    assert matched["date"] == "2026-12-01" and matched["shop"] == "ICA" and matched["currency"] == "SEK" and float(matched["amount"]) == 100


def test_date_range_and_bad_fields(client, make_user):
    _, h = make_user()
    _expense(client, h, date="2026-11-01"), _expense(client, h, date="2026-11-01")
    new = [_expense(client, h, date="2026-12-01"), _expense(client, h, date="2026-12-01")]

    assert _ids(_find(client, h, date_from="2026-12-01")) == [new]
    assert _find(client, h, date_to="2026-10-31")["groups"] == []
    assert client.get("/api/analytics/duplicate-finder", params={"fields": "colour"}, headers=h).status_code == 422
    assert client.get("/api/analytics/duplicate-finder", params={"fields": ""}, headers=h).status_code == 422
    assert client.get("/api/analytics/duplicate-finder").status_code == 401


def test_only_entries_you_can_see_are_searched(client, make_user):
    _, mine = make_user()
    _, theirs = make_user()
    _expense(client, mine), _expense(client, theirs)

    assert _find(client, mine)["groups"] == []


def test_scope_limits_the_search_to_a_space(client, make_user):
    gid, (_, oh), _member = _group_with_member(client, make_user)
    personal = [_expense(client, oh), _expense(client, oh)]
    shared = [_expense(client, oh, group_id=gid), _expense(client, oh, group_id=gid)]

    assert _ids(_find(client, oh)) == [personal + shared]
    assert _ids(_find(client, oh, scope="personal")) == [personal]
    assert _ids(_find(client, oh, scope=str(gid))) == [shared]


# --- bulk delete ----------------------------------------------------------------------------------

def _exists(eid):
    db = SessionLocal()
    try:
        return db.get(models.Expense, eid) is not None
    finally:
        db.close()


def test_bulk_delete_removes_the_chosen_entries_only(client, make_user):
    _, h = make_user()
    a, b, keep = _expense(client, h), _expense(client, h), _expense(client, h)

    r = client.post("/api/expenses/bulk-delete", json={"ids": [a, b, b]}, headers=h)

    assert r.status_code == 200 and r.json() == {"deleted": 2, "skipped": 0}
    assert not _exists(a) and not _exists(b) and _exists(keep)


def test_bulk_delete_skips_missing_and_other_peoples_entries(client, make_user):
    _, mine = make_user()
    _, theirs = make_user()
    a, other = _expense(client, mine), _expense(client, theirs)

    r = client.post("/api/expenses/bulk-delete", json={"ids": [a, other, 999999]}, headers=mine)

    assert r.json() == {"deleted": 1, "skipped": 2} and not _exists(a) and _exists(other)


def test_a_viewer_cannot_bulk_delete_in_a_space_and_nothing_is_deleted(client, make_user):
    gid, (_, oh), (_, vh) = _group_with_member(client, make_user, role="viewer")
    mine_free = _expense(client, vh)
    shared = _expense(client, oh, group_id=gid)

    r = client.post("/api/expenses/bulk-delete", json={"ids": [mine_free, shared]}, headers=vh)

    assert r.status_code == 403 and _exists(mine_free) and _exists(shared)


def test_bulk_delete_validates_and_needs_login(client, make_user):
    _, h = make_user()
    assert client.post("/api/expenses/bulk-delete", json={"ids": []}, headers=h).status_code == 422
    assert client.post("/api/expenses/bulk-delete", json={"ids": [1]}).status_code == 401


def test_deleting_one_of_two_copies_leaves_the_other_and_no_duplicate(client, make_user):
    _, h = make_user()
    a = _expense(client, h, shop="ICA", description="a", amount=10)
    b = _expense(client, h, shop="ICA", description="a", amount=10)
    assert client.post("/api/expenses/bulk-delete", json={"ids": [b]}, headers=h).status_code == 200

    assert _exists(a) and not _exists(b)
    assert _find(client, h)["groups"] == []
