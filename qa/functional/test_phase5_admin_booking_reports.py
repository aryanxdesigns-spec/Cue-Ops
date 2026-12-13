from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone


def _h(tenant):
    return tenant["headers"]


def _game_payload(name):
    return {
        "name": name,
        "description": "Temporary QA game",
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


def test_game_management_create_update_duplicate_and_delete(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    name = f"QA Phase5 Game {suffix}"

    created = qa_client.post(
        "/api/games", headers=_h(tenant), json=_game_payload(name)
    )
    assert created.status_code == 201, (
        f"Game create failed: {created.status_code} {created.text[:1000]}"
    )
    game = created.json()
    assert game.get("id")

    duplicate = qa_client.post(
        "/api/games",
        headers=_h(tenant),
        json=_game_payload(name.swapcase()),
    )
    assert duplicate.status_code == 409, (
        f"Case-insensitive duplicate game should fail: "
        f"{duplicate.status_code} {duplicate.text[:800]}"
    )

    updated_name = f"{name} Updated"
    updated = qa_client.put(
        f"/api/games/{game['id']}",
        headers=_h(tenant),
        json=_game_payload(updated_name),
    )
    assert updated.status_code == 200, updated.text[:1000]
    assert updated.json()["name"] == updated_name

    listing = qa_client.get("/api/games", headers=_h(tenant))
    assert listing.status_code == 200, listing.text[:800]
    assert any(x.get("id") == game["id"] for x in listing.json())

    deleted = qa_client.delete(
        f"/api/games/{game['id']}", headers=_h(tenant)
    )
    assert deleted.status_code == 200, deleted.text[:1000]
    after = qa_client.get("/api/games", headers=_h(tenant))
    assert after.status_code == 200, after.text[:800]
    assert not any(x.get("id") == game["id"] for x in after.json())


def test_game_management_is_tenant_isolated(qa_client, two_qa_tenants):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    name = f"QA Tenant Game {uuid.uuid4().hex[:8]}"
    created = qa_client.post(
        "/api/games", headers=_h(tenant_a), json=_game_payload(name)
    )
    assert created.status_code == 201, created.text[:1000]
    game_id = created.json()["id"]

    other = qa_client.get("/api/games", headers=_h(tenant_b))
    assert other.status_code == 200, other.text[:800]
    assert not any(x.get("id") == game_id for x in other.json())


def test_settings_and_reports_read_endpoints_require_authentication(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    for path in (
        "/api/settings/game-pricing",
        "/api/table-types",
        "/api/reports?period=daily",
        "/api/reports/pnl?period=monthly",
        "/api/reports/expenses?period=monthly",
        "/api/reports/payments?period=monthly",
        "/api/vendors",
        "/api/recurring-expenses",
    ):
        response = qa_client.get(path)
        assert response.status_code in (401, 403), (
            f"Unauthenticated request unexpectedly allowed for {path}: "
            f"{response.status_code} {response.text[:600]}"
        )

    for path in (
        "/api/settings/game-pricing",
        "/api/table-types",
        "/api/reports?period=daily",
        "/api/reports/pnl?period=monthly",
        "/api/reports/expenses?period=monthly",
        "/api/reports/payments?period=monthly",
        "/api/vendors",
        "/api/recurring-expenses",
    ):
        response = qa_client.get(path, headers=_h(tenant))
        assert response.status_code == 200, (
            f"Authenticated read failed for {path}: "
            f"{response.status_code} {response.text[:1000]}"
        )


def test_ps5_station_create_update_duplicate_number_and_delete(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    number = f"QA-PS5-{suffix}"

    created = qa_client.post(
        "/api/ps5-stations",
        headers=_h(tenant),
        json={
            "table_number": number,
            "table_name": f"QA PS5 Station {suffix}",
            "status": "available",
        },
    )
    assert created.status_code in (200, 201), (
        f"Station create failed: {created.status_code} {created.text[:1000]}"
    )
    station = created.json()
    assert station.get("game_type") == "ps5"

    duplicate = qa_client.post(
        "/api/ps5-stations",
        headers=_h(tenant),
        json={
            "table_number": number.lower(),
            "table_name": "Duplicate QA Station",
            "status": "available",
        },
    )
    assert duplicate.status_code == 409, (
        f"Duplicate station number should fail: {duplicate.status_code} "
        f"{duplicate.text[:800]}"
    )

    updated = qa_client.put(
        f"/api/ps5-stations/{station['id']}",
        headers=_h(tenant),
        json={"table_name": f"QA PS5 Station {suffix} Updated"},
    )
    assert updated.status_code == 200, updated.text[:1000]
    assert updated.json()["table_name"].endswith("Updated")

    deleted = qa_client.delete(
        f"/api/tables/{station['id']}", headers=_h(tenant)
    )
    assert deleted.status_code == 200, deleted.text[:1000]


def test_ps5_booking_rejects_invalid_duration_and_past_start(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    station = qa_client.post(
        "/api/ps5-stations",
        headers=_h(tenant),
        json={
            "table_number": f"QA-PS5-INVALID-{suffix}",
            "table_name": f"QA PS5 Invalid {suffix}",
            "status": "available",
        },
    )
    assert station.status_code in (200, 201), station.text[:800]

    now = datetime.now(timezone.utc)
    past_start = (now - timedelta(hours=3)).isoformat()
    past_end = (now - timedelta(hours=2, minutes=30)).isoformat()
    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "QA Invalid Booking",
            "phone": "",
            "start_at": past_start,
            "end_at": past_end,
            "player_count": 2,
        },
    )
    assert response.status_code == 400, (
        f"Past PS5 booking must be rejected: {response.status_code} "
        f"{response.text[:1000]}"
    )


def test_ps5_booking_rejects_nonstandard_duration(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    station = qa_client.post(
        "/api/ps5-stations",
        headers=_h(tenant),
        json={
            "table_number": f"QA-PS5-DURATION-{suffix}",
            "table_name": f"QA PS5 Duration {suffix}",
            "status": "available",
        },
    )
    assert station.status_code in (200, 201), station.text[:800]

    start = (datetime.now(timezone.utc) + timedelta(days=2)).replace(
        second=0, microsecond=0
    )
    end = start + timedelta(minutes=45)
    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "QA Invalid Duration",
            "phone": "",
            "start_at": start.isoformat(),
            "end_at": end.isoformat(),
            "player_count": 2,
        },
    )
    assert response.status_code == 400, (
        f"45-minute standard PS5 booking must be rejected: "
        f"{response.status_code} {response.text[:1000]}"
    )


def test_reports_do_not_expose_other_tenant_game_records(
    qa_client, two_qa_tenants
):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    game = qa_client.post(
        "/api/games",
        headers=_h(tenant_a),
        json=_game_payload(f"QA Report Isolation {uuid.uuid4().hex[:8]}"),
    )
    assert game.status_code == 201, game.text[:1000]

    for path in (
        "/api/reports?period=daily",
        "/api/reports/pnl?period=monthly",
        "/api/reports/expenses?period=monthly",
        "/api/reports/payments?period=monthly",
    ):
        response = qa_client.get(path, headers=_h(tenant_b))
        assert response.status_code == 200, response.text[:800]
        # Report response schemas differ; assert serialized payload doesn't
        # accidentally contain the private game name from tenant A.
        assert game.json()["name"] not in response.text


def test_staff_admin_endpoints_are_not_accessible_without_authentication(
    qa_client, two_qa_tenants
):
    for path in ("/api/users", "/api/permissions/available"):
        response = qa_client.get(path)
        assert response.status_code in (401, 403), (
            f"Unauthenticated staff endpoint allowed: {path} "
            f"{response.status_code} {response.text[:800]}"
        )


def test_game_and_settings_reads_are_tenant_scoped(
    qa_client, two_qa_tenants
):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    suffix = uuid.uuid4().hex[:8]
    game = qa_client.post(
        "/api/games",
        headers=_h(tenant_a),
        json=_game_payload(f"QA Private Game {suffix}"),
    )
    assert game.status_code == 201, game.text[:800]

    response = qa_client.get(
        "/api/games", headers=_h(tenant_b)
    )
    assert response.status_code == 200, response.text[:800]
    assert not any(row.get("id") == game.json()["id"] for row in response.json())
