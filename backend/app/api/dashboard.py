"""One request for everything the dashboard shows.

The dashboard used to call seven endpoints at once (summary, trends, categories, budget
status, metrics, period status, alerts). Each loaded every expense and converted it to the
reporting currency on its own, so the same work ran seven times. This endpoint does it once
and builds each part with the same functions the individual endpoints use, so the numbers
are identical (the individual endpoints remain for other callers).
"""
import datetime

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.alerts import _alerts_for_user
from app.api.analytics import trends_payload
from app.api.budgets import excluded_categories, fetch_budgets
from app.api.deps import get_current_user
from app.api.expenses import fetch_expenses_in_reporting_currency_ex, summary_payload
from app.api.income import fetch_income_in_reporting_currency
from app.api.options import get_or_create_options, reporting_currency
from app.db import models
from app.db.database import get_db
from app.logic import analytics as analytics_logic
from app.logic import budgets as budgets_logic
from app.logic import budget_risk as budget_risk_logic
from app.logic import metrics as metrics_logic
from app.logic.budgets import TOTAL_BUDGET_KEY

router = APIRouter()


def _day(value) -> datetime.date:
    return value if isinstance(value, datetime.date) else datetime.date.fromisoformat(str(value)[:10])


def _on_or_before(rows: list[dict], as_of: datetime.date) -> list[dict]:
    return [r for r in rows if _day(r["date"]) <= as_of]


@router.get("/dashboard")
def dashboard(
    scope: str | None = None,
    space_ids: str | None = None,
    include_alerts: bool = True,
    as_of: datetime.date | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """summary, trends, categories, budget status, budget risk, metrics, period status and (optionally)
    alerts for the chosen scope. Alerts always cover every space, whatever the scope.

    `as_of` (a past date) shows the dashboard as it stood on that day: only expenses and income up to
    it count, and "this month" / the budget period are the ones containing it. It has no alerts, which
    are about today. A date that is not in the past is ignored."""
    opts = get_or_create_options(db, user.id)
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    income = fetch_income_in_reporting_currency(db, user.id)
    budgets = fetch_budgets(db, user.id)

    today = datetime.date.today()
    viewing_past = as_of is not None and as_of < today
    if viewing_past:
        expenses, income = _on_or_before(expenses, as_of), _on_or_before(income, as_of)
    day = as_of if viewing_past else today

    alerts = None
    if include_alerts and not viewing_past:
        all_spaces = (scope is None or scope == "all") and not space_ids
        alerts = _alerts_for_user(db, user.id, expenses if all_spaces else None, budgets, include_prices=True)

    excluded = excluded_categories(opts)
    category_statuses = budgets_logic.calculate_budget_status(expenses, budgets, f"{day.year:04d}-{day.month:02d}", excluded)
    period_status = budgets_logic.period_budget_status(
        expenses, budgets.get(TOTAL_BUDGET_KEY), opts.budget_period, opts.budget_rollover, when=day, excluded=excluded
    )
    payload = {
        "summary": summary_payload(expenses, unconverted, reporting_currency(opts)),
        "trends": trends_payload(expenses, day),
        "categories": analytics_logic.category_breakdown(expenses),
        "category_months": analytics_logic.category_by_month(expenses),
        "budgets": category_statuses,
        "metrics": metrics_logic.summary(expenses, income, day),
        "period_status": period_status,
        # The chance of exceeding each budget, from the same numbers as the budget bars.
        "budget_risk": budget_risk_logic.budget_risk(expenses, category_statuses, period_status, today=day, excluded=excluded),
        "alerts": alerts,
    }
    if viewing_past:
        payload["as_of"] = as_of.isoformat()  # absent for the live dashboard, whose sections match the standalone endpoints
    return payload
