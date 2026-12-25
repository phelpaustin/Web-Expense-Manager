"""Find entries that share exactly the same values in the fields the user picks.

Pure functions on plain dicts. Unlike `unusual.possible_duplicates` (a fixed rule with dismissals),
the user chooses which fields must match: any of date, amount, shop, description, category.
"""
from collections import defaultdict
from decimal import Decimal

FIELDS = ("date", "amount", "shop", "description", "category")
TEXT_FIELDS = ("shop", "description", "category")
MAX_GROUPS = 200


def _text(value) -> str:
    """Spelling and spacing don't make two entries different: 'ICA  Nära' equals 'ica nära'."""
    return " ".join(str(value or "").split()).casefold()


def parse_fields(raw: str | None) -> list[str]:
    """The comma-separated `fields` value as a list in a fixed order. Raises ValueError when empty or unknown."""
    picked = {part.strip().lower() for part in (raw or "").split(",") if part.strip()}
    unknown = sorted(picked - set(FIELDS))
    if unknown:
        raise ValueError(f"Unknown field: {', '.join(unknown)}")
    if not picked:
        raise ValueError("Pick at least one field to compare")
    return [f for f in FIELDS if f in picked]


def _key(expense: dict, fields: list[str]):
    """What must be equal, or None when the entry can't be compared (a picked text field is blank)."""
    parts = []
    for field in fields:
        if field == "date":
            parts.append(expense["date"])
        elif field == "amount":
            # The same number in another currency is a different amount.
            parts.append((Decimal(expense["amount"]).quantize(Decimal("0.01")), (expense.get("currency") or "").upper()))
        else:
            value = _text(expense.get(field))
            if not value:
                return None
            parts.append(value)
    return tuple(parts)


def find_duplicates(expenses: list[dict], fields: list[str], ignore_same_receipt: bool = True, max_groups: int = MAX_GROUPS) -> dict:
    """Groups of two or more entries with equal values in every picked field.

    With `ignore_same_receipt`, identical lines inside ONE receipt (two avocados on one bill) are one
    purchase, not a duplicate, so a group needs entries from at least two different purchases.
    Entries in a group are oldest-entered first (lowest id); groups are newest first.
    Returns {"groups": [...], "group_count", "entry_count", "truncated"}.
    """
    buckets: dict[tuple, list[dict]] = defaultdict(list)
    for expense in expenses:
        key = _key(expense, fields)
        if key is not None:
            buckets[key].append(expense)

    groups = []
    for key, members in buckets.items():
        if len(members) < 2:
            continue
        if ignore_same_receipt:
            purchases = {("bill", m["source_bill_id"]) if m.get("source_bill_id") else ("entry", m["id"]) for m in members}
            if len(purchases) < 2:
                continue
        members = sorted(members, key=lambda m: m["id"])
        groups.append({"matched": {f: members[0][f] for f in fields if f != "amount"} | (
            {"amount": members[0]["amount"], "currency": members[0].get("currency")} if "amount" in fields else {}),
            "entries": members})
    groups.sort(key=lambda g: (g["entries"][0]["date"], g["entries"][0]["id"]), reverse=True)
    total_entries = sum(len(g["entries"]) for g in groups)
    return {
        "groups": groups[:max_groups],
        "group_count": len(groups),
        "entry_count": total_entries,
        "truncated": len(groups) > max_groups,
    }
