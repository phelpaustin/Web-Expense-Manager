"""Undoing "edit together": the update answers with what it replaced; bulk-restore puts it back."""
from tests.test_expenses_bulk_update import _bulk, _expense, _row
from tests.test_group_member_data import _group_with_member
from tests.test_trip_days import _trip


def _restore(client, h, previous):
    return client.post("/api/expenses/bulk-restore", json={"items": previous}, headers=h)


def test_the_update_returns_the_old_values_of_only_the_changed_fields(client, make_user):
    _, h = make_user()
    a = _expense(client, h, shop="ICA", description="milk")

    r = _bulk(client, h, {"ids": [a], "changes": {"category": "Food", "shop": "Coop"}})

    assert r.json()["previous"] == [{"id": a, "values": {"category": "Uncategorized", "shop": "ICA"}}]


def test_restoring_puts_every_expense_back_as_it_was(client, make_user):
    _, h = make_user()
    ids = [_expense(client, h, shop=s, description=f"item {n}") for n, s in enumerate(["ICA", "Coop", "Lidl"])]
    before = [_row(i) for i in ids]
    done = _bulk(client, h, {"ids": ids, "changes": {"category": "Food", "shop": "Hemköp", "description": "x"}}).json()
    assert _row(ids[0])["shop"] == "Hemköp"

    r = _restore(client, h, done["previous"])

    assert r.status_code == 200 and r.json() == {"restored": 3, "skipped": 0}
    assert [_row(i) for i in ids] == before


def test_undo_of_a_filter_based_edit_restores_exactly_the_rows_it_changed(client, make_user):
    _, h = make_user()
    union = [_expense(client, h, date=f"2026-0{m}-15") for m in (1, 2)]
    other = _expense(client, h, shop="ICA", description="milk", category="Food")
    done = _bulk(client, h, {"filters": {"search": "union"}, "changes": {"category": "Membership"}}).json()

    _restore(client, h, done["previous"])

    assert [_row(i)["category"] for i in union] == ["Uncategorized"] * 2 and _row(other)["category"] == "Food"


def test_moving_to_a_space_and_back_restores_the_trip_days(client, make_user):
    _, h = make_user()
    trip = _trip(client, h)
    home = client.post("/api/groups", json={"name": "Home", "space_type": "household"}, headers=h).json()["id"]
    e = _expense(client, h, group_id=trip, date="2026-06-26")
    assert client.put(f"/api/expenses/{e}", json={"covers_from": "2026-06-26", "covers_to": "2026-06-28"}, headers=h).status_code == 200
    done = _bulk(client, h, {"ids": [e], "changes": {"group_id": home}}).json()
    assert _row(e)["group_id"] == home
    assert done["previous"][0]["values"]["covers_from"] == "2026-06-26"

    assert _restore(client, h, done["previous"]).status_code == 200

    assert _row(e)["group_id"] == trip
    got = next(r for r in client.get(f"/api/trips/{trip}/expenses", headers=h).json() if r["id"] == e)
    assert (got["covers_from"], got["covers_to"]) == ("2026-06-26", "2026-06-28")


def test_an_expense_deleted_since_is_skipped_and_the_rest_restored(client, make_user):
    _, h = make_user()
    a, b = _expense(client, h), _expense(client, h)
    done = _bulk(client, h, {"ids": [a, b], "changes": {"category": "Food"}}).json()
    assert client.delete(f"/api/expenses/{a}", headers=h).status_code == 204

    r = _restore(client, h, done["previous"])

    assert r.json() == {"restored": 1, "skipped": 1} and _row(b)["category"] == "Uncategorized"


def test_someone_elses_expense_stops_the_whole_restore(client, make_user):
    _, mine = make_user()
    _, theirs = make_user()
    a, b = _expense(client, mine), _expense(client, theirs)
    _bulk(client, mine, {"ids": [a], "changes": {"category": "Food"}})

    r = _restore(client, mine, [
        {"id": a, "values": {"category": "Uncategorized"}},
        {"id": b, "values": {"category": "Hacked"}},
    ])

    assert r.status_code == 200 and r.json() == {"restored": 1, "skipped": 1}  # b is invisible to them: skipped
    assert _row(b)["category"] == "Uncategorized" and _row(a)["category"] == "Uncategorized"


def test_a_viewer_cannot_restore_in_a_space(client, make_user):
    gid, (_, oh), (_, vh) = _group_with_member(client, make_user, role="viewer")
    e = _expense(client, oh, group_id=gid)

    r = _restore(client, vh, [{"id": e, "values": {"category": "Hacked"}}])

    assert r.status_code in (403, 404) and _row(e)["category"] == "Uncategorized"


def test_needs_login_and_something_to_restore(client, make_user):
    _, h = make_user()
    assert client.post("/api/expenses/bulk-restore", json={"items": []}).status_code == 401
    assert _restore(client, h, []).status_code == 422
    assert _restore(client, h, [{"id": 1, "values": {}}]).status_code == 422
    assert _restore(client, h, [{"id": 1, "values": {"category": None}}]).status_code == 422
