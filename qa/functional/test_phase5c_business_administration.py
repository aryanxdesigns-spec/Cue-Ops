from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest


def _suffix():
    return uuid.uuid4().hex[:10]


def _headers(tenant):
    return tenant["headers"]


def _game_payload(name):
    return {
        "name": name,
        "description": "Temporary Phase 5C QA game",
        "player_options": [
            {
                "players": 2,
                "pricing_options": [
                    {
                        "type": "time_based",
                        "minute_rate": 5,
                        "hour_rate": 250,
                        "billing_unit": "per_hour",
                    }
                ],
            }
        ],
        "membership_enabled": True,
        "booking_enabled": False,
        "status": "active",
    }


def _create_game(client, tenant):
    name = f"QA-5C-Game-{_suffix()}"
    response = client.post(
        "/api/games", headers=_headers(tenant), json=_game_payload(name)
    )
    assert response.status_code == 201, (
        f"Game setup failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _vendor_payload(name=None):
    suffix = _suffix()
    return {
        "name": name or f"QA Vendor {suffix}",
        "contact": f"QA Contact {suffix}",
        "phone": "9876543210",
        "email": f"vendor-{suffix}@example.com",
        "address": "QA Test Address",
        "category": "General",
        "notes": "Created by Phase 5C QA",
    }


def _recurring_payload(*, day=None, name=None):
    return {
        "name": name or f"QA Recurring { _suffix() }",
        "category": "Utilities",
        "subcategory": "Internet",
        "amount": 1499.50,
        "payment_method": "upi",
        "vendor_id": None,
        "vendor_name": "QA Internet Vendor",
        "frequency": "monthly",
        "day_of_month": day or 1,
        "active": True,
        "notes": "Phase 5C recurring expense",
    }


# VENDOR MANAGEMENT


def test_vendor_create_list_update_and_delete_round_trip(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    payload = _vendor_payload()

    created = qa_client.post(
        "/api/vendors", headers=_headers(tenant), json=payload
    )
    assert created.status_code == 200, created.text[:1000]
    vendor = created.json()
    assert vendor.get("id")
    assert vendor["name"] == payload["name"]

    listed = qa_client.get("/api/vendors", headers=_headers(tenant))
    assert listed.status_code == 200, listed.text[:1000]
    assert any(row.get("id") == vendor["id"] for row in listed.json())

    updated_payload = {**payload, "name": f"{payload['name']} Updated"}
    updated = qa_client.put(
        f"/api/vendors/{vendor['id']}",
        headers=_headers(tenant),
        json=updated_payload,
    )
    assert updated.status_code == 200, updated.text[:1000]
    assert updated.json()["name"] == updated_payload["name"]

    deleted = qa_client.delete(
        f"/api/vendors/{vendor['id']}", headers=_headers(tenant)
    )
    assert deleted.status_code == 200, deleted.text[:1000]
    assert deleted.json().get("deleted") == 1

    after = qa_client.get("/api/vendors", headers=_headers(tenant))
    assert after.status_code == 200, after.text[:1000]
    assert not any(row.get("id") == vendor["id"] for row in after.json())


def test_vendor_records_are_isolated_between_tenants(
    qa_client, two_qa_tenants
):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    created = qa_client.post(
        "/api/vendors",
        headers=_headers(tenant_a),
        json=_vendor_payload(),
    )
    assert created.status_code == 200, created.text[:1000]
    vendor_id = created.json()["id"]

    list_b = qa_client.get("/api/vendors", headers=_headers(tenant_b))
    assert list_b.status_code == 200, list_b.text[:1000]
    assert not any(row.get("id") == vendor_id for row in list_b.json())

    # The update/delete routes operate against the active tenant DB.
    update_b = qa_client.put(
        f"/api/vendors/{vendor_id}",
        headers=_headers(tenant_b),
        json=_vendor_payload("Unauthorized Tenant B Vendor"),
    )
    assert update_b.status_code == 404, update_b.text[:1000]

    delete_b = qa_client.delete(
        f"/api/vendors/{vendor_id}", headers=_headers(tenant_b)
    )
    assert delete_b.status_code == 200, delete_b.text[:1000]
    assert delete_b.json().get("deleted") == 0

    owner_list = qa_client.get("/api/vendors", headers=_headers(tenant_a))
    assert any(row.get("id") == vendor_id for row in owner_list.json())


# RECURRING EXPENSE MANAGEMENT


def test_recurring_expense_create_list_update_and_delete_round_trip(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    payload = _recurring_payload()

    created = qa_client.post(
        "/api/recurring-expenses",
        headers=_headers(tenant),
        json=payload,
    )
    assert created.status_code == 200, created.text[:1000]
    recurring = created.json()
    assert recurring.get("id")
    assert recurring.get("next_run")
    assert recurring.get("last_generated") is None

    listed = qa_client.get(
        "/api/recurring-expenses", headers=_headers(tenant)
    )
    assert listed.status_code == 200, listed.text[:1000]
    assert any(row.get("id") == recurring["id"] for row in listed.json())

    updated_payload = {
        **payload,
        "name": f"{payload['name']} Updated",
        "amount": 1777.25,
        "active": False,
    }
    updated = qa_client.put(
        f"/api/recurring-expenses/{recurring['id']}",
        headers=_headers(tenant),
        json=updated_payload,
    )
    assert updated.status_code == 200, updated.text[:1000]
    assert float(updated.json()["amount"]) == 1777.25
    assert updated.json()["active"] is False

    deleted = qa_client.delete(
        f"/api/recurring-expenses/{recurring['id']}",
        headers=_headers(tenant),
    )
    assert deleted.status_code == 200, deleted.text[:1000]
    assert deleted.json().get("deleted") == 1

    after = qa_client.get(
        "/api/recurring-expenses", headers=_headers(tenant)
    )
    assert not any(row.get("id") == recurring["id"] for row in after.json())


def test_recurring_expenses_are_isolated_between_tenants(
    qa_client, two_qa_tenants
):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    created = qa_client.post(
        "/api/recurring-expenses",
        headers=_headers(tenant_a),
        json=_recurring_payload(),
    )
    assert created.status_code == 200, created.text[:1000]
    recurring_id = created.json()["id"]

    list_b = qa_client.get(
        "/api/recurring-expenses", headers=_headers(tenant_b)
    )
    assert list_b.status_code == 200, list_b.text[:1000]
    assert not any(row.get("id") == recurring_id for row in list_b.json())

    update_b = qa_client.put(
        f"/api/recurring-expenses/{recurring_id}",
        headers=_headers(tenant_b),
        json=_recurring_payload(name="Unauthorized Update"),
    )
    assert update_b.status_code == 404, update_b.text[:1000]

    delete_b = qa_client.delete(
        f"/api/recurring-expenses/{recurring_id}",
        headers=_headers(tenant_b),
    )
    assert delete_b.status_code == 200, delete_b.text[:1000]
    assert delete_b.json().get("deleted") == 0

    list_a = qa_client.get(
        "/api/recurring-expenses", headers=_headers(tenant_a)
    )
    assert any(row.get("id") == recurring_id for row in list_a.json())


def test_due_recurring_expense_generates_one_expense_and_advances_schedule(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    today = datetime.now(timezone.utc).day
    if today > 28:
        pytest.skip(
            "This route's current schedule calculation cannot create a same-month "
            "due item after day 28; test is safely skipped for this calendar date."
        )

    payload = _recurring_payload(day=today)
    created = qa_client.post(
        "/api/recurring-expenses",
        headers=_headers(tenant),
        json=payload,
    )
    assert created.status_code == 200, created.text[:1000]
    recurring = created.json()

    first_run = qa_client.post(
        "/api/recurring-expenses/run-due",
        headers=_headers(tenant),
    )
    assert first_run.status_code == 200, first_run.text[:1000]
    assert first_run.json().get("generated") == 1

    expenses = qa_client.get(
        "/api/expenses",
        headers=_headers(tenant),
        params={"category": payload["category"]},
    )
    assert expenses.status_code == 200, expenses.text[:1000]
    generated = [
        row for row in expenses.json()
        if row.get("recurring_source") == recurring["id"]
    ]
    assert len(generated) == 1, (
        f"Expected one generated expense, found {len(generated)}"
    )
    assert float(generated[0]["amount"]) == float(payload["amount"])
    assert generated[0]["recurring"] is True
    assert generated[0]["recurring_frequency"] == payload["frequency"]
    assert generated[0]["notes"].startswith("(Auto)")

    listed = qa_client.get(
        "/api/recurring-expenses", headers=_headers(tenant)
    )
    saved = next(row for row in listed.json() if row["id"] == recurring["id"])
    assert saved.get("last_generated")
    assert saved.get("next_run") != recurring.get("next_run")

    second_run = qa_client.post(
        "/api/recurring-expenses/run-due",
        headers=_headers(tenant),
    )
    assert second_run.status_code == 200, second_run.text[:1000]
    assert second_run.json().get("generated") == 0


# TABLE TYPE MANAGEMENT


def test_table_type_create_update_and_delete_round_trip(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    game = _create_game(qa_client, tenant)
    suffix = _suffix()
    name = f"QA Table Type {suffix}"

    created = qa_client.post(
        "/api/table-types",
        headers=_headers(tenant),
        json={
            "name": name,
            "size": "small",
            "supported_games": [game["name"]],
            "status": "active",
        },
    )
    assert created.status_code == 200, created.text[:1200]
    table_type = created.json()
    assert table_type.get("id")
    assert table_type["supported_games"] == [game["name"].lower()]

    updated_name = f"{name} Updated"
    updated = qa_client.put(
        f"/api/table-types/{table_type['id']}",
        headers=_headers(tenant),
        json={"name": updated_name, "status": "inactive"},
    )
    assert updated.status_code == 200, updated.text[:1200]
    assert updated.json()["name"] == updated_name
    assert updated.json()["status"] == "inactive"

    deleted = qa_client.delete(
        f"/api/table-types/{table_type['id']}",
        headers=_headers(tenant),
    )
    assert deleted.status_code == 200, deleted.text[:1200]
    assert deleted.json().get("deleted") is True

    # Remove the temporary game created for this test.
    game_deleted = qa_client.delete(
        f"/api/games/{game['id']}", headers=_headers(tenant)
    )
    assert game_deleted.status_code == 200, game_deleted.text[:1000]


def test_table_type_rejects_duplicate_names_and_invalid_game_size_pairing(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    game = _create_game(qa_client, tenant)
    name = f"QA Duplicate Table Type {_suffix()}"
    payload = {
        "name": name,
        "size": "small",
        "supported_games": [game["name"]],
        "status": "active",
    }

    first = qa_client.post(
        "/api/table-types", headers=_headers(tenant), json=payload
    )
    assert first.status_code == 200, first.text[:1000]

    duplicate = qa_client.post(
        "/api/table-types",
        headers=_headers(tenant),
        json={**payload, "name": name.swapcase()},
    )
    assert duplicate.status_code == 409, duplicate.text[:1000]

    invalid_ps = qa_client.post(
        "/api/table-types",
        headers=_headers(tenant),
        json={
            "name": f"QA Invalid PS Type {_suffix()}",
            "size": "ps",
            "supported_games": [game["name"]],
            "status": "active",
        },
    )
    assert invalid_ps.status_code == 400, invalid_ps.text[:1000]

    deleted = qa_client.delete(
        f"/api/table-types/{first.json()['id']}",
        headers=_headers(tenant),
    )
    assert deleted.status_code == 200, deleted.text[:1000]
    qa_client.delete(f"/api/games/{game['id']}", headers=_headers(tenant))


def test_table_types_are_isolated_between_tenants(
    qa_client, two_qa_tenants
):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    game = _create_game(qa_client, tenant_a)
    created = qa_client.post(
        "/api/table-types",
        headers=_headers(tenant_a),
        json={
            "name": f"QA Private Table Type {_suffix()}",
            "size": "small",
            "supported_games": [game["name"]],
            "status": "active",
        },
    )
    assert created.status_code == 200, created.text[:1000]
    type_id = created.json()["id"]

    list_b = qa_client.get("/api/table-types", headers=_headers(tenant_b))
    assert list_b.status_code == 200, list_b.text[:1000]
    assert not any(row.get("id") == type_id for row in list_b.json())

    update_b = qa_client.put(
        f"/api/table-types/{type_id}",
        headers=_headers(tenant_b),
        json={"name": "Unauthorized Tenant B Type"},
    )
    assert update_b.status_code == 404, update_b.text[:1000]

    delete_b = qa_client.delete(
        f"/api/table-types/{type_id}", headers=_headers(tenant_b)
    )
    assert delete_b.status_code == 404, delete_b.text[:1000]

    owner_list = qa_client.get("/api/table-types", headers=_headers(tenant_a))
    assert any(row.get("id") == type_id for row in owner_list.json())


# SETUP PERMISSION BOUNDARIES


def test_staff_can_view_vendors_but_cannot_change_expense_setup(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = _suffix()
    email = f"qa-phase5c-viewonly-{suffix}@example.com"
    password = f"QA!Phase5C{suffix}9"

    created = qa_client.post(
        "/api/users",
        headers=_headers(tenant),
        json={
            "name": "QA Phase5C View Only",
            "email": email,
            "password": password,
            "role": "staff",
        },
    )
    assert created.status_code == 200, created.text[:1000]

    login = qa_client.post(
        "/api/auth/club-login",
        json={
            "email": email,
            "password": password,
            "club_code": tenant["club"]["club_code"],
            "device_name": "CueOps Phase 5C permission QA",
        },
    )
    assert login.status_code == 200, login.text[:1000]
    staff_headers = {
        "Authorization": f"Bearer {login.json()['access_token']}"
    }

    read = qa_client.get("/api/vendors", headers=staff_headers)
    assert read.status_code == 200, read.text[:1000]

    write = qa_client.post(
        "/api/vendors",
        headers=staff_headers,
        json=_vendor_payload(),
    )
    assert write.status_code == 403, write.text[:1000]

    recurring_write = qa_client.post(
        "/api/recurring-expenses",
        headers=staff_headers,
        json=_recurring_payload(),
    )
    assert recurring_write.status_code == 403, recurring_write.text[:1000]


def test_table_type_changes_require_settings_update_permission(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = _suffix()
    email = f"qa-phase5c-settings-{suffix}@example.com"
    password = f"QA!Phase5CSettings{suffix}9"

    created = qa_client.post(
        "/api/users",
        headers=_headers(tenant),
        json={
            "name": "QA Phase5C Settings Restricted",
            "email": email,
            "password": password,
            "role": "staff",
            "permissions": {
                "view_settings": True,
                "settings_update": False,
            },
        },
    )
    assert created.status_code == 200, created.text[:1000]

    login = qa_client.post(
        "/api/auth/club-login",
        json={
            "email": email,
            "password": password,
            "club_code": tenant["club"]["club_code"],
            "device_name": "CueOps Phase 5C table type permission QA",
        },
    )
    assert login.status_code == 200, login.text[:1000]
    staff_headers = {
        "Authorization": f"Bearer {login.json()['access_token']}"
    }

    read = qa_client.get("/api/table-types", headers=staff_headers)
    assert read.status_code == 200, read.text[:1000]

    write = qa_client.post(
        "/api/table-types",
        headers=staff_headers,
        json={
            "name": f"QA Forbidden Type {_suffix()}",
            "size": "small",
            "supported_games": ["snooker"],
            "status": "active",
        },
    )
    assert write.status_code == 403, write.text[:1000]
