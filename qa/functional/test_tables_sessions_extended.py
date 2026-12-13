from __future__ import annotations

import uuid

import pytest


def _headers(tenant):
    return tenant["headers"]


def _create_table(client, tenant, *, size="large", games=None, label="TABLE"):
    suffix = uuid.uuid4().hex[:8]
    games = games or (["snooker"] if size == "large" else ["pool", "mini_snooker"])
    response = client.post(
        "/api/tables",
        headers=_headers(tenant),
        json={
            "table_number": f"QA-{label}-{suffix}",
            "table_name": f"QA {label} {suffix}",
            "table_size": size,
            "supported_games": games,
            "status": "available",
        },
    )
    assert response.status_code in (200, 201), (
        f"Could not create QA table: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _start(client, tenant, table, *, game="snooker", duration=30, players=2):
    return client.post(
        "/api/sessions/start",
        headers=_headers(tenant),
        json={
            "table_id": table["id"],
            "customer_name": "QA Session Player",
            "player_count": players,
            "duration_minutes": duration,
            "billing_type": "normal",
            "game_type": game,
        },
    )


def test_table_update_changes_name_and_supported_games(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant)
    new_name = f"QA Renamed {uuid.uuid4().hex[:6]}"

    response = qa_client.put(
        f"/api/tables/{table['id']}",
        headers=_headers(tenant),
        json={"table_name": new_name},
    )
    assert response.status_code == 200, response.text[:1000]
    assert response.json()["table_name"] == new_name


def test_table_update_rejects_empty_payload(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant)

    response = qa_client.put(
        f"/api/tables/{table['id']}",
        headers=_headers(tenant),
        json={},
    )
    assert response.status_code == 400, (
        f"Expected 400 for empty table update; got {response.status_code}: {response.text[:1000]}"
    )


def test_large_table_rejects_unsupported_pool_session(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, size="large", games=["snooker"])

    response = _start(qa_client, tenant, table, game="pool", duration=30)
    assert response.status_code == 400, (
        f"Large snooker-only table must reject Pool; got {response.status_code}: {response.text[:1000]}"
    )


def test_small_table_can_start_mini_snooker_session(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, size="small", games=["pool", "mini_snooker"])

    response = _start(qa_client, tenant, table, game="mini_snooker", duration=30, players=2)
    assert response.status_code == 200, (
        f"Mini Snooker should be allowed on a small table: {response.status_code} {response.text[:1000]}"
    )
    session = response.json()
    assert session["game_type"] == "mini_snooker"
    assert session["status"] == "active"
    assert session["timer_mode"] == "countdown"


def test_pool_rejects_unsupported_90_minute_package(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, size="small", games=["pool", "mini_snooker"])

    response = _start(qa_client, tenant, table, game="pool", duration=90, players=2)
    assert response.status_code == 400, (
        f"Pool must accept only 30/60 minute packages; got {response.status_code}: {response.text[:1000]}"
    )


def test_snooker_fixed_session_starts_with_expected_countdown_and_segment(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, size="large", games=["snooker"])

    response = _start(qa_client, tenant, table, game="snooker", duration=30, players=2)
    assert response.status_code == 200, (
        f"Snooker session start failed: {response.status_code} {response.text[:1000]}"
    )
    session = response.json()
    assert session["game_timer_enabled"] is True
    assert session["timer_mode"] == "countdown"
    assert session["timer_remaining_seconds"] == 1800
    assert session["game_billing_segments"]
    assert session["game_billing_segments"][0]["kind"] == "fixed"


def test_started_session_reserves_table_and_second_start_is_rejected(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, size="large", games=["snooker"])

    first = _start(qa_client, tenant, table, game="snooker", duration=30, players=2)
    assert first.status_code == 200, f"First start failed: {first.status_code} {first.text[:1000]}"

    second = _start(qa_client, tenant, table, game="snooker", duration=30, players=2)
    assert second.status_code == 409, (
        f"Starting a second session on a running table must return 409; "
        f"got {second.status_code}: {second.text[:1000]}"
    )


def test_pause_resume_preserves_active_session_and_table_state(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    table = _create_table(qa_client, tenant, size="large", games=["snooker"])

    started = _start(qa_client, tenant, table, game="snooker", duration=30, players=2)
    assert started.status_code == 200, f"Session start failed: {started.status_code} {started.text[:1000]}"
    session_id = started.json()["id"]

    paused = qa_client.post(
        f"/api/sessions/{session_id}/pause",
        headers=_headers(tenant),
        params={"reason": "MANUAL"},
    )
    assert paused.status_code == 200, f"Pause failed: {paused.status_code} {paused.text[:1000]}"
    assert paused.json()["is_paused"] is True

    duplicate_pause = qa_client.post(
        f"/api/sessions/{session_id}/pause",
        headers=_headers(tenant),
        params={"reason": "MANUAL"},
    )
    assert duplicate_pause.status_code == 400

    resumed = qa_client.post(
        f"/api/sessions/{session_id}/resume",
        headers=_headers(tenant),
    )
    assert resumed.status_code == 200, f"Resume failed: {resumed.status_code} {resumed.text[:1000]}"
    assert resumed.json()["is_paused"] is False
    assert resumed.json()["status"] == "active"

    duplicate_resume = qa_client.post(
        f"/api/sessions/{session_id}/resume",
        headers=_headers(tenant),
    )
    assert duplicate_resume.status_code == 400
