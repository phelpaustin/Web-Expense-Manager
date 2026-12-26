"""The dashboard as it stood on a past day (the year / month picker on the Dashboard page)."""
import datetime as dt

from tests.test_expenses_bulk_update import _expense

THIS_YEAR = dt.date.today().year


def _dash(client, h, **params):
    r = client.get("/api/dashboard", params=params, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _setup(client, h, period="Annual"):
    last = THIS_YEAR - 1
    _expense(client, h, category="Food", amount=300, date=f"{last}-03-10")
    _expense(client, h, category="Food", amount=200, date=f"{last}-11-20")
    _expense(client, h, category="Food", amount=50, date=f"{THIS_YEAR}-01-02")
    client.post("/api/income", json={"date": f"{last}-11-25", "amount": "1000", "source": "Job", "currency": "SEK"}, headers=h)
    client.put("/api/budgets", json={"category": "__total_monthly__", "amount": "1000"}, headers=h)
    client.put("/api/budgets/config", json={"period": period, "rollover": False}, headers=h)
    return last


def test_without_as_of_nothing_changes(client, make_user):
    _, h = make_user()
    _setup(client, h)
    now = _dash(client, h)
    assert "as_of" not in now
    assert float(now["summary"]["total"]) == 550
    assert "as_of" not in _dash(client, h, as_of=f"{THIS_YEAR + 1}-06-30")  # a future day is ignored


def test_a_past_year_counts_only_what_had_happened_by_its_end(client, make_user):
    _, h = make_user()
    last = _setup(client, h)
    past = _dash(client, h, as_of=f"{last}-12-31")

    assert past["as_of"] == f"{last}-12-31"
    assert float(past["summary"]["total"]) == 500          # this year's January spending is not in it
    assert past["period_status"]["label"] == f"YTD through December {last}" and float(past["period_status"]["spent"]) == 500
    assert [m["month"] for m in past["trends"]["monthly"]] == [f"{last}-03", f"{last}-11"]
    assert past["trends"]["current_month"] == f"{last}-12"
    assert past["alerts"] is None


def test_a_past_month_gets_that_months_category_budgets_and_figures(client, make_user):
    _, h = make_user()
    last = _setup(client, h, period="Monthly")
    client.put("/api/budgets", json={"category": "Food", "amount": "400"}, headers=h)

    nov = _dash(client, h, as_of=f"{last}-11-30")
    food = next(b for b in nov["budgets"] if b["category"] == "Food")
    assert float(food["spent"]) == 200
    assert float(nov["metrics"]["this_month_spent"]) == 200 and float(nov["metrics"]["this_month_income"]) == 1000
    assert nov["period_status"]["label"].startswith("November") and float(nov["period_status"]["spent"]) == 200

    dec = _dash(client, h, as_of=f"{last}-12-31")
    assert float(next(b for b in dec["budgets"] if b["category"] == "Food")["spent"]) == 0


def test_past_view_respects_scope_and_login(client, make_user):
    _, h = make_user()
    last = _setup(client, h)
    assert float(_dash(client, h, as_of=f"{last}-12-31", scope="personal")["summary"]["total"]) == 500
    assert client.get("/api/dashboard", params={"as_of": f"{last}-12-31"}).status_code == 401
    assert client.get("/api/dashboard", params={"as_of": "soon"}, headers=h).status_code == 422
