from __future__ import annotations

import uuid


def _suffix():
    return uuid.uuid4().hex[:10]


def _create_customer(client, tenant, *, label="Customer"):
    suffix = _suffix()
    payload = {
        "name": f"QA {label} {suffix}",
        "mobile": f"9{uuid.uuid4().int % 10**9:09d}",
        "initial_amount": 0,
        "initial_balance_type": "advance",
        "initial_method": "cash",
    }
    response = client.post(
        "/api/credit/customers",
        headers=tenant["headers"],
        json=payload,
    )
    assert response.status_code == 200, (
        f"Customer creation failed: {response.status_code} {response.text[:1000]}"
    )
    body = response.json()
    customer = body.get("customer", body)
    assert customer.get("id"), f"Missing customer id: {body}"
    return customer


def _create_staff(client, tenant):
    suffix = _suffix()
    email = f"qa-phase5b-{suffix}@example.com"
    password = f"QA!Phase5B{suffix}9"
    response = client.post(
        "/api/users",
        headers=tenant["headers"],
        json={
            "name": f"QA Phase5B Staff {suffix}",
            "email": email,
            "password": password,
            "role": "staff",
        },
    )
    assert response.status_code == 200, (
        f"Staff creation failed: {response.status_code} {response.text[:1000]}"
    )
    return {
        "id": response.json()["id"],
        "email": email,
        "password": password,
    }


def _login_staff(client, tenant, staff):
    response = client.post(
        "/api/auth/club-login",
        json={
            "email": staff["email"],
            "password": staff["password"],
            "club_code": tenant["club"]["club_code"],
            "device_name": "CueOps Phase 5B authorization QA",
        },
    )
    assert response.status_code == 200, response.text[:1000]
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


# CUSTOMER TENANT ISOLATION


def test_customer_records_are_invisible_across_tenants(
    qa_client, two_qa_tenants
):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    customer = _create_customer(qa_client, tenant_a, label="TenantA")

    list_b = qa_client.get(
        "/api/credit/customers",
        headers=tenant_b["headers"],
        params={"search": customer["mobile"]},
    )
    assert list_b.status_code == 200, list_b.text[:1000]
    assert not any(row.get("id") == customer["id"] for row in list_b.json())

    detail_b = qa_client.get(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant_b["headers"],
    )
    assert detail_b.status_code == 404, detail_b.text[:1000]


def test_cross_tenant_customer_update_and_delete_are_rejected(
    qa_client, two_qa_tenants
):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    customer = _create_customer(qa_client, tenant_a, label="Protected")

    update = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant_b["headers"],
        json={"name": "Unauthorized Cross Tenant Change"},
    )
    assert update.status_code == 404, update.text[:1000]

    delete = qa_client.delete(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant_b["headers"],
    )
    assert delete.status_code == 404, delete.text[:1000]

    owner_read = qa_client.get(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant_a["headers"],
    )
    assert owner_read.status_code == 200, owner_read.text[:1000]
    assert owner_read.json()["customer"]["name"] == customer["name"]


def test_same_mobile_can_exist_in_separate_tenants(
    qa_client, two_qa_tenants
):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    shared_mobile = f"8{uuid.uuid4().int % 10**9:09d}"

    customer_a = _create_customer(
        qa_client, tenant_a, label="SameMobileA"
    )
    # Reuse the same mobile deliberately: uniqueness, if enforced, must be
    # tenant-local rather than global across unrelated clubs.
    payload = {
        "name": f"QA SameMobileB {_suffix()}",
        "mobile": shared_mobile,
        "initial_amount": 0,
        "initial_balance_type": "advance",
        "initial_method": "cash",
    }
    customer_a_update = qa_client.patch(
        f"/api/credit/customers/{customer_a['id']}",
        headers=tenant_a["headers"],
        json={"mobile": shared_mobile},
    )
    assert customer_a_update.status_code == 200, customer_a_update.text[:1000]

    customer_b_create = qa_client.post(
        "/api/credit/customers",
        headers=tenant_b["headers"],
        json=payload,
    )
    assert customer_b_create.status_code == 200, (
        f"Tenant B should be able to use a mobile used in tenant A: "
        f"{customer_b_create.status_code} {customer_b_create.text[:1000]}"
    )


# STAFF TENANT ISOLATION AND ADMIN AUTHORIZATION


def test_staff_lists_are_tenant_scoped(qa_client, two_qa_tenants):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    staff = _create_staff(qa_client, tenant_a)

    users_a = qa_client.get("/api/users", headers=tenant_a["headers"])
    users_b = qa_client.get("/api/users", headers=tenant_b["headers"])
    assert users_a.status_code == 200, users_a.text[:1000]
    assert users_b.status_code == 200, users_b.text[:1000]

    assert any(row.get("id") == staff["id"] for row in users_a.json())
    assert not any(row.get("id") == staff["id"] for row in users_b.json())


def test_cross_tenant_staff_name_password_and_permission_changes_are_rejected(
    qa_client, two_qa_tenants
):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    staff = _create_staff(qa_client, tenant_a)

    name = qa_client.put(
        f"/api/users/{staff['id']}/name",
        headers=tenant_b["headers"],
        json={"name": "Tenant B Unauthorized"},
    )
    assert name.status_code == 404, name.text[:1000]

    password = qa_client.put(
        f"/api/users/{staff['id']}/password",
        headers=tenant_b["headers"],
        json={"password": f"QA!OtherPassword{_suffix()}9"},
    )
    assert password.status_code == 404, password.text[:1000]

    permissions = qa_client.put(
        f"/api/users/{staff['id']}/permissions",
        headers=tenant_b["headers"],
        json={"permissions": {"view_dashboard": False}},
    )
    assert permissions.status_code == 404, permissions.text[:1000]

    # The owning tenant's record remains unchanged.
    users = qa_client.get("/api/users", headers=tenant_a["headers"])
    assert users.status_code == 200, users.text[:1000]
    owned = next(row for row in users.json() if row.get("id") == staff["id"])
    assert owned["name"] == f"QA Phase5B Staff {staff['email'].split('-')[-1].split('@')[0]}"


def test_cross_tenant_staff_delete_does_not_remove_owner_record(
    qa_client, two_qa_tenants
):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    staff = _create_staff(qa_client, tenant_a)

    delete = qa_client.delete(
        f"/api/users/{staff['id']}",
        headers=tenant_b["headers"],
    )
    # The delete endpoint is intentionally idempotent for unknown IDs and
    # returns deleted=0. It must not delete another tenant's user.
    assert delete.status_code == 200, delete.text[:1000]
    assert delete.json().get("deleted") == 0

    users_a = qa_client.get("/api/users", headers=tenant_a["headers"])
    assert users_a.status_code == 200, users_a.text[:1000]
    assert any(row.get("id") == staff["id"] for row in users_a.json())


def test_non_admin_staff_cannot_manage_users_or_permissions(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)
    staff_headers = _login_staff(qa_client, tenant, staff)

    list_users = qa_client.get("/api/users", headers=staff_headers)
    assert list_users.status_code == 403, list_users.text[:1000]

    create_user = qa_client.post(
        "/api/users",
        headers=staff_headers,
        json={
            "name": "Unauthorized QA User",
            "email": f"unauthorized-{_suffix()}@example.com",
            "password": f"QA!Unauthorized{_suffix()}9",
            "role": "staff",
        },
    )
    assert create_user.status_code == 403, create_user.text[:1000]

    update_permissions = qa_client.put(
        f"/api/users/{staff['id']}/permissions",
        headers=staff_headers,
        json={"permissions": {"view_dashboard": False}},
    )
    assert update_permissions.status_code == 403, update_permissions.text[:1000]


def test_staff_cannot_reset_another_users_password(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)
    staff_headers = _login_staff(qa_client, tenant, staff)

    response = qa_client.put(
        f"/api/users/{tenant['user']['id']}/password",
        headers=staff_headers,
        json={"password": f"QA!AdminTakeover{_suffix()}9"},
    )
    assert response.status_code == 403, response.text[:1000]


# SETTINGS TENANT ISOLATION


def _pricing(rate):
    return {
        "snooker": {
            "players": {str(n): rate + n for n in range(2, 7)},
            "extra_minute": 1,
        },
        "mini_snooker": {
            "players": {str(n): rate + 10 + n for n in range(2, 7)},
            "extra_minute": 1,
        },
        "pool": {"package_30": rate + 20, "package_60": rate + 40},
        "ps5": {"hourly_rate": rate + 50},
        "rd_price": rate + 5,
    }


def test_game_pricing_settings_are_isolated_between_tenants(
    qa_client, two_qa_tenants
):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    pricing_a = _pricing(111)
    pricing_b = _pricing(777)

    update_a = qa_client.put(
        "/api/settings/game-pricing",
        headers=tenant_a["headers"],
        json={"pricing": pricing_a},
    )
    assert update_a.status_code == 200, update_a.text[:1000]

    update_b = qa_client.put(
        "/api/settings/game-pricing",
        headers=tenant_b["headers"],
        json={"pricing": pricing_b},
    )
    assert update_b.status_code == 200, update_b.text[:1000]

    read_a = qa_client.get(
        "/api/settings/game-pricing", headers=tenant_a["headers"]
    )
    read_b = qa_client.get(
        "/api/settings/game-pricing", headers=tenant_b["headers"]
    )
    assert read_a.status_code == 200, read_a.text[:1000]
    assert read_b.status_code == 200, read_b.text[:1000]

    assert read_a.json()["snooker"]["players"]["2"] == 113.0
    assert read_b.json()["snooker"]["players"]["2"] == 779.0
    assert read_a.json()["ps5"]["hourly_rate"] == 161.0
    assert read_b.json()["ps5"]["hourly_rate"] == 827.0


def test_unauthenticated_requests_cannot_read_or_change_customer_staff_or_settings(
    qa_client
):
    requests = [
        ("GET", "/api/credit/customers", None),
        ("POST", "/api/credit/customers", {
            "name": "Unauthenticated Customer",
            "mobile": "9876543210",
            "initial_amount": 0,
        }),
        ("GET", "/api/users", None),
        ("POST", "/api/users", {
            "name": "Unauthenticated Staff",
            "email": f"no-auth-{_suffix()}@example.com",
            "password": f"QA!NoAuth{_suffix()}9",
            "role": "staff",
        }),
        ("GET", "/api/settings/game-pricing", None),
        ("PUT", "/api/settings/game-pricing", {"pricing": _pricing(100)}),
    ]

    for method, path, payload in requests:
        response = qa_client.request(method, path, json=payload)
        assert response.status_code == 401, (
            f"{method} {path} should require authentication, got "
            f"{response.status_code}: {response.text[:1000]}"
        )
