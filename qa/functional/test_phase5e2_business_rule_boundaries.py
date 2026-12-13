from __future__ import annotations

import uuid

import pytest


def _h(tenant):
    return tenant["headers"]


def _create_table_and_session(qa_client, tenant):
    suffix = uuid.uuid4().hex[:8]
    table = qa_client.post(
        "/api/tables",
        headers=_h(tenant),
        json={
            "table_number": f"QA-5E-{suffix}",
            "table_name": f"QA Phase5E Table {suffix}",
            "table_size": "large",
            "supported_games": ["snooker"],
            "hourly_rate": 120,
            "status": "available",
        },
    )
    assert table.status_code in (200, 201), table.text[:1000]

    started = qa_client.post(
        "/api/sessions/start",
        headers=_h(tenant),
        json={
            "table_id": table.json()["id"],
            "customer_name": f"QA Phase5E Session {suffix}",
            "player_count": 2,
            "duration_minutes": 60,
            "billing_type": "normal",
            "game_type": "snooker",
        },
    )
    assert started.status_code in (200, 201), started.text[:1200]
    session = started.json()
    session_id = session.get("id") or session.get("session_id")
    assert session_id, session
    return table.json()["id"], session_id


def _session(qa_client, tenant, session_id):
    response = qa_client.get(
        f"/api/sessions/{session_id}", headers=_h(tenant)
    )
    assert response.status_code == 200, response.text[:1000]
    return response.json()


@pytest.mark.parametrize(
    "body",
    [
        {"discount": -1},
        {"discount": 999999999},
        {"tax_percent": -0.01},
        {"tax_percent": 100.01},
        {"payment_method": "crypto"},
    ],
)
def test_session_checkout_rejects_invalid_discount_tax_and_payment_method_without_completion(
    qa_client, two_qa_tenants, body
):
    tenant = two_qa_tenants["a"]
    _, session_id = _create_table_and_session(qa_client, tenant)

    response = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_h(tenant),
        json=body,
    )
    assert response.status_code in (400, 422), (
        f"Invalid checkout value was accepted: {response.status_code} {response.text[:1200]}"
    )
    current = _session(qa_client, tenant, session_id)
    assert current.get("status") == "active", (
        "Rejected checkout must leave the session active and retryable."
    )


def test_session_checkout_rejects_split_payments_that_do_not_match_total(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    _, session_id = _create_table_and_session(qa_client, tenant)

    response = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_h(tenant),
        json={
            "payments": [
                {"method": "cash", "amount": 1},
                {"method": "upi", "amount": 1},
            ]
        },
    )
    assert response.status_code == 400, response.text[:1200]
    current = _session(qa_client, tenant, session_id)
    assert current.get("status") == "active"


def test_session_checkout_rejects_invalid_split_payment_method(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    _, session_id = _create_table_and_session(qa_client, tenant)

    response = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_h(tenant),
        json={
            "payments": [{"method": "gift_card", "amount": 1000}]
        },
    )
    assert response.status_code == 400, response.text[:1200]
    assert _session(qa_client, tenant, session_id).get("status") == "active"


def test_completed_session_cannot_be_checked_out_again(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    _, session_id = _create_table_and_session(qa_client, tenant)

    completed = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_h(tenant),
        json={"payment_method": "cash"},
    )
    assert completed.status_code == 200, completed.text[:1200]
    assert completed.json().get("status") == "completed"

    repeat = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_h(tenant),
        json={"payment_method": "cash"},
    )
    assert repeat.status_code == 400, (
        f"Completed session was processed twice: {repeat.status_code} {repeat.text[:1000]}"
    )


def test_session_end_for_unknown_id_returns_not_found(
    qa_client, two_qa_tenants
):
    response = qa_client.post(
        f"/api/sessions/missing-{uuid.uuid4().hex}/end",
        headers=_h(two_qa_tenants["a"]),
        json={"payment_method": "cash"},
    )
    assert response.status_code == 404, response.text[:1000]


def test_session_start_rejects_player_count_outside_schema_bounds(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    table = qa_client.post(
        "/api/tables",
        headers=_h(tenant),
        json={
            "table_number": f"QA-5E-PLAYERS-{suffix}",
            "table_name": f"QA Phase5E Player Bound {suffix}",
            "table_size": "large",
            "supported_games": ["snooker"],
            "hourly_rate": 100,
        },
    )
    assert table.status_code in (200, 201), table.text[:1000]

    for count in (0, 7):
        response = qa_client.post(
            "/api/sessions/start",
            headers=_h(tenant),
            json={
                "table_id": table.json()["id"],
                "player_count": count,
                "duration_minutes": 30,
                "game_type": "snooker",
            },
        )
        assert response.status_code == 422, response.text[:1000]
