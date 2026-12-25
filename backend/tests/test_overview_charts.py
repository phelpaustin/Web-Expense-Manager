"""Insights > Overview: the spending trend and cash flow with chosen categories left out."""
from tests.test_expenses_bulk_update import _expense


def _charts(client, h, *exclude, **params):
    r = client.get("/api/analytics/overview-charts", params={"exclude": list(exclude), **params}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _month(charts, key="2026-01"):
    trend = {m["month"]: float(m["total"]) for m in charts["trends"]["monthly"]}
    flow = {m["month"]: m for m in charts["cash_flow"]}
    return trend.get(key), flow.get(key)


def _setup(client, h):
    _expense(client, h, category="Food", amount=300)
    _expense(client, h, category="Trip", amount=700)
    _expense(client, h, category="Uncategorized", amount=50)
    client.post("/api/income", json={"date": "2026-01-25", "amount": "1000", "source": "Job", "currency": "SEK"}, headers=h)


def test_nothing_excluded_matches_the_dashboard(client, make_user):
    _, h = make_user()
    _setup(client, h)
    charts = _charts(client, h)
    dash = client.get("/api/dashboard", headers=h).json()
    assert charts["trends"] == dash["trends"]
    assert charts["cash_flow"] == dash["metrics"]["cash_flow"]


def test_excluded_categories_leave_both_charts_but_income_stays(client, make_user):
    _, h = make_user()
    _setup(client, h)

    trend, flow = _month(_charts(client, h, "Trip"))
    assert trend == 350
    assert float(flow["expenses"]) == 350 and float(flow["income"]) == 1000 and float(flow["cash_flow"]) == 650

    trend, flow = _month(_charts(client, h, "trip ", "Uncategorized"))
    assert trend == 300 and float(flow["expenses"]) == 300


def test_excluding_everything_leaves_income_only(client, make_user):
    _, h = make_user()
    _setup(client, h)
    charts = _charts(client, h, "Food", "Trip", "Uncategorized")
    assert charts["trends"]["monthly"] == []
    assert [float(m["income"]) for m in charts["cash_flow"]] == [1000] and float(charts["cash_flow"][0]["expenses"]) == 0


def test_category_names_with_commas_are_kept_whole(client, make_user):
    _, h = make_user()
    _expense(client, h, category="Food, drink", amount=40)
    _expense(client, h, category="Food", amount=60)
    assert _month(_charts(client, h, "Food, drink"))[0] == 60


def test_follows_the_scope_and_needs_login(client, make_user):
    _, h = make_user()
    _expense(client, h, category="Food", amount=10)
    assert _month(_charts(client, h, scope="personal"))[0] == 10
    assert client.get("/api/analytics/overview-charts").status_code == 401
