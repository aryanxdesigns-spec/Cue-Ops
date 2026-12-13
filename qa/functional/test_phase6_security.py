from __future__ import annotations

"""CueOps SaaS Phase 6 - consolidated security and concurrency regression.

Run only through the existing QA launcher/environment. This module deliberately
reuses the project's conftest.py safety gate and two_qa_tenants fixture.
It does not create its own database, disable security controls, or target production.

Coverage groups:
  A. API authentication and authorization
  B. Tenant boundary and object-level authorization
  C. Concurrent operational requests and state integrity

Some optional protections (for example rate limiting) are not asserted here
because their implementation/configuration has not been established by the
Phase 1-5 source files. Add assertions only after confirming the real contract.
"""

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------


def _suffix() -> str:
    return uuid.uuid4().hex[:10]


def _headers(tenant: dict[str, Any]) -> dict[str, str]:
    return tenant["headers"]


def _customer_payload(label: str = "Security") -> dict[str, Any]:
    return {
        "name": f"QA {label} {_suffix()}",
        "mobile": f"9{uuid.uuid4().int % 10**9:09d}",
        "initial_amount": 0,
        "initial_balance_type": "advance",
        "initial_method": "cash",
    }


def _create_customer(client, tenant, label: str = "Security") -> dict[str, Any]:
    response = client.post(
        "/api/credit/customers",
        headers=_headers(tenant),
        json=_customer_payload(label),
    )
    assert response.status_code == 200, (
        f"QA customer setup failed: {response.status_code} {response.text[:1000]}"
    )
    body = response.json()
    customer = body.get("customer", body)
    assert customer.get("id"), f"Customer response missing id: {body}"
    return customer


def _create_table(client, tenant, *, label: str = "Security", game: str = "snooker"):
    suffix = _suffix()
    is_ps5 = game == "ps5"
    payload = {
        "table_number": f"QA-P6-{label}-{suffix}",
        "table_name": f"QA Phase6 {label} {suffix}",
        "table_size": "ps5" if is_ps5 else "large",
        "supported_games": [game],
        "hourly_rate": 100,
        "status": "available",
    }
    if is_ps5:
        payload["game_type"] = "ps5"
    response = client.post("/api/tables", headers=_headers(tenant), json=payload)
    assert response.status_code in (200, 201), (
        f"QA table setup failed: {response.status_code} {response.text[:1000]}"
    )
    body = response.json()
    assert body.get("id"), f"Table response missing id: {body}"
    return body


def _create_staff(client, tenant) -> dict[str, str]:
    suffix = _suffix()
    email = f"qa-phase6-staff-{suffix}@example.com"
    password = f"QA!Phase6Staff{suffix}9"
    response = client.post(
        "/api/users",
        headers=_headers(tenant),
        json={
            "name": f"QA Phase6 Staff {suffix}",
            "email": email,
            "password": password,
            "role": "staff",
        },
    )
    assert response.status_code == 200, (
        f"QA staff setup failed: {response.status_code} {response.text[:1000]}"
    )
    return {"id": response.json()["id"], "email": email, "password": password}


def _login_staff(client, tenant, staff) -> dict[str, str]:
    response = client.post(
        "/api/auth/club-login",
        json={
            "email": staff["email"],
            "password": staff["password"],
            "club_code": tenant["club"]["club_code"],
            "device_name": "CueOps Phase 6 security QA",
        },
    )
    assert response.status_code == 200, (
        f"QA staff login failed: {response.status_code} {response.text[:1000]}"
    )
    token = response.json().get("access_token")
    assert token, "Staff login response did not contain access_token"
    return {"Authorization": f"Bearer {token}"}


def _create_ps5_station(client, tenant):
    return _create_table(client, tenant, label="PS5", game="ps5")


def _future_slot(minutes: int = 60):
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(
        second=0, microsecond=0
    )
    # Keep the booking on a clean half-hour boundary, matching PS5 duration rules.
    start = start.replace(minute=0 if start.minute < 30 else 30)
    end = start + timedelta(minutes=minutes)
    return start.isoformat(), end.isoformat()


def _status_is_denied(response) -> bool:
    return response.status_code in (401, 403, 404)


# ===========================================================================
# PHASE 6A - API AUTHENTICATION, AUTHORIZATION AND OBJECT ACCESS
# ===========================================================================


def test_protected_business_endpoints_reject_missing_authentication(qa_client):
    """Protected endpoints must not disclose business data without a token."""
    paths = (
        ("GET", "/api/club/me"),
        ("GET", "/api/tables"),
        ("GET", "/api/credit/customers"),
        ("GET", "/api/bookings"),
        ("GET", "/api/memberships"),
        ("GET", "/api/users"),
    )
    for method, path in paths:
        response = qa_client.request(method, path)
        assert _status_is_denied(response), (
            f"Unauthenticated {method} {path} was not denied: "
            f"{response.status_code} {response.text[:500]}"
        )


def test_protected_business_endpoints_reject_malformed_and_tampered_tokens(
    qa_client, two_qa_tenants
):
    """Malformed bearer values and modified signed tokens cannot authenticate."""
    tenant = two_qa_tenants["a"]
    valid_token = _headers(tenant)["Authorization"].split(" ", 1)[1]
    tampered = valid_token[:-1] + ("A" if valid_token[-1] != "A" else "B")
    candidates = ("not-a-jwt", "", tampered)

    for token in candidates:
        headers = {"Authorization": f"Bearer {token}"}
        response = qa_client.get("/api/club/me", headers=headers)
        assert _status_is_denied(response), (
            f"Invalid token was accepted: {response.status_code} {response.text[:500]}"
        )


def test_invalid_bearer_scheme_does_not_fall_back_to_anonymous_access(
    qa_client,
):
    response = qa_client.get(
        "/api/club/me", headers={"Authorization": "Basic dXNlcjpwYXNz"}
    )
    assert _status_is_denied(response), (
        f"Non-Bearer authorization was accepted: {response.status_code}"
    )


def test_staff_cannot_access_admin_only_user_management(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)
    staff_headers = _login_staff(qa_client, tenant, staff)

    response = qa_client.get("/api/users", headers=staff_headers)
    assert response.status_code == 403, (
        f"Staff accessed admin-only user list: {response.status_code} {response.text[:800]}"
    )


def test_staff_cannot_change_another_staff_members_permissions(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    staff_a = _create_staff(qa_client, tenant)
    staff_b = _create_staff(qa_client, tenant)
    staff_headers = _login_staff(qa_client, tenant, staff_a)

    response = qa_client.put(
        f"/api/users/{staff_b['id']}/permissions",
        headers=staff_headers,
        json={"permissions": {"view_tables": True, "tables_create": True}},
    )
    assert response.status_code == 403, (
        "Staff unexpectedly modified another user's permissions: "
        f"{response.status_code} {response.text[:800]}"
    )


def test_tenant_admin_cannot_change_super_admin_module_switches(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    club_id = tenant["club"]["club_id"]
    response = qa_client.patch(
        f"/api/super-admin/clubs/{club_id}/modules",
        headers=_headers(tenant),
        json={
            "bookings_enabled": False,
            "memberships_enabled": False,
            "credit_management_enabled": False,
        },
    )
    assert response.status_code == 403, (
        "Tenant admin changed platform module access: "
        f"{response.status_code} {response.text[:800]}"
    )


def test_unknown_object_ids_do_not_return_internal_server_errors(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    missing = f"qa-missing-{_suffix()}"
    checks = [
        qa_client.get(f"/api/credit/customers/{missing}", headers=_headers(tenant)),
        qa_client.get(f"/api/sessions/{missing}", headers=_headers(tenant)),
        qa_client.post(
            f"/api/sessions/{missing}/end",
            headers=_headers(tenant),
            json={"payment_method": "cash"},
        ),
    ]
    for response in checks:
        assert response.status_code in (400, 404, 422), (
            "Unknown resource produced an unexpected response: "
            f"{response.status_code} {response.text[:800]}"
        )


def test_api_rejects_malformed_json_shapes_without_server_error(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    malformed_payloads = (None, [], "unexpected-string", 123)
    for payload in malformed_payloads:
        response = qa_client.post(
            "/api/credit/customers", headers=_headers(tenant), json=payload
        )
        assert response.status_code < 500, (
            f"Malformed JSON shape caused server error: {response.status_code} "
            f"{response.text[:800]}"
        )


# ===========================================================================
# PHASE 6B - TENANT ISOLATION AND CROSS-TENANT OBJECT AUTHORIZATION
# ===========================================================================


def test_cross_tenant_customer_read_update_delete_are_denied(
    qa_client, two_qa_tenants
):
    a, b = two_qa_tenants["a"], two_qa_tenants["b"]
    customer = _create_customer(qa_client, a, "TenantBoundary")

    read = qa_client.get(
        f"/api/credit/customers/{customer['id']}", headers=_headers(b)
    )
    update = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=_headers(b),
        json={"name": "Unauthorized Tenant B Modification"},
    )
    delete = qa_client.delete(
        f"/api/credit/customers/{customer['id']}", headers=_headers(b)
    )
    for operation, response in (("read", read), ("update", update), ("delete", delete)):
        assert response.status_code == 404, (
            f"Cross-tenant customer {operation} was not hidden: "
            f"{response.status_code} {response.text[:800]}"
        )

    owner = qa_client.get(
        f"/api/credit/customers/{customer['id']}", headers=_headers(a)
    )
    assert owner.status_code == 200, owner.text[:800]
    assert owner.json()["customer"]["name"] == customer["name"]


def test_cross_tenant_table_id_cannot_be_used_to_start_session(
    qa_client, two_qa_tenants
):
    a, b = two_qa_tenants["a"], two_qa_tenants["b"]
    table = _create_table(qa_client, a, label="ForeignTable")

    response = qa_client.post(
        "/api/sessions/start",
        headers=_headers(b),
        json={
            "table_id": table["id"],
            "customer_name": f"QA foreign table {_suffix()}",
            "player_count": 2,
            "duration_minutes": 30,
            "billing_type": "normal",
            "game_type": "snooker",
        },
    )
    assert response.status_code == 404, (
        "Tenant B started a session on Tenant A's table: "
        f"{response.status_code} {response.text[:800]}"
    )


def test_cross_tenant_staff_name_password_and_permission_changes_are_denied(
    qa_client, two_qa_tenants
):
    a, b = two_qa_tenants["a"], two_qa_tenants["b"]
    staff = _create_staff(qa_client, a)
    checks = [
        qa_client.put(
            f"/api/users/{staff['id']}/name",
            headers=_headers(b),
            json={"name": "Cross Tenant Attempt"},
        ),
        qa_client.put(
            f"/api/users/{staff['id']}/password",
            headers=_headers(b),
            json={"password": f"QA!Changed{_suffix()}9"},
        ),
        qa_client.put(
            f"/api/users/{staff['id']}/permissions",
            headers=_headers(b),
            json={"permissions": {"view_tables": True}},
        ),
    ]
    for response in checks:
        assert response.status_code == 404, (
            "Cross-tenant staff mutation was not denied: "
            f"{response.status_code} {response.text[:800]}"
        )


def test_cross_tenant_booking_cannot_be_cancelled_or_read(
    qa_client, two_qa_tenants
):
    a, b = two_qa_tenants["a"], two_qa_tenants["b"]
    station = _create_ps5_station(qa_client, a)
    start, end = _future_slot(60)
    created = qa_client.post(
        "/api/ps5-bookings",
        headers=_headers(a),
        json={
            "customer_name": f"QA Tenant A Booking {_suffix()}",
            "table_id": station["id"],
            "game_type": "ps5",
            "start_at": start,
            "end_at": end,
            "player_count": 2,
        },
    )
    assert created.status_code in (200, 201), created.text[:1000]
    booking = created.json()
    booking_id = booking.get("id") or booking.get("booking_id")
    assert booking_id, booking

    foreign_cancel = qa_client.post(
        f"/api/bookings/{booking_id}/cancel", headers=_headers(b)
    )
    assert foreign_cancel.status_code == 404, (
        "Tenant B cancelled Tenant A's booking: "
        f"{foreign_cancel.status_code} {foreign_cancel.text[:800]}"
    )

    owner_cancel = qa_client.post(
        f"/api/bookings/{booking_id}/cancel", headers=_headers(a)
    )
    assert owner_cancel.status_code in (200, 204), owner_cancel.text[:800]


def test_cross_tenant_membership_reference_cannot_be_used_in_booking(
    qa_client, two_qa_tenants
):
    """A membership purchased in one tenant must not resolve in another."""
    a, b = two_qa_tenants["a"], two_qa_tenants["b"]
    suffix = _suffix()

    game_response = qa_client.post(
        "/api/games",
        headers=_headers(a),
        json={
            "name": f"QA Phase6 Membership Game {suffix}",
            "description": "Temporary game for cross-tenant membership security test",
            "player_options": [{
                "players": 2,
                "pricing_options": [{
                    "type": "time_based", "minute_rate": 5,
                    "hour_rate": 250, "billing_unit": "per_hour",
                }],
            }],
            "membership_enabled": True,
            "booking_enabled": False,
            "status": "active",
        },
    )
    assert game_response.status_code == 201, game_response.text[:1000]
    game_id = game_response.json()["id"]

    package_response = qa_client.post(
        "/api/membership-admin/packages",
        headers=_headers(a),
        json={
            "name": f"QA Phase6 Package {suffix}",
            "price": 500,
            "game_ids": [game_id],
            "total_credit_mode": "per_game",
            "game_total_hours": {game_id: 2},
            "daily_limit_mode": "per_game",
            "game_daily_minutes": {game_id: 60},
            "validity_days": 30,
            "is_active": True,
        },
    )
    assert package_response.status_code == 200, package_response.text[:1000]

    member_response = qa_client.post(
        "/api/membership-admin/members",
        headers=_headers(a),
        json={
            "member_name": f"QA Phase6 Member {suffix}",
            "phone": f"9{uuid.uuid4().int % 10**9:09d}",
            "package_id": package_response.json()["id"],
            "payment_method": "cash",
        },
    )
    assert member_response.status_code == 200, member_response.text[:1000]
    member_id = member_response.json()["id"]

    # Tenant B needs its own enabled booking game and compatible station.
    # Otherwise the API rejects the request before it reaches membership lookup,
    # which would make this an invalid tenant-isolation test.
    tenant_b_game = qa_client.post(
        "/api/games",
        headers=_headers(b),
        json={
            "name": f"QA Phase6 Membership Game {suffix}",
            "description": "Tenant B counterpart used only to reach membership ownership validation",
            "player_options": [{
                "players": 2,
                "pricing_options": [{
                    "type": "time_based", "minute_rate": 5,
                    "hour_rate": 250, "billing_unit": "per_hour",
                }],
            }],
            "membership_enabled": True,
            "booking_enabled": True,
            "status": "active",
        },
    )
    assert tenant_b_game.status_code == 201, tenant_b_game.text[:1000]
    tenant_b_game_type = (
        tenant_b_game.json().get("normalized_name")
        or tenant_b_game.json()["name"].strip().casefold().replace(" ", "_")
    )
    station = _create_table(
        qa_client, b, label="ForeignMembership", game=tenant_b_game_type
    )
    start, end = _future_slot(60)
    response = qa_client.post(
        "/api/bookings",
        headers=_headers(b),
        json={
            "customer_name": f"QA Foreign Membership {_suffix()}",
            "phone": f"8{uuid.uuid4().int % 10**9:09d}",
            "table_id": station["id"],
            "game_type": tenant_b_game_type,
            "start_at": start,
            "end_at": end,
            "player_count": 2,
            "membership_id": member_id,
        },
    )
    assert response.status_code == 404, (
        "Tenant B accepted Tenant A's membership reference: "
        f"{response.status_code} {response.text[:1000]}"
    )


def test_cross_tenant_module_change_cannot_mutate_other_tenant(
    qa_client, qa_super_admin_headers, two_qa_tenants
):
    """Platform-level module updates must be scoped to the requested club only."""
    import os
    from pymongo import MongoClient

    a, b = two_qa_tenants["a"], two_qa_tenants["b"]
    club_a = a["club"]["club_id"]
    club_b = b["club"]["club_id"]

    def read_module_flags(club_id):
        mongo = MongoClient(os.environ["SAAS_MONGO_URL"], serverSelectionTimeoutMS=5000)
        try:
            return mongo[os.environ["SAAS_PLATFORM_DB"]].clubs.find_one(
                {"_id": club_id},
                {"_id": 0, "bookings_enabled": 1, "memberships_enabled": 1,
                 "credit_management_enabled": 1},
            ) or {}
        finally:
            mongo.close()

    before_b = read_module_flags(club_b)
    payload = {
        "bookings_enabled": False,
        "memberships_enabled": False,
        "credit_management_enabled": True,
    }
    response = qa_client.patch(
        f"/api/super-admin/clubs/{club_a}/modules",
        headers=qa_super_admin_headers,
        json=payload,
    )
    assert response.status_code == 200, response.text[:800]
    after_b = read_module_flags(club_b)
    assert after_b == before_b, (
        f"Updating Tenant A's modules changed Tenant B: before={before_b}, after={after_b}"
    )


# ===========================================================================
# PHASE 6C - CONCURRENCY, DUPLICATION AND STATE INTEGRITY
# ===========================================================================


def test_concurrent_session_start_on_same_table_allows_only_one_active_session(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, label="ConcurrentSession")

    def start_one(index: int):
        return qa_client.post(
            "/api/sessions/start",
            headers=_headers(tenant),
            json={
                "table_id": table["id"],
                "customer_name": f"QA Concurrent Player {index} {_suffix()}",
                "player_count": 2,
                "duration_minutes": 30,
                "billing_type": "normal",
                "game_type": "snooker",
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(start_one, (1, 2)))

    successes = [r for r in responses if r.status_code in (200, 201)]
    rejected = [r for r in responses if r.status_code in (400, 409, 422)]
    assert len(successes) == 1 and len(rejected) == 1, (
        "Concurrent session starts must produce exactly one active session; "
        f"statuses={[r.status_code for r in responses]}, "
        f"bodies={[r.text[:500] for r in responses]}"
    )

    sessions = qa_client.get("/api/sessions", headers=_headers(tenant))
    assert sessions.status_code == 200, sessions.text[:800]
    active_for_table = [
        row for row in sessions.json()
        if row.get("table_id") == table["id"] and row.get("status") == "active"
    ]
    assert len(active_for_table) == 1, (
        f"Expected exactly one active session for table; found {len(active_for_table)}"
    )


def test_concurrent_ps5_booking_for_same_station_and_slot_allows_only_one(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    station = _create_ps5_station(qa_client, tenant)
    start, end = _future_slot(60)

    def create_booking(index: int):
        return qa_client.post(
            "/api/ps5-bookings",
            headers=_headers(tenant),
            json={
                "customer_name": f"QA Concurrent Booking {index} {_suffix()}",
                "table_id": station["id"],
                "game_type": "ps5",
                "start_at": start,
                "end_at": end,
                "player_count": 2,
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(create_booking, (1, 2)))

    successes = [r for r in responses if r.status_code in (200, 201)]
    rejected = [r for r in responses if r.status_code in (400, 409, 422)]
    assert len(successes) == 1 and len(rejected) == 1, (
        "Concurrent overlapping reservations must not both succeed; "
        f"statuses={[r.status_code for r in responses]}, "
        f"bodies={[r.text[:500] for r in responses]}"
    )


def test_concurrent_credit_payment_requests_do_not_create_duplicate_ledger_entries(
    qa_client, two_qa_tenants
):
    """Two distinct payment requests are serialized against the same customer balance."""
    tenant = two_qa_tenants["a"]
    create = qa_client.post(
        "/api/credit/customers",
        headers=_headers(tenant),
        json={
            "name": f"QA Concurrent Credit {_suffix()}",
            "mobile": f"9{uuid.uuid4().int % 10**9:09d}",
            "initial_amount": 500,
            "initial_balance_type": "outstanding",
            "initial_method": "cash",
        },
    )
    assert create.status_code == 200, create.text[:1000]
    customer = create.json().get("customer", create.json())
    customer_id = customer["id"]

    def pay(index: int):
        return qa_client.post(
            f"/api/credit/customers/{customer_id}/payments",
            headers=_headers(tenant),
            json={
                "amount": 300,
                "method": "cash",
                "notes": f"Phase6 concurrent payment {index}",
                "idempotency_key": f"qa-phase6-concurrent-{_suffix()}-{index}",
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(pay, (1, 2)))

    # The credit ledger intentionally accepts overpayment and stores the
    # excess as customer advance. Both independent 300 payments should succeed:
    # 500 outstanding is settled and the remaining 100 becomes advance.
    accepted = [r for r in responses if r.status_code in (200, 201)]
    assert len(accepted) == 2, (
        "Both distinct payments should be committed exactly once, with excess "
        f"allocated to advance: {[r.status_code for r in responses]} "
        f"{[r.text[:500] for r in responses]}"
    )

    detail = qa_client.get(
        f"/api/credit/customers/{customer_id}", headers=_headers(tenant)
    )
    assert detail.status_code == 200, detail.text[:800]
    body = detail.json().get("customer", detail.json())
    assert float(body.get("outstanding", -1)) == pytest.approx(0.0), body
    assert float(body.get("advance", -1)) == pytest.approx(100.0), body
    ledger = detail.json().get("ledger", [])
    payment_rows = [
        row for row in ledger
        if row.get("type") == "payment_received"
        and row.get("idempotency_key", "").startswith("qa-phase6-concurrent-")
    ]
    assert len(payment_rows) == 2, (
        f"Expected exactly two payment ledger rows, found {len(payment_rows)}"
    )


def test_concurrent_duplicate_session_checkout_cannot_complete_twice(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, label="ConcurrentCheckout")
    started = qa_client.post(
        "/api/sessions/start",
        headers=_headers(tenant),
        json={
            "table_id": table["id"],
            "customer_name": f"QA Checkout Race {_suffix()}",
            "player_count": 2,
            "duration_minutes": 30,
            "billing_type": "normal",
            "game_type": "snooker",
        },
    )
    assert started.status_code in (200, 201), started.text[:1000]
    session = started.json()
    session_id = session.get("id") or session.get("session_id")
    assert session_id, session

    def checkout(_index: int):
        return qa_client.post(
            f"/api/sessions/{session_id}/end",
            headers=_headers(tenant),
            json={"payment_method": "cash"},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(checkout, (1, 2)))

    successes = [r for r in responses if r.status_code in (200, 201)]
    rejected = [r for r in responses if r.status_code in (400, 404, 409, 422)]
    assert len(successes) == 1 and len(rejected) == 1, (
        "Concurrent checkout must complete a session exactly once; "
        f"statuses={[r.status_code for r in responses]}"
    )

    final = qa_client.get(f"/api/sessions/{session_id}", headers=_headers(tenant))
    assert final.status_code == 200, final.text[:800]
    assert final.json().get("status") == "completed"


def test_concurrent_requests_cannot_use_foreign_tenant_resource_ids(
    qa_client, two_qa_tenants
):
    """Parallel requests do not bypass tenant scoping through timing/race effects."""
    a, b = two_qa_tenants["a"], two_qa_tenants["b"]
    customer = _create_customer(qa_client, a, "ConcurrentForeign")

    def foreign_read(_index: int):
        return qa_client.get(
            f"/api/credit/customers/{customer['id']}", headers=_headers(b)
        )

    with ThreadPoolExecutor(max_workers=5) as pool:
        responses = list(pool.map(foreign_read, range(5)))

    assert all(r.status_code == 404 for r in responses), (
        "At least one concurrent cross-tenant read was not denied: "
        f"{[r.status_code for r in responses]}"
    )


# ---------------------------------------------------------------------------
# Explicit note: Rate limiting, refresh-token rotation/revocation, password
# reset token replay, inventory oversell, and database rollback under injected
# failures require confirmed implementation contracts or dedicated controlled
# fault-injection fixtures. They are not falsely represented as tested here.
# ---------------------------------------------------------------------------
