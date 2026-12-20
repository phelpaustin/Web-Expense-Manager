"""Categories left out of the overall budget (e.g. Trip). Category budgets are not affected."""
import datetime as dt
from decimal import Decimal

from app.logic import budget_risk as br
from app.logic import budgets as bl

TOTAL = "__total_monthly__"
TODAY = dt.date.today()


def _e(day, category, amount):
    return {"date": day, "category": category, "amount": Decimal(str(amount))}


# --- pure logic -----------------------------------------------------------------------------------

def test_without_categories_ignores_case_and_spacing_and_treats_blank_as_uncategorized():
    rows = [_e(TODAY, "Trip", 10), _e(TODAY, "Food", 20), _e(TODAY, "", 30), _e(TODAY, None, 40)]

    assert [r["amount"] for r in bl.without_categories(rows, [" trip "])] == [20, 30, 40]
    assert [r["amount"] for r in bl.without_categories(rows, ["Uncategorized"])] == [10, 20]
    assert bl.without_categories(rows, []) is rows and bl.without_categories(rows, None) is rows


def test_total_row_leaves_excluded_categories_out_but_category_rows_keep_them():
    month = TODAY.strftime("%Y-%m")
    rows = [_e(TODAY, "Trip", 700), _e(TODAY, "Food", 300)]
    budgets = {TOTAL: Decimal(1000), "Trip": Decimal(800)}

    status = {s["category"]: s for s in bl.calculate_budget_status(rows, budgets, month, ["Trip"])}

    assert status["Total"]["spent"] == Decimal("300.00") and status["Total"]["status"] == "ok"
    assert status["Trip"]["spent"] == Decimal("700.00")   # its own budget still measures it
    everything = {s["category"]: s for s in bl.calculate_budget_status(rows, budgets, month)}
    assert everything["Total"]["spent"] == Decimal("1000.00")


def test_period_status_excludes_spent_rollover_and_projection():
    last_month = (TODAY.replace(day=1) - dt.timedelta(days=1)).replace(day=1)
    rows = [_e(last_month, "Trip", 5000), _e(last_month, "Food", 400), _e(TODAY, "Trip", 900), _e(TODAY, "Food", 100)]

    with_trip = bl.period_budget_status(rows, Decimal(1000), "Monthly", True, TODAY)
    without = bl.period_budget_status(rows, Decimal(1000), "Monthly", True, TODAY, excluded=["trip"])

    assert without["spent"] == Decimal("100.00")
    assert without["rollover"] == Decimal("600.00")       # last month: 1000 - 400 (the trip is ignored)
    assert with_trip["spent"] == Decimal("1000.00") and with_trip["rollover"] == Decimal("-4400.00")


def test_risk_for_the_total_ignores_excluded_spending_but_not_for_a_category_budget():
    today = TODAY.replace(day=10)
    rows = [_e(today.replace(day=1), "Trip", 9000), _e(today.replace(day=1), "Food", 10)]
    statuses = bl.calculate_budget_status(rows, {"Trip": Decimal(10000)}, today.strftime("%Y-%m"), ["Trip"])
    period = bl.period_budget_status(rows, Decimal(500), "Monthly", False, today, excluded=["Trip"])

    result = br.budget_risk(rows, statuses, period, today=today, excluded=["Trip"])

    items = {i["category"]: i for i in result["items"]}
    assert items["Total"]["spent"] == Decimal("10.00") and items["Trip"]["spent"] == Decimal("9000.00")


# --- API ------------------------------------------------------------------------------------------

def _spend(client, h, category, amount, when=None):
    r = client.post("/api/expenses", json={"date": (when or TODAY).isoformat(), "category": category, "description": category,
                                           "amount": str(amount), "currency": "SEK"}, headers=h)
    assert r.status_code == 201, r.text


def _put(client, h, **config):
    r = client.put("/api/budgets/config", json={"period": "Monthly", "rollover": False, **config}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def test_every_category_counts_by_default(client, make_user):
    _, h = make_user()

    assert client.get("/api/budgets/config", headers=h).json() == {"period": "Monthly", "rollover": False, "excluded_categories": []}


def test_saving_the_list_uses_the_users_spelling_drops_duplicates_and_can_be_left_alone(client, make_user):
    _, h = make_user()
    client.post("/api/options/category", json={"name": "Trip"}, headers=h)

    saved = _put(client, h, excluded_categories=["trip", " TRIP ", "Uncategorized", "Gifts"])
    assert saved["excluded_categories"] == ["Trip", "Uncategorized", "Gifts"]

    # A request that does not mention the list (an older client) keeps it.
    assert _put(client, h, rollover=True)["excluded_categories"] == ["Trip", "Uncategorized", "Gifts"]
    assert client.get("/api/budgets/config", headers=h).json()["rollover"] is True

    assert _put(client, h, excluded_categories=[])["excluded_categories"] == []


def test_dashboard_overall_budget_skips_excluded_categories_and_matches_the_endpoint(client, make_user):
    _, h = make_user()
    client.put("/api/budgets", json={"category": TOTAL, "amount": "1000"}, headers=h)
    client.put("/api/budgets", json={"category": "Trip", "amount": "800"}, headers=h)
    _spend(client, h, "Trip", 900)
    _spend(client, h, "Food", 100)

    before = client.get("/api/dashboard", headers=h).json()
    assert Decimal(before["period_status"]["spent"]) == Decimal("1000.00")

    _put(client, h, excluded_categories=["Trip"])
    after = client.get("/api/dashboard", headers=h).json()
    standalone = client.get("/api/budgets/period-status", headers=h).json()

    assert Decimal(after["period_status"]["spent"]) == Decimal("100.00") and after["period_status"] == standalone
    rows = {b["category"]: b for b in after["budgets"]}
    assert Decimal(rows["Total"]["spent"]) == Decimal("100.00")
    assert Decimal(rows["Trip"]["spent"]) == Decimal("900.00")            # the Trip budget still counts Trip
    assert after["budget_risk"] == client.get("/api/budgets/risk", headers=h).json()
    assert client.get("/api/budgets/status", headers=h).json()[0]["spent"] == rows["Total"]["spent"]


def test_no_overall_budget_alert_when_only_an_excluded_category_is_over(client, make_user):
    _, h = make_user()
    client.put("/api/budgets", json={"category": TOTAL, "amount": "1000"}, headers=h)
    _spend(client, h, "Trip", 5000)

    def total_alerts():
        return [a for a in client.get("/api/alerts", headers=h).json() if a["id"] == "category:Total"]

    assert total_alerts()
    _put(client, h, excluded_categories=["Trip"])
    assert not total_alerts()


def test_the_list_survives_a_backup_and_restore(client, make_user):
    _, h = make_user()
    _put(client, h, excluded_categories=["Trip"])
    zipped = client.get("/api/backup", headers=h)
    assert zipped.status_code == 200

    _, other = make_user()
    r = client.post("/api/backup/restore", files={"file": ("b.zip", zipped.content, "application/zip")}, headers=other)

    assert r.status_code == 200, r.text
    assert client.get("/api/budgets/config", headers=other).json()["excluded_categories"] == ["Trip"]
