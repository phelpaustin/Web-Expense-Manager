import hashlib
import hmac
import json
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.api.aliases import load_alias_maps
from app.api.budgets import excluded_categories, fetch_budgets
from app.api.options import get_or_create_options
from app.api.expenses import fetch_expenses_in_reporting_currency
from app.core.config import settings
from app.core.email import send_email
from app.core.rate_limit import limiter
from app.core.security import create_unsubscribe_token, decode_unsubscribe_token
from app.db.database import get_db
from app.db import models
from app.logic import alerts as alerts_logic
from app.logic import budgets as budgets_logic
from app.logic import budget_risk as budget_risk_logic
from app.logic import names, price_tracker
from app.logic.budgets import TOTAL_BUDGET_KEY

router = APIRouter()
log = logging.getLogger("alerts")


def _alerts_for_user(
    db: Session,
    user_id: int,
    expenses: list[dict] | None = None,
    budgets: dict | None = None,
    include_prices: bool = False,
) -> list[dict]:
    """Current alerts: budget alerts, and with `include_prices` also items that went up in price.

    `expenses` (all spaces, converted) and `budgets` may be passed in when the caller already
    has them, to avoid loading and converting everything again. The daily digest email stays
    budget-only (it is called without `include_prices`); the bell shows both.
    """
    if expenses is None:
        expenses = fetch_expenses_in_reporting_currency(db, user_id)
    if budgets is None:
        budgets = fetch_budgets(db, user_id)
    opts = get_or_create_options(db, user_id)

    excluded = excluded_categories(opts)
    category_statuses = budgets_logic.calculate_budget_status(expenses, budgets, excluded=excluded)
    period_status = budgets_logic.period_budget_status(
        expenses, budgets.get(TOTAL_BUDGET_KEY), opts.budget_period, opts.budget_rollover, excluded=excluded
    )
    risk = budget_risk_logic.budget_risk(expenses, category_statuses, period_status, excluded=excluded)
    alerts = alerts_logic.generate_alerts(category_statuses, period_status, risk)
    if include_prices:
        item_aliases, shop_aliases = load_alias_maps(db, user_id)
        # Only recent purchases matter, so only those are renamed by the user's merges.
        priced = names.canonicalise(price_tracker.rows_for_price_rises(expenses), item_aliases, shop_aliases)
        alerts += alerts_logic.price_rise_alerts(price_tracker.price_rises(priced))
        alerts.sort(key=lambda a: alerts_logic.SEVERITY_RANK[a["severity"]], reverse=True)
    return alerts


@router.get("/alerts")
def get_alerts(
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    return _alerts_for_user(db, user.id, include_prices=True)


def unsubscribe_link(user_id: int) -> str:
    return f"{settings.frontend_url.rstrip('/')}/unsubscribe?token={create_unsubscribe_token(str(user_id))}"


def _digest_body(alerts: list[dict], unsubscribe_url: str = "") -> str:
    lines = [f"- [{a['severity'].upper()}] {a['message']}" for a in alerts]
    body = "Your budget alerts:\n\n" + "\n".join(lines)
    if unsubscribe_url:
        body += f"\n\n--\nDon't want these emails? Unsubscribe: {unsubscribe_url}"
    return body


class UnsubscribeIn(BaseModel):
    token: str


@router.post("/alerts/unsubscribe")
@limiter.limit("30/hour")
def unsubscribe_digest(request: Request, payload: UnsubscribeIn, db: Session = Depends(get_db)):
    """One-click unsubscribe from the digest email. Authenticated by the signed link
    token alone (the person clicking may not be signed in). Safe to repeat."""
    subject = decode_unsubscribe_token(payload.token)
    user = db.get(models.User, int(subject)) if subject and subject.isdigit() else None
    if user is None:
        raise HTTPException(status_code=400, detail="This unsubscribe link is invalid or has expired.")
    opts = get_or_create_options(db, user.id)
    opts.alert_digest_enabled = False
    db.commit()
    return {"message": "You will no longer receive budget alert emails."}


def _digest_signature(alerts: list[dict]) -> str:
    """Fingerprint active alert identities and severities, not changing amounts."""
    active = sorted((str(alert.get("id", "")), str(alert.get("severity", ""))) for alert in alerts)
    payload = json.dumps(active, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


@router.post("/alerts/send-digest")
@limiter.limit("30/minute")  # the secret is the only protection, so guessing it must be slow
def send_alert_digest(
    request: Request,
    db: Session = Depends(get_db),
    x_cron_secret: str = Header(default=""),
):
    """Email every user their current budget alerts (if any). Meant to be called
    by an external scheduler (e.g. a daily GitHub Actions cron), not the frontend —
    protected by a shared secret instead of a user login.
    """
    if not settings.cron_secret or not hmac.compare_digest(
        x_cron_secret.encode(), settings.cron_secret.encode()
    ):
        raise HTTPException(status_code=403, detail="Invalid or missing cron secret")

    sent, skipped, failed = 0, 0, 0
    for user in db.query(models.User).all():
        # One user's problem (bad data, FX outage, email error) must not stop
        # the digest for everyone else.
        try:
            if not get_or_create_options(db, user.id).alert_digest_enabled:
                skipped += 1
                continue
            alerts = _alerts_for_user(db, user.id)
            if not alerts:
                if user.alert_digest_signature is not None:
                    user.alert_digest_signature = None
                    db.commit()
                skipped += 1
                continue
            signature = _digest_signature(alerts)
            if signature == user.alert_digest_signature:
                skipped += 1
                continue
            link = unsubscribe_link(user.id)
            if send_email(
                user.email,
                "Your budget alerts",
                _digest_body(alerts, link),
                headers={"List-Unsubscribe": f"<{link}>"},
            ):
                user.alert_digest_signature = signature
                db.commit()
                sent += 1
            else:
                skipped += 1
        except Exception:  # noqa: BLE001 — isolate per-user failures
            db.rollback()
            failed += 1
            log.exception("Alert digest failed for user id=%s", user.id)
    return {"users_emailed": sent, "users_skipped": skipped, "users_failed": failed}
