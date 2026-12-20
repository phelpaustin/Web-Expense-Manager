from sqlalchemy import Boolean, Column, Date, DateTime, Float, ForeignKey, Index, Integer, JSON, LargeBinary, Numeric, String, UniqueConstraint, text
from sqlalchemy.sql import expression

from app.db.database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, nullable=False, index=True)
    hashed_password = Column(String, nullable=False)
    name = Column(String, nullable=False, default="")
    password_reset_version = Column(Integer, nullable=False, default=0, server_default=text("0"))
    session_version = Column(Integer, nullable=False, default=0, server_default=text("0"))
    # Existing accounts remain trusted during the migration; password sign-ups
    # explicitly start unverified and must verify before receiving a session.
    email_verified = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    email_verification_version = Column(Integer, nullable=False, default=0, server_default=text("0"))
    alert_digest_signature = Column(String(64), nullable=True)


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    date = Column(Date, nullable=False, index=True)
    category = Column(String, nullable=False, index=True)
    subcategory = Column(String, nullable=False, default="")
    description = Column(String, nullable=False, default="")
    amount = Column(Numeric(12, 2), nullable=False)
    quantity = Column(Float, nullable=False, default=1.0)
    unit = Column(String, nullable=False, default="Count")
    shop = Column(String, nullable=False, default="")
    brand = Column(String, nullable=False, default="")
    currency = Column(String, nullable=False, default="SEK")
    price_per_unit = Column(Numeric(12, 4), nullable=False, default=0)
    group_id = Column(Integer, ForeignKey("groups.id"), nullable=True, index=True)
    # The bill (see PendingBill) this expense was created from, if any. Deleting the bill
    # keeps the expense and just clears the link.
    source_bill_id = Column(Integer, ForeignKey("pending_bills.id", ondelete="SET NULL"), nullable=True, index=True)
    # True for the single placeholder expense made by "Record total": the full bill amount
    # with no item breakdown. It is replaced by the real items when the bill is itemised.
    bill_total_only = Column(Boolean, nullable=False, default=False, server_default=expression.false())
    # The recurring template that posted this expense (None for anything entered by hand).
    # Deliberately not a foreign key: deleting or cancelling a template must not turn the
    # payments it already made back into everyday spending.
    recurring_template_id = Column(Integer, nullable=True, index=True)
    # Trip expenses only: the stretch of the trip this expense covers (a 3-night stay is paid on
    # one day but spans three). Both set or both null; null means "the day it was paid".
    covers_from = Column(Date, nullable=True)
    covers_to = Column(Date, nullable=True)


class UserOptions(Base):
    __tablename__ = "user_options"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, unique=True, index=True)
    categories = Column(JSON, nullable=False, default=list)
    subcategories = Column(JSON, nullable=False, default=dict)  # {category: [subcategory, ...]}
    units = Column(JSON, nullable=False, default=list)
    shops = Column(JSON, nullable=False, default=list)
    base_currency = Column(String, nullable=False, default="SEK")
    # Currency totals are shown in; NULL = follow base_currency (the default for new records).
    display_currency = Column(String, nullable=True)
    # Daily budget-alert digest email. Off after the user unsubscribes.
    alert_digest_enabled = Column(Boolean, nullable=False, default=True, server_default=expression.true())
    budget_period = Column(String, nullable=False, default="Monthly")
    budget_rollover = Column(Boolean, nullable=False, default=False)
    # Categories left out of the OVERALL budget (e.g. "Trip"); NULL/empty = every category counts.
    # Category budgets are unaffected: a budget set on a category always measures that category.
    budget_excluded_categories = Column(JSON, nullable=True, default=list)



class Budget(Base):
    __tablename__ = "budgets"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    # Category name; the overall budget uses the "__total_monthly__" sentinel.
    category = Column(String, nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    # No Python/DB default on purpose: every writer must say which currency the
    # amount is in (a silent "SEK" default is what caused mislabelled data).
    currency = Column(String, nullable=False)

    __table_args__ = (UniqueConstraint("user_id", "category", name="uq_user_category"),)


class Income(Base):
    __tablename__ = "income"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    date = Column(Date, nullable=False, index=True)
    amount = Column(Numeric(12, 2), nullable=False)
    source = Column(String, nullable=False, default="Income")
    note = Column(String, nullable=False, default="")
    currency = Column(String, nullable=False)


class RecurringTemplate(Base):
    __tablename__ = "recurring_templates"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    item = Column(String, nullable=False)
    category = Column(String, nullable=False, default="")
    amount = Column(Numeric(12, 2), nullable=False)
    frequency = Column(String, nullable=False, default="Monthly")
    note = Column(String, nullable=False, default="")
    auto_post = Column(Boolean, nullable=False, default=False)
    last_applied = Column(Date, nullable=True)
    schedule_anchor = Column(Date, nullable=True)
    currency = Column(String, nullable=False)


class PendingBill(Base):
    __tablename__ = "pending_bills"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    date = Column(Date, nullable=False, index=True)
    shop = Column(String, nullable=False, default="")
    amount = Column(Numeric(12, 2), nullable=False)
    note = Column(String, nullable=False, default="")
    # "pending"    = to itemise, no expense yet
    # "total_only" = recorded as one expense for the whole amount; can still be itemised
    # "itemised"   = broken down into its line items
    status = Column(String, nullable=False, default="pending")
    # Set on bulk import when (date, amount) matches an existing expense/pending bill.
    possible_duplicate = Column(Boolean, nullable=False, default=False)
    currency = Column(String, nullable=False)
    # "expenses" = this bill was made from expenses entered some other way (the Expenses page, an
    # import, a recurring item ...) so that every expense shows up on the Bills page. Its amount
    # follows its items and it disappears with them. NULL = a bill the user created or imported.
    origin = Column(String, nullable=True)
    # Identifies which expenses belong in a derived bill (see app/api/bill_sync.py). Unique per user.
    origin_key = Column(String, nullable=True)

    __table_args__ = (
        Index(
            "uq_pending_bills_origin_key",
            "user_id",
            "origin_key",
            unique=True,
            sqlite_where=text("origin_key IS NOT NULL"),
            postgresql_where=text("origin_key IS NOT NULL"),
        ),
    )


class Receipt(Base):
    __tablename__ = "receipts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    pending_bill_id = Column(Integer, ForeignKey("pending_bills.id"), nullable=False, index=True)
    filename = Column(String, nullable=False, default="receipt")
    content_type = Column(String, nullable=False, default="application/octet-stream")
    # The file lives either here (legacy / no object storage configured) or in object storage,
    # in which case `storage_key` names it and `data` is NULL. See app/core/receipt_storage.py.
    data = Column(LargeBinary, nullable=True)
    storage_key = Column(String, nullable=True)


class Trip(Base):
    """Legacy standalone trips table — superseded by Group(space_type='trip').
    Left unmapped-from going forward; existing rows are migrated into groups by
    the 0005 migration and this table is kept only as an untouched historical copy.
    """
    __tablename__ = "trips"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    destination = Column(String, nullable=False, default="")
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    budget = Column(Numeric(12, 2), nullable=True)
    currency = Column(String, nullable=False, default="SEK")
    status = Column(String, nullable=False, default="Planned")


class Group(Base):
    """An Expense Space: a shared expense-tracking space (household, business, trip, ...).

    A Group with space_type='trip' is a Trip: it can optionally sit under a
    parent_group_id (e.g. a "Goa Trip" filed under "Household") and carries a
    few trip-only fields (destination/dates/budget/currency/status). Trip
    membership is independent of the parent space's membership — inviting
    someone to a trip never exposes the parent space's other data.
    """
    __tablename__ = "groups"

    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    name = Column(String, nullable=False)
    # personal | household | business | rental | trip | custom
    space_type = Column(String, nullable=False, default="custom")
    parent_group_id = Column(Integer, ForeignKey("groups.id"), nullable=True, index=True)
    # Trip-only fields (unused for other space types):
    destination = Column(String, nullable=True)
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    budget = Column(Numeric(12, 2), nullable=True)
    currency = Column(String, nullable=True, default="SEK")
    status = Column(String, nullable=True, default="Planned")
    # Set only on rows created by the legacy-trips data migration, to make it idempotent.
    migrated_from_trip_id = Column(Integer, nullable=True, index=True)


class GroupMember(Base):
    __tablename__ = "group_members"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    role = Column(String, nullable=False, default="editor")  # "owner" | "admin" | "editor" | "viewer"
    # Per-member preference: how *this* member organises a shared space on their
    # own side (e.g. filing a shared trip under their own "Business" space, or
    # calling it something different locally). Purely organisational — it never
    # affects the underlying shared space or other members' views.
    local_name = Column(String, nullable=True)
    local_parent_group_id = Column(Integer, ForeignKey("groups.id"), nullable=True)

    __table_args__ = (UniqueConstraint("group_id", "user_id", name="uq_group_user"),)


class GroupInvite(Base):
    """A pending invite for an email that hasn't registered yet; claimed on signup."""
    __tablename__ = "group_invites"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id"), nullable=False, index=True)
    email = Column(String, nullable=False, index=True)
    invited_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    role = Column(String, nullable=False, default="editor")


class FxRate(Base):
    """Cached historical exchange rate: units of `currency` per 1 EUR on `rate_date`.

    Only final (immutable) rates are stored, one row per calendar day (weekends
    and holidays carry the previous business day's rate). Cross rates are
    derived from two EUR rows, so the table stays small.
    """
    __tablename__ = "fx_rates"

    id = Column(Integer, primary_key=True, index=True)
    rate_date = Column(Date, nullable=False)
    currency = Column(String(3), nullable=False)
    rate = Column(Numeric(20, 8), nullable=False)

    __table_args__ = (UniqueConstraint("rate_date", "currency", name="uq_fx_date_currency"),)


class ImportProfile(Base):
    """A saved statement mapping ("my bank's CSV"), found again by the file's header layout."""
    __tablename__ = "import_profiles"
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_import_profile_user_name"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(80), nullable=False)
    signature = Column(String(64), nullable=False, index=True)
    mapping = Column(JSON, nullable=False)


class IgnoredSubscription(Base):
    """A name the user said is not a subscription, so the subscription finder stops listing it."""
    __tablename__ = "ignored_subscriptions"
    __table_args__ = (UniqueConstraint("user_id", "key", name="uq_ignored_subscription_user_key"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    key = Column(String(200), nullable=False)   # name_key of the shop (or description)
    name = Column(String(200), nullable=False)  # as shown, to offer it back


class SignInEvent(Base):
    """One sign-in to an account, or one failed attempt with its password (see logic/sign_ins.py).

    Only accounts that exist get events; attempts on unknown addresses are not stored (they would let
    anyone fill the table and say nothing about the owner's account). Pruned to the newest rows.
    """
    __tablename__ = "sign_in_events"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    at = Column(DateTime(timezone=True), nullable=False, index=True)
    method = Column(String(20), nullable=False)  # "password" | "google"
    success = Column(Boolean, nullable=False)
    ip = Column(String(64), nullable=False, default="")
    user_agent = Column(String(300), nullable=False, default="")


class DismissedDuplicate(Base):
    """A group of lookalike entries the user has said is not a duplicate (see logic/unusual.py).

    `key` names the group, `count` is how many entries it had, so one more lookalike entry makes it
    show again. `day` is the group's date: rows older than the longest duplicate window are pruned.
    """
    __tablename__ = "dismissed_duplicates"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    key = Column(String(64), nullable=False)
    day = Column(Date, nullable=False)
    count = Column(Integer, nullable=False)

    __table_args__ = (UniqueConstraint("user_id", "key", name="uq_dismissed_duplicate_user_key"),)


class SavingsGoal(Base):
    """Something the user is saving towards: a target amount, optionally by a date.

    How much is saved is the sum of its contributions (deposits and withdrawals), all in the goal's
    own currency, so a goal never needs an exchange rate.
    """
    __tablename__ = "savings_goals"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    target_amount = Column(Numeric(12, 2), nullable=False)
    currency = Column(String, nullable=False)
    target_date = Column(Date, nullable=True)
    note = Column(String, nullable=False, default="")


class SavingsContribution(Base):
    """Money put towards a goal (positive) or taken back out of it (negative)."""
    __tablename__ = "savings_contributions"

    id = Column(Integer, primary_key=True, index=True)
    goal_id = Column(Integer, ForeignKey("savings_goals.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    date = Column(Date, nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    note = Column(String, nullable=False, default="")


class NameAlias(Base):
    """A user's own "treat these as the same" rule for item or shop names.

    Applied only when analysing (price tracker, shop comparison); the expenses
    themselves are never rewritten, so a rule can be undone by deleting it.
    `alias_key` is the normalised form of `alias` (see app.logic.names.name_key).
    Rules never chain: `canonical` is always a final name, not another alias.
    """
    __tablename__ = "name_aliases"
    __table_args__ = (UniqueConstraint("user_id", "kind", "alias_key", name="uq_name_alias_user_kind_key"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    kind = Column(String(8), nullable=False)  # "item" | "shop"
    alias = Column(String(200), nullable=False)
    alias_key = Column(String(200), nullable=False)
    canonical = Column(String(200), nullable=False)


# Registers the listener that keeps category spelling consistent (see that module).
from app.db import category_events  # noqa: E402,F401
