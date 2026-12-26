import datetime

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api import bill_sync
from app.api.deps import get_current_user, get_user_group_ids
from app.db.database import get_db
from app.db import models
from app.api.aliases import load_alias_maps
from app.api.expenses import (
    _visible_expenses_query,
    fetch_expenses,
    fetch_expenses_in_reporting_currency,
    fetch_expenses_in_reporting_currency_ex,
)
from app.api.income import fetch_income_in_reporting_currency
from app.api.options import convert_rows, get_reporting_currency
from app.logic import analytics as analytics_logic
from app.logic import category_change as category_change_logic
from app.logic import forecast as forecast_logic
from app.logic import budgets as budgets_logic
from app.logic import metrics as metrics_logic
from app.logic import movers as movers_logic
from app.logic import recurring_costs as recurring_costs_logic
from app.logic import members as members_logic
from app.logic import patterns as patterns_logic
from app.logic import duplicate_finder as duplicate_finder_logic
from app.logic import unusual as unusual_logic
from app.logic import period_compare as period_compare_logic
from app.logic import spending_mix as spending_mix_logic
from app.logic import shop_scorecard as shop_scorecard_logic
from app.logic import names, price_tracker

router = APIRouter()


@router.get("/analytics/trends")
def analytics_trends(
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    return trends_payload(fetch_expenses_in_reporting_currency(db, user.id, scope, space_ids))


def trends_payload(expenses: list[dict], today: datetime.date | None = None) -> dict:
    """Monthly totals and change for converted expenses (shared with /dashboard).

    The forecast has its own endpoint (/analytics/forecast): a range and a track record.
    """
    monthly = analytics_logic.monthly_totals(expenses)
    return {
        "monthly": monthly,
        "change": analytics_logic.month_over_month_change(monthly, today),
        # Month still in progress: excluded from the change above.
        "current_month": analytics_logic.current_month_key(today),
    }


@router.get("/analytics/overview-charts")
def analytics_overview_charts(
    exclude: list[str] = Query(default_factory=list, max_length=500),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """The Insights > Overview spending trend and cash flow with some categories left out.

    `exclude` is repeated once per category (names may contain commas). Matching ignores case and
    spacing and a blank category is "Uncategorized", as for the overall budget. Income is never
    filtered: it has no category, so cash flow shows the chosen spending against all income.
    With nothing excluded the result equals the dashboard's `trends` and `metrics.cash_flow`.
    """
    expenses = budgets_logic.without_categories(fetch_expenses_in_reporting_currency(db, user.id, scope, space_ids), exclude)
    income = fetch_income_in_reporting_currency(db, user.id)
    return {"trends": trends_payload(expenses), "cash_flow": metrics_logic.summary(expenses, income)["cash_flow"]}


@router.get("/analytics/categories")
def analytics_categories(
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    return analytics_logic.category_breakdown(fetch_expenses_in_reporting_currency(db, user.id, scope, space_ids))


@router.get("/analytics/forecast")
def analytics_forecast(
    top: int = Query(default=forecast_logic.DEFAULT_TOP, ge=1, le=20),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Forecast of this month's baseline spending (without one-offs), with a range and a backtest.

    The method is chosen by testing several on your own recent months; the range is how far
    off it has really been. Needs 3 finished months for a number, 7 for a range. See
    app.logic.forecast for the details.
    """
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    result = forecast_logic.forecast(expenses, top=top)
    result["currency"] = get_reporting_currency(db, user.id)
    # Expenses left out because their currency has no exchange rate (same as the other totals).
    result["unconverted_count"] = unconverted
    return result


@router.get("/analytics/spending-mix")
def analytics_spending_mix(
    months: int = Query(default=spending_mix_logic.DEFAULT_MONTHS, ge=1, le=spending_mix_logic.MAX_MONTHS),
    top: int = Query(default=spending_mix_logic.MAX_ONE_OFFS, ge=1, le=50),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Month by month: how much spending is committed, everyday, or a one-off.

    Committed means posted by a recurring template. A one-off is a purchase well above what is
    usual for its category (see app.logic.spending_mix). The three parts of each month add up
    to its total.
    """
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    result = spending_mix_logic.spending_mix(expenses, months=months, top=top)
    result["currency"] = get_reporting_currency(db, user.id)
    # Expenses left out because their currency has no exchange rate (same as the other totals).
    result["unconverted_count"] = unconverted
    return result


@router.get("/analytics/category-change")
def analytics_category_change(
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    top: int = Query(default=category_change_logic.DEFAULT_TOP, ge=1, le=50),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Which categories explain the change in spending versus the month before.

    `month` is YYYY-MM; by default the last finished month (the pair behind the
    dashboard's "vs previous month" figure). The month in progress is compared like for
    like: its days so far against the same days of the month before.
    """
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    chosen = month or category_change_logic.default_month(expenses)
    result = category_change_logic.category_change(expenses, chosen, top=top)
    result["currency"] = get_reporting_currency(db, user.id)
    # Expenses left out because their currency has no exchange rate (same as the other totals).
    result["unconverted_count"] = unconverted
    return result


@router.get("/analytics/compare")
def analytics_compare(
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """A month against last month, the same month last year, and your 3-month average.

    `month` is YYYY-MM; by default the last finished month (as in /analytics/category-change).
    The month in progress is compared like for like, days so far against the same days.
    A comparison with no history behind it comes back with `available: false`.
    """
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    chosen = month or period_compare_logic.default_month(expenses)
    result = period_compare_logic.period_compare(expenses, chosen)
    result["currency"] = get_reporting_currency(db, user.id)
    # Expenses left out because their currency has no exchange rate (same as the other totals).
    result["unconverted_count"] = unconverted
    return result


@router.get("/analytics/movers")
def analytics_movers(
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    top: int = Query(default=movers_logic.DEFAULT_TOP, ge=1, le=20),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """The categories and shops that rose most, fell most, or are new, against the month before.

    `month` is YYYY-MM; by default the last finished month. The month in progress is compared
    like for like (days so far against the same days). Shop names follow the user's saved
    merges, as on the shop scorecard.
    """
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    item_aliases, shop_aliases = load_alias_maps(db, user.id)
    rows = names.canonicalise(shop_scorecard_logic.with_bill_shops(expenses), item_aliases, shop_aliases)
    chosen = month or movers_logic.default_month(rows)
    result = movers_logic.movers(rows, chosen, top=top)
    result["currency"] = get_reporting_currency(db, user.id)
    result["unconverted_count"] = unconverted
    return result


@router.get("/analytics/recurring-costs")
def analytics_recurring_costs(
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """What the user's recurring payments cost per month and per year, with next due dates and
    price rises (what a template posted last against what it posted before).

    Recurring templates are personal, so there is no space scope. Totals are in the reporting
    currency; a template whose currency has no exchange rate is left out and counted.
    """
    today = datetime.date.today()
    templates = db.query(models.RecurringTemplate).filter(models.RecurringTemplate.user_id == user.id).all()
    rows = [
        {"id": t.id, "item": t.item, "category": t.category, "frequency": t.frequency, "last_applied": t.last_applied,
         "schedule_anchor": t.schedule_anchor, "native_amount": t.amount, "native_currency": t.currency,
         "date": today, "amount": t.amount, "currency": t.currency}
        for t in templates
    ]
    converted, unconverted = convert_rows(db, user.id, rows)
    posted = (
        db.query(models.Expense.id, models.Expense.recurring_template_id, models.Expense.date,
                 models.Expense.amount, models.Expense.currency)
        .filter(models.Expense.user_id == user.id, models.Expense.recurring_template_id.in_([t.id for t in templates] or [0]))
        .all()
    )
    payments = [{"id": p.id, "template_id": p.recurring_template_id, "date": p.date, "amount": p.amount, "currency": p.currency}
                for p in posted]
    result = recurring_costs_logic.recurring_costs(converted, payments, today)
    result["currency"] = get_reporting_currency(db, user.id)
    result["unconverted_count"] = unconverted
    return result


@router.get("/analytics/unusual")
def analytics_unusual(
    recent_days: int = Query(default=unusual_logic.DEFAULT_RECENT_DAYS, ge=1, le=366),
    duplicate_days: int = Query(default=unusual_logic.DEFAULT_DUPLICATE_DAYS, ge=1, le=366),
    top: int = Query(default=10, ge=1, le=50),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Spending worth a second look: recent expenses far above the usual for their category, and
    entries that may have been recorded twice (same date, amount, description and shop).

    Payments posted by a recurring template are never flagged as unusual, and lines of one bill
    count as one entry for duplicates. Amounts are in the reporting currency.
    """
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)

    def receipt_bills(ids: set) -> set:
        # A bill the user created or imported is a receipt, and so is one they put together by hand
        # (Add by bill, Edit items: explicit key). A bill filed automatically from an expense is
        # one entry or, from before purchases were separate, unrelated ones: not a receipt.
        found: set = set()
        wanted = sorted(ids)
        for i in range(0, len(wanted), 500):
            rows = db.query(models.PendingBill.id).filter(
                models.PendingBill.id.in_(wanted[i : i + 500]),
                or_(models.PendingBill.origin.is_(None), models.PendingBill.origin_key.like(f"{bill_sync.EXPLICIT_PREFIX}%")),
            )
            found.update(r[0] for r in rows)
        return found

    dismissed = {k: c for k, c in db.query(models.DismissedDuplicate.key, models.DismissedDuplicate.count).filter(models.DismissedDuplicate.user_id == user.id)}
    return {
        "unusual": unusual_logic.unusual_expenses(expenses, recent_days=recent_days, top=top),
        "duplicates": unusual_logic.possible_duplicates(
            expenses, recent_days=duplicate_days, top=top, receipt_bills=receipt_bills, dismissed=dismissed
        ),
        "currency": get_reporting_currency(db, user.id),
        "unconverted_count": unconverted,
    }


# The most entries one search looks through; a search over more says so instead of guessing.
DUPLICATE_FINDER_ROWS = 50000


@router.get("/analytics/duplicate-finder")
def analytics_duplicate_finder(
    fields: str = Query(default="date,amount,shop", description="Comma-separated: date, amount, shop, description, category"),
    date_from: datetime.date | None = None,
    date_to: datetime.date | None = None,
    ignore_same_receipt: bool = True,
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Entries that have exactly the same values in every field you pick (e.g. date + amount + shop).

    Amounts are compared as stored, in the entry's own currency. An entry with a blank shop,
    description or category is not compared on that field. Nothing is changed.
    """
    try:
        picked = duplicate_finder_logic.parse_fields(fields)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err))
    query = _visible_expenses_query(db, user.id, scope, space_ids)
    if query is None:
        rows = []
    else:
        if date_from:
            query = query.filter(models.Expense.date >= date_from)
        if date_to:
            query = query.filter(models.Expense.date <= date_to)
        rows = query.order_by(models.Expense.id).limit(DUPLICATE_FINDER_ROWS + 1).all()
    searched_everything = len(rows) <= DUPLICATE_FINDER_ROWS
    expenses = [
        {
            "id": e.id, "date": e.date, "amount": e.amount, "currency": e.currency, "shop": e.shop or "",
            "description": e.description or "", "category": e.category or "", "source_bill_id": e.source_bill_id,
            "recurring": e.recurring_template_id is not None, "bill_total_only": bool(e.bill_total_only),
        }
        for e in rows[:DUPLICATE_FINDER_ROWS]
    ]
    result = duplicate_finder_logic.find_duplicates(expenses, picked, ignore_same_receipt)
    result.update(fields=picked, searched=len(expenses), searched_everything=searched_everything)
    return result


@router.get("/analytics/patterns")
def analytics_patterns(
    months: int = Query(default=patterns_logic.DEFAULT_MONTHS, ge=1, le=36),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """When you spend: average per calendar day for each weekday and for each part of the month
    (days 1-7, 8-14, 15-21, 22-31) over the last `months` months. Payments posted by a recurring
    template are left out. Amounts are in the reporting currency."""
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    return {
        **patterns_logic.spending_patterns(expenses, months=months),
        "currency": get_reporting_currency(db, user.id),
        "unconverted_count": unconverted,
    }


def _selected_group_ids(db: Session, user_id: int, scope: str | None, space_ids: str | None) -> list[int]:
    """The shared spaces a scope / space_ids selection covers (the same choice the expense queries
    make), limited to spaces the user belongs to. Personal expenses are not in any space."""
    mine = get_user_group_ids(db, user_id)
    if space_ids:
        wanted = []
        for part in (p.strip() for p in space_ids.split(",")):
            if part.isdigit() and int(part) in mine:
                wanted.append(int(part))
        return sorted(set(wanted))
    if scope == "personal":
        return []
    if scope and scope != "all":
        return [int(scope)] if scope.isdigit() and int(scope) in mine else []
    return sorted(set(mine))


@router.get("/analytics/members")
def analytics_members(
    date_from: datetime.date | None = None,
    date_to: datetime.date | None = None,
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Who paid for how much in the selected shared spaces, from `date_from` to `date_to` (both
    inclusive, either may be left out): per member a total, share, count, average and top
    categories; a member-by-category table; and spending per month by member. Every current member
    is listed, spending nothing included. Amounts are in the reporting currency.

    Only expenses filed in a shared space count. Anyone who can see a space can already see its
    expenses, so this shows nothing that member could not already see.
    """
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from must not be after date_to")
    group_ids = _selected_group_ids(db, user.id, scope, space_ids)
    spaces = (
        db.query(models.Group.id, models.Group.name, models.Group.space_type).filter(models.Group.id.in_(group_ids)).order_by(models.Group.name).all()
        if group_ids else []
    )
    members: list[dict] = []
    if group_ids:
        rows = (
            db.query(models.User.id, models.User.name, models.User.email)
            .join(models.GroupMember, models.GroupMember.user_id == models.User.id)
            .filter(models.GroupMember.group_id.in_(group_ids))
            .distinct()
            .all()
        )
        members = [{"user_id": r[0], "name": r[1], "email": r[2]} for r in rows]
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids) if group_ids else ([], 0)
    result = members_logic.spending_by_member(expenses, members, date_from, date_to)
    for m in result["members"]:
        m["is_me"] = m["user_id"] == user.id
    return {
        **result,
        "spaces": [{"id": r[0], "name": r[1], "space_type": r[2]} for r in spaces],
        "currency": get_reporting_currency(db, user.id),
        "unconverted_count": unconverted,
    }


MAX_DISMISSED = 1000
# The longest window the duplicates list can look back over, plus some slack: a dismissal for a group
# older than that can never be shown again, so it is dropped.
DISMISSAL_KEEP_DAYS = 400


class DismissDuplicate(BaseModel):
    key: str = Field(pattern=r"^[0-9a-f]{64}$")      # the group's `key` from /analytics/unusual
    day: datetime.date                                # the group's date
    count: int = Field(ge=2, le=1000)                 # how many entries it has now


@router.post("/analytics/duplicates/dismiss")
def dismiss_duplicates(
    payload: DismissDuplicate,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Say a group of lookalike entries is not a duplicate. It stays out of the list until one more
    lookalike entry is added. Personal to the user: another member of a space decides for themselves."""
    mine = db.query(models.DismissedDuplicate).filter(models.DismissedDuplicate.user_id == user.id)
    mine.filter(models.DismissedDuplicate.day < datetime.date.today() - datetime.timedelta(days=DISMISSAL_KEEP_DAYS)).delete(synchronize_session=False)
    row = mine.filter(models.DismissedDuplicate.key == payload.key).first()
    if row is None:
        if mine.count() >= MAX_DISMISSED:
            raise HTTPException(status_code=400, detail=f"You can keep up to {MAX_DISMISSED} dismissed duplicates; bring some back first")
        db.add(models.DismissedDuplicate(user_id=user.id, key=payload.key, day=payload.day, count=payload.count))
    else:
        row.day, row.count = payload.day, payload.count
    db.commit()
    return {"dismissed": True, "key": payload.key, "count": payload.count}


@router.delete("/analytics/duplicates/dismiss/{key}", status_code=204)
def undo_dismiss_duplicates(
    key: str = Path(pattern=r"^[0-9a-f]{64}$"),
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Bring a dismissed group back into the list. Quietly does nothing if it was not dismissed."""
    db.query(models.DismissedDuplicate).filter(
        models.DismissedDuplicate.user_id == user.id, models.DismissedDuplicate.key == key
    ).delete(synchronize_session=False)
    db.commit()


@router.get("/analytics/shops")
def analytics_shop_scorecard(
    months: int = Query(default=shop_scorecard_logic.DEFAULT_MONTHS, ge=0, le=60),
    scope: str | None = None,
    space_ids: str | None = None,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Spend, visits and relative price level per shop over the last `months` months.

    `months=0` means all time. Shop and item names follow the user's saved merges, and
    names that differ only by case or spacing are one name.
    """
    expenses, unconverted = fetch_expenses_in_reporting_currency_ex(db, user.id, scope, space_ids)
    item_aliases, shop_aliases = load_alias_maps(db, user.id)
    # Bill totals name their shop in the description; make that the shop before the user's
    # shop merges are applied, so a merge covers them too.
    rows = names.canonicalise(shop_scorecard_logic.with_bill_shops(expenses), item_aliases, shop_aliases)
    result = shop_scorecard_logic.shop_scorecard(rows, months=months)
    result["currency"] = get_reporting_currency(db, user.id)
    result["unconverted_count"] = unconverted
    return result


def _price_rows(db: Session, user: models.User, item: str | None = None) -> tuple[list[dict], dict[str, str]]:
    """The user's expenses with their saved item/shop merges applied, plus the item
    aliases (so a request naming an old spelling still finds its merged item).

    With `item`, only that item's purchases are converted and returned (the detail views
    need one item, not every expense). Merged names are still decided from everything, so
    the result for that item is exactly what the full list would contain for it.
    """
    item_aliases, shop_aliases = load_alias_maps(db, user.id)
    rows, _ = convert_rows(
        db,
        user.id,
        # A bill recorded as a total is a shop trip, not an item's price: leave it out up front.
        [e for e in fetch_expenses(db, user.id) if not e["bill_total_only"]],
        select=lambda usable: names.canonicalise(usable, item_aliases, shop_aliases, only_item=item),
    )
    return rows, item_aliases


@router.get("/analytics/price-trends")
def analytics_price_trends(
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    return price_tracker.price_trends(_price_rows(db, user)[0])


@router.get("/analytics/price-trends/cheapest-shops")
def analytics_cheapest_shops(
    months: int = Query(default=price_tracker.DEFAULT_CHEAPEST_MONTHS, ge=0, le=120),
    top: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Items where a shop you use less is cheaper than the one you usually buy them at.

    The same product is compared (item, unit, category and brand), with prices per base unit
    averaged per shop over the last `months` months (0 = all time). Names follow the user's
    saved merges.
    """
    result = price_tracker.cheapest_shops(_price_rows(db, user)[0], months=months, top=top)
    result["currency"] = get_reporting_currency(db, user.id)
    return result


@router.get("/analytics/price-trends/rises")
def analytics_price_rises(
    recent_days: int = Query(default=price_tracker.DEFAULT_RECENT_DAYS, ge=1, le=366),
    min_rise_pct: float = Query(default=price_tracker.DEFAULT_RISE_PCT, ge=0, le=1000),
    top: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """Items that went up in price at the shop you bought them at, in the last `recent_days` days.

    The newest purchase of the same product at the same shop (item, unit, category, brand, shop)
    is set against the average of the earlier ones; names follow the user's saved merges.
    """
    result = price_tracker.price_rises(_price_rows(db, user)[0], recent_days=recent_days, min_rise_pct=min_rise_pct, top=top)
    result["currency"] = get_reporting_currency(db, user.id)
    return result


@router.get("/analytics/price-trends/shops")
def analytics_price_shop_comparison(
    item: str,
    unit: str | None = None,
    category: str | None = None,
    brand: str | None = None,
    shop: list[str] | None = Query(default=None),
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    rows, item_aliases = _price_rows(db, user, item)
    return price_tracker.shop_comparison(rows, names.resolve_name(item, item_aliases), unit, category, brand, shop)


@router.get("/analytics/price-trends/history")
def analytics_price_history(
    item: str,
    unit: str | None = None,
    category: str | None = None,
    brand: str | None = None,
    shop: list[str] | None = Query(default=None),
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    rows, item_aliases = _price_rows(db, user, item)
    return price_tracker.price_history(rows, names.resolve_name(item, item_aliases), unit, category, brand, shop)


@router.get("/analytics/price-trends/detail")
def analytics_price_detail(
    item: str,
    unit: str | None = None,
    category: str | None = None,
    brand: str | None = None,
    shop: list[str] | None = Query(default=None),
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    """One item's comparison, optionally narrowed to a brand and to the shops to include.

    Leave `brand` out for every brand (`brand=` alone means "no brand recorded") and
    leave `shop` out for every shop (repeat it to include only those shops).
    """
    rows, item_aliases = _price_rows(db, user, item)
    return price_tracker.price_detail(rows, names.resolve_name(item, item_aliases), unit, category, brand, shop)
