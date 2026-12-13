from __future__ import annotations

import uuid

import pytest


def _headers(tenant):
    return tenant["headers"]


def test_create_table_and_verify_it_appears_in_table_list(qa_client, two_qa_tenants):
    """Create an isolated QA table and verify the authenticated tenant can retrieve it."""
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    table_number = f"QA-{suffix}"

    response = qa_client.post(
        "/api/tables",
        headers=_headers(tenant),
        json={
            "table_number": table_number,
            "table_name": f"QA Table {suffix}",
            "table_size": "large",
            "table_type_name": "QA Large",
            "supported_games": ["snooker"],
            "hourly_rate": 100,
            "status": "available",
        },
    )
    assert response.status_code in (200, 201), (
        f"Table creation failed: {response.status_code} {response.text[:1200]}"
    )
    created = response.json()
    table_id = created.get("id")
    assert table_id, f"Create-table response did not contain an id: {created}"

    listed = qa_client.get("/api/tables", headers=_headers(tenant))
    assert listed.status_code == 200, (
        f"Could not list tables: {listed.status_code} {listed.text[:1000]}"
    )
    match = next((row for row in listed.json() if row.get("id") == table_id), None)
    assert match is not None, f"New table {table_id} was not returned by GET /api/tables"
    assert match.get("table_number") == table_number


def test_duplicate_table_number_is_rejected(qa_client, two_qa_tenants):
    """A table number must be unique within a club."""
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    payload = {
        "table_number": f"QA-DUP-{suffix}",
        "table_name": f"QA Duplicate Test {suffix}",
        "table_size": "large",
        "table_type_name": "QA Large",
        "supported_games": ["snooker"],
        "hourly_rate": 100,
        "status": "available",
    }

    first = qa_client.post("/api/tables", headers=_headers(tenant), json=payload)
    assert first.status_code in (200, 201), (
        f"Initial table creation failed: {first.status_code} {first.text[:1000]}"
    )

    duplicate = qa_client.post("/api/tables", headers=_headers(tenant), json=payload)
    assert duplicate.status_code == 409, (
        "Duplicate table number should return HTTP 409; "
        f"received {duplicate.status_code}: {duplicate.text[:1000]}"
    )


def test_start_session_for_unknown_table_returns_not_found(qa_client, two_qa_tenants):
    """Session start must not create a session against a nonexistent table."""
    tenant = two_qa_tenants["a"]
    response = qa_client.post(
        "/api/sessions/start",
        headers=_headers(tenant),
        json={
            "table_id": f"missing-{uuid.uuid4().hex}",
            "customer_name": "QA Session",
            "player_count": 2,
            "duration_minutes": 30,
            "billing_type": "normal",
            "game_type": "snooker",
        },
    )
    assert response.status_code == 404, (
        "Starting a session for a missing table should return HTTP 404; "
        f"received {response.status_code}: {response.text[:1000]}"
    )


def test_end_unknown_session_returns_not_found(qa_client, two_qa_tenants):
    """Session end must reject an unknown session id without creating billing records."""
    tenant = two_qa_tenants["a"]
    response = qa_client.post(
        f"/api/sessions/missing-{uuid.uuid4().hex}/end",
        headers=_headers(tenant),
        json={
            "discount": 0,
            "tax_percent": 0,
            "payment_method": "cash",
        },
    )
    assert response.status_code == 404, (
        "Ending an unknown session should return HTTP 404; "
        f"received {response.status_code}: {response.text[:1000]}"
    )


def test_booking_requires_customer_name(qa_client, two_qa_tenants):
    """Booking creation must reject a blank customer name before writing a booking."""
    tenant = two_qa_tenants["a"]
    response = qa_client.post(
        "/api/bookings",
        headers=_headers(tenant),
        json={
            "customer_name": "   ",
            "phone": "",
            "game_type": "ps5",
            "start_at": "2099-01-01T10:00:00+05:30",
            "end_at": "2099-01-01T11:00:00+05:30",
            "player_count": 1,
        },
    )
    assert response.status_code == 400, (
        "Blank customer name should return HTTP 400; "
        f"received {response.status_code}: {response.text[:1000]}"
    )
    assert "customer name" in response.text.lower()
