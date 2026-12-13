from __future__ import annotations

import uuid

import pytest


def _suffix():
    return uuid.uuid4().hex[:10]


def _create_customer(client, tenant, *, name=None, mobile=None,
                     initial_amount=0, initial_balance_type="advance"):
    suffix = _suffix()
    payload = {
        "name": name or f"QA Customer {suffix}",
        "mobile": mobile or f"9{uuid.uuid4().int % 10**9:09d}",
        "initial_amount": initial_amount,
        "initial_balance_type": initial_balance_type,
        "initial_method": "cash",
    }
    response = client.post("/api/credit/customers",
                           headers=tenant["headers"], json=payload)
    assert response.status_code == 200, (
        f"Customer creation failed: {response.status_code} {response.text[:1200]}"
    )
    body = response.json()
    customer = body.get("customer", body)
    assert customer.get("id"), f"Missing customer id: {body}"
    return customer


def _create_staff(client, tenant):
    suffix = _suffix()
    email = f"qa-phase5a-{suffix}@example.com"
    password = f"QA!StaffPass{suffix}9"
    response = client.post("/api/users", headers=tenant["headers"], json={
        "name": f"QA Staff {suffix}",
        "email": email,
        "password": password,
        "role": "staff",
    })
    assert response.status_code == 200, (
        f"Staff creation failed: {response.status_code} {response.text[:1200]}"
    )
    return {"id": response.json()["id"], "email": email, "password": password}


def _valid_game_pricing():
    return {
        "snooker": {
            "players": {str(n): 100 + n * 10 for n in range(2, 7)},
            "extra_minute": 2,
        },
        "mini_snooker": {
            "players": {str(n): 60 + n * 10 for n in range(2, 7)},
            "extra_minute": 1,
        },
        "pool": {"package_30": 50, "package_60": 90},
        "ps5": {"hourly_rate": 120},
        "rd_price": 20,
    }


# CUSTOMER MANAGEMENT


def test_customer_create_and_detail_are_persisted(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    detail = qa_client.get(
        f"/api/credit/customers/{customer['id']}", headers=tenant["headers"]
    )
    assert detail.status_code == 200, detail.text[:1000]
    assert detail.json()["customer"]["id"] == customer["id"]
    assert detail.json()["customer"]["name"] == customer["name"]
    assert detail.json()["customer"]["mobile"] == customer["mobile"]


def test_customer_search_matches_name_and_mobile(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    suffix = _suffix()
    name = f"QA Searchable {suffix}"
    mobile = f"8{uuid.uuid4().int % 10**9:09d}"
    customer = _create_customer(qa_client, tenant, name=name, mobile=mobile)

    for term in (suffix, mobile[-6:]):
        response = qa_client.get(
            "/api/credit/customers", headers=tenant["headers"],
            params={"search": term},
        )
        assert response.status_code == 200, response.text[:1000]
        assert any(row.get("id") == customer["id"] for row in response.json())


@pytest.mark.parametrize("limit", [0, 251])
def test_customer_list_rejects_out_of_range_limit(
    qa_client, two_qa_tenants, limit
):
    response = qa_client.get(
        "/api/credit/customers",
        headers=two_qa_tenants["a"]["headers"],
        params={"limit": limit},
    )
    assert response.status_code == 422, response.text[:1000]


@pytest.mark.parametrize("payload,expected", [
    ({"name": "   ", "mobile": "9876543210", "initial_amount": 0}, 400),
    ({"name": "QA Invalid Mobile", "mobile": "1234567890",
      "initial_amount": 0}, 422),
    ({"name": "QA Negative Amount", "mobile": "9876543210",
      "initial_amount": -1}, 422),
])
def test_customer_create_rejects_invalid_fields(
    qa_client, two_qa_tenants, payload, expected
):
    response = qa_client.post(
        "/api/credit/customers",
        headers=two_qa_tenants["a"]["headers"],
        json=payload,
    )
    assert response.status_code == expected, response.text[:1000]


def test_customer_update_normalizes_name_and_rejects_invalid_values(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    new_name = f"QA Renamed {_suffix()}"

    updated = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant["headers"], json={"name": f"  {new_name}  "},
    )
    assert updated.status_code == 200, updated.text[:1000]
    assert updated.json()["name"] == new_name

    blank = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant["headers"], json={"name": "   "},
    )
    assert blank.status_code in (400, 422), blank.text[:1000]

    invalid_mobile = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant["headers"], json={"mobile": "123"},
    )
    assert invalid_mobile.status_code == 400, invalid_mobile.text[:1000]


def test_customer_can_be_deactivated_without_being_deleted(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    response = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant["headers"], json={"status": "inactive"},
    )
    assert response.status_code == 200, response.text[:1000]
    assert response.json()["status"] == "inactive"

    listed = qa_client.get(
        "/api/credit/customers", headers=tenant["headers"],
        params={"search": customer["mobile"]},
    )
    assert listed.status_code == 200, listed.text[:1000]
    assert any(row.get("id") == customer["id"] for row in listed.json())


@pytest.mark.parametrize("balance_type", ["outstanding", "advance"])
def test_customer_with_open_balance_cannot_be_deleted(
    qa_client, two_qa_tenants, balance_type
):
    tenant = two_qa_tenants["a"]
    customer = _create_customer(
        qa_client, tenant, initial_amount=125,
        initial_balance_type=balance_type,
    )
    response = qa_client.delete(
        f"/api/credit/customers/{customer['id']}", headers=tenant["headers"]
    )
    assert response.status_code == 409, (
        f"{balance_type} customer should not be deletable: "
        f"{response.status_code} {response.text[:1000]}"
    )


def test_zero_balance_customer_is_soft_deleted_and_hidden_from_list(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    deleted = qa_client.delete(
        f"/api/credit/customers/{customer['id']}", headers=tenant["headers"]
    )
    assert deleted.status_code == 200, deleted.text[:1000]
    assert deleted.json().get("success") is True

    listed = qa_client.get(
        "/api/credit/customers", headers=tenant["headers"],
        params={"search": customer["mobile"]},
    )
    assert listed.status_code == 200, listed.text[:1000]
    assert not any(row.get("id") == customer["id"] for row in listed.json())


# STAFF MANAGEMENT


def test_staff_create_rejects_duplicate_email(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)
    duplicate = qa_client.post("/api/users", headers=tenant["headers"], json={
        "name": "QA Duplicate Staff",
        "email": staff["email"].upper(),
        "password": f"QA!AnotherPass{_suffix()}9",
        "role": "staff",
    })
    assert duplicate.status_code == 400, duplicate.text[:1000]


def test_staff_name_update_normalizes_and_validates(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)
    new_name = f"QA Updated {_suffix()}"

    updated = qa_client.put(
        f"/api/users/{staff['id']}/name", headers=tenant["headers"],
        json={"name": f"  {new_name}  "},
    )
    assert updated.status_code == 200, updated.text[:1000]
    assert updated.json()["name"] == new_name

    blank = qa_client.put(
        f"/api/users/{staff['id']}/name", headers=tenant["headers"],
        json={"name": "   "},
    )
    assert blank.status_code == 400, blank.text[:1000]

    too_long = qa_client.put(
        f"/api/users/{staff['id']}/name", headers=tenant["headers"],
        json={"name": "N" * 61},
    )
    assert too_long.status_code == 400, too_long.text[:1000]


def test_staff_password_reset_updates_login_credentials(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)
    new_password = f"QA!ResetPass{_suffix()}9"

    reset = qa_client.put(
        f"/api/users/{staff['id']}/password", headers=tenant["headers"],
        json={"password": new_password},
    )
    assert reset.status_code == 200, reset.text[:1000]

    login = qa_client.post("/api/auth/club-login", json={
        "email": staff["email"], "password": new_password,
        "club_code": tenant["club"]["club_code"],
        "device_name": "CueOps Phase 5A password test",
    })
    assert login.status_code == 200, login.text[:1000]
    assert login.json().get("access_token")


def test_staff_delete_removes_user_from_admin_list(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)
    deleted = qa_client.delete(
        f"/api/users/{staff['id']}", headers=tenant["headers"]
    )
    assert deleted.status_code == 200, deleted.text[:1000]
    assert deleted.json().get("deleted") == 1

    users = qa_client.get("/api/users", headers=tenant["headers"])
    assert users.status_code == 200, users.text[:1000]
    assert not any(row.get("id") == staff["id"] for row in users.json())


def test_admin_cannot_delete_own_user(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    response = qa_client.delete(
        f"/api/users/{tenant['user']['id']}", headers=tenant["headers"]
    )
    assert response.status_code == 400, response.text[:1000]


def test_staff_admin_routes_return_not_found_for_unknown_user(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    missing_id = f"qa-missing-{_suffix()}"

    name = qa_client.put(
        f"/api/users/{missing_id}/name", headers=tenant["headers"],
        json={"name": "QA Missing User"},
    )
    assert name.status_code == 404, name.text[:1000]

    password = qa_client.put(
        f"/api/users/{missing_id}/password", headers=tenant["headers"],
        json={"password": f"QA!ResetPass{_suffix()}9"},
    )
    assert password.status_code == 404, password.text[:1000]

    permissions = qa_client.put(
        f"/api/users/{missing_id}/permissions", headers=tenant["headers"],
        json={"permissions": {"view_tables": True}},
    )
    assert permissions.status_code == 404, permissions.text[:1000]


# SETTINGS


def test_game_pricing_settings_can_be_read_updated_and_persisted(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    current = qa_client.get(
        "/api/settings/game-pricing", headers=tenant["headers"]
    )
    assert current.status_code == 200, current.text[:1000]

    pricing = _valid_game_pricing()
    updated = qa_client.put(
        "/api/settings/game-pricing", headers=tenant["headers"],
        json={"pricing": pricing},
    )
    assert updated.status_code == 200, updated.text[:1200]
    assert updated.json()["snooker"]["players"]["2"] == float(
        pricing["snooker"]["players"]["2"]
    )
    assert updated.json()["ps5"]["hourly_rate"] == 120.0

    reread = qa_client.get(
        "/api/settings/game-pricing", headers=tenant["headers"]
    )
    assert reread.status_code == 200, reread.text[:1000]
    assert reread.json()["pool"]["package_60"] == 90.0


def test_game_pricing_rejects_negative_rates(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    pricing = _valid_game_pricing()
    pricing["snooker"]["players"]["2"] = -1
    response = qa_client.put(
        "/api/settings/game-pricing", headers=tenant["headers"],
        json={"pricing": pricing},
    )
    assert response.status_code == 400, response.text[:1000]


def test_settings_write_requires_settings_update_permission(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = _suffix()
    email = f"qa-settings-{suffix}@example.com"
    password = f"QA!SettingsPass{suffix}9"

    created = qa_client.post("/api/users", headers=tenant["headers"], json={
        "name": "QA Settings Restricted",
        "email": email,
        "password": password,
        "role": "staff",
        "permissions": {"view_settings": True, "settings_update": False},
    })
    assert created.status_code == 200, created.text[:1000]

    login = qa_client.post("/api/auth/club-login", json={
        "email": email, "password": password,
        "club_code": tenant["club"]["club_code"],
        "device_name": "CueOps Phase 5A settings permission test",
    })
    assert login.status_code == 200, login.text[:1000]
    staff_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    response = qa_client.put(
        "/api/settings/game-pricing", headers=staff_headers,
        json={"pricing": _valid_game_pricing()},
    )
    assert response.status_code == 403, response.text[:1000]
