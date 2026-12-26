"""The expense list can leave categories out and sort by amount (used by the month detail window)."""
from tests.test_expenses_bulk_update import _expense


def _list(client, h, **params):
    r = client.get("/api/expenses", params=params, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _setup(client, h):
    return {
        "food": _expense(client, h, category="Food", amount=300, date="2026-01-10"),
        "trip": _expense(client, h, category="Trip", amount=700, date="2026-01-20"),
        "none": _expense(client, h, category="Uncategorized", amount=50, date="2026-01-15"),
        "tie": _expense(client, h, category="Food", amount=300, date="2026-01-12"),
    }


def test_excluded_categories_leave_the_list_and_the_total(client, make_user):
    _, h = make_user()
    ids = _setup(client, h)

    out = _list(client, h, exclude_category=["trip "])
    assert out["total"] == 3 and ids["trip"] not in [e["id"] for e in out["items"]]

    out = _list(client, h, exclude_category=["TRIP", "Uncategorized"])
    assert sorted(e["id"] for e in out["items"]) == sorted([ids["food"], ids["tie"]]) and out["total"] == 2


def test_exclusion_combines_with_the_other_filters(client, make_user):
    _, h = make_user()
    ids = _setup(client, h)
    out = _list(client, h, exclude_category=["Trip"], date_from="2026-01-12", date_to="2026-01-31")
    assert sorted(e["id"] for e in out["items"]) == sorted([ids["none"], ids["tie"]])


def test_default_order_is_newest_first(client, make_user):
    _, h = make_user()
    ids = _setup(client, h)
    assert [e["id"] for e in _list(client, h)["items"]] == [ids["trip"], ids["none"], ids["tie"], ids["food"]]
    assert [e["id"] for e in _list(client, h, sort="date", order="asc")["items"]] == [ids["food"], ids["tie"], ids["none"], ids["trip"]]


def test_sorts_by_amount_either_way_with_newest_first_for_equal_amounts(client, make_user):
    _, h = make_user()
    ids = _setup(client, h)
    assert [e["id"] for e in _list(client, h, sort="amount", order="desc")["items"]] == [ids["trip"], ids["tie"], ids["food"], ids["none"]]
    assert [e["id"] for e in _list(client, h, sort="amount", order="asc")["items"]] == [ids["none"], ids["tie"], ids["food"], ids["trip"]]


def test_sort_applies_across_pages_and_rejects_unknown_values(client, make_user):
    _, h = make_user()
    ids = _setup(client, h)
    page1 = _list(client, h, sort="amount", order="desc", page=1, page_size=1)
    page2 = _list(client, h, sort="amount", order="desc", page=2, page_size=1)
    assert [page1["items"][0]["id"], page2["items"][0]["id"]] == [ids["trip"], ids["tie"]]
    assert client.get("/api/expenses", params={"sort": "colour"}, headers=h).status_code == 422
    assert client.get("/api/expenses", params={"order": "sideways"}, headers=h).status_code == 422


def test_sorts_by_text_columns_ignoring_case(client, make_user):
    _, h = make_user()
    a = _expense(client, h, category="Food", shop="coop", description="Zebra", date="2026-01-01")
    b = _expense(client, h, category="Bills", shop="ICA", description="apple", date="2026-01-02")
    c = _expense(client, h, category="Trip", shop="Axfood", description="Mango", date="2026-01-03")
    ids = lambda **kw: [e["id"] for e in _list(client, h, **kw)["items"]]
    assert ids(sort="description", order="asc") == [b, c, a]
    assert ids(sort="description", order="desc") == [a, c, b]
    assert ids(sort="shop", order="asc") == [c, a, b]
    assert ids(sort="category", order="asc") == [b, a, c]
