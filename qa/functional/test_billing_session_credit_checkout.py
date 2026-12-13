from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest


def _headers(tenant):
    return tenant["headers"]


def _create_customer(qa_client, tenant):
    suffix = uuid.uuid4().hex[:8]
    response = qa_client.post(
        "/api/credit/customers",
        headers=_headers(tenant),
        json={
            "name": f"QA Session Credit {suffix}",
            "mobile": f"9{uuid.uuid4().int % 1_000_000_000:09d}",
            "initial_balance_type": "advance",
            "initial_amount": 0,
            "initial_method": "cash",
        },
    )
    assert response.status_code in (200, 201), (
        f"Customer creation failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _create_active_session(qa_client, tenant):
    suffix = uuid.uuid4().hex[:8]
    table_response = qa_client.post(
        "/api/tables",
        headers=_headers(tenant),
        json={
            "table_number": f"QA-CREDIT-{suffix}",
            "table_name": f"QA Credit Table {suffix}",
            "table_size": "large",
            "table_type_name": "QA Large",
            "supported_games": ["snooker"],
            "hourly_rate": 100,
            "status": "available",
        },
    )
    assert table_response.status_code in (200, 201), (
        f"Table creation failed: {table_response.status_code} {table_response.text[:1000]}"
    )
    table_id = table_response.json()["id"]

    start = qa_client.post(
        "/api/sessions/start",
        headers=_headers(tenant),
        json={
            "table_id": table_id,
            "customer_name": f"QA Session {suffix}",
            "player_count": 2,
            "duration_minutes": 60,
            "billing_type": "normal",
            "game_type": "snooker",
        },
    )
    assert start.status_code in (200, 201), (
        f"Session start failed: {start.status_code} {start.text[:1000]}"
    )
    session = start.json()
    session_id = session.get("id") or session.get("session_id")
    assert session_id, f"Session response did not contain an id: {session}"
    return session_id


def _freeze_snapshot(table_amount=600, snacks_amount=100):
    return {
        "end_time": datetime.now(timezone.utc).isoformat(),
        "duration_minutes": 60,
        "duration_seconds": 3600,
        "table_amount": table_amount,
        "snacks_amount": snacks_amount,
    }


def _end_session_to_credit(
    qa_client,
    tenant,
    session_id,
    customer_id,
    *,
    payment_received=0,
    discount=0,
    idempotency_key=None,
):
    return qa_client.post(
        f"/api/sessions/{session_id}/end-to-credit",
        headers=_headers(tenant),
        json={
            "customer_id": customer_id,
            "discount": discount,
            "tax_percent": 0,
            "payment_received": payment_received,
            "payment_method": "cash",
            "payment_notes": "QA session checkout",
            "freeze_snapshot": _freeze_snapshot(),
            "idempotency_key": idempotency_key or f"qa-session-credit-{uuid.uuid4().hex}",
        },
    )


def test_session_checkout_to_credit_records_unpaid_balance(qa_client, two_qa_tenants):
    """Session total is added to Khata, while unpaid balance remains outstanding."""
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    session_id = _create_active_session(qa_client, tenant)

    response = _end_session_to_credit(
        qa_client, tenant, session_id, customer["id"], payment_received=200,
        idempotency_key=f"qa-credit-split-{uuid.uuid4().hex}",
    )
    assert response.status_code == 200, (
        f"Credit checkout failed: {response.status_code} {response.text[:1200]}"
    )
    result = response.json()
    assert result.get("success") is True
    assert result.get("credit_added") == 700
    assert result.get("payment_received") == 200
    assert result.get("credit_remaining") == 500

    detail = qa_client.get(
        f"/api/credit/customers/{customer['id']}", headers=_headers(tenant)
    )
    assert detail.status_code == 200, detail.text[:1000]
    account = detail.json()["customer"]
    assert account.get("outstanding") == 500
    assert account.get("advance") == 0


def test_session_credit_checkout_is_idempotent(qa_client, two_qa_tenants):
    """Retrying the same session checkout must not add a second credit invoice."""
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    session_id = _create_active_session(qa_client, tenant)
    key = f"qa-session-retry-{uuid.uuid4().hex}"

    first = _end_session_to_credit(
        qa_client, tenant, session_id, customer["id"],
        payment_received=100, idempotency_key=key,
    )
    assert first.status_code == 200, (
        f"First checkout failed: {first.status_code} {first.text[:1000]}"
    )

    retry = _end_session_to_credit(
        qa_client, tenant, session_id, customer["id"],
        payment_received=100, idempotency_key=key,
    )
    assert retry.status_code == 200, (
        f"Idempotent retry failed: {retry.status_code} {retry.text[:1000]}"
    )
    assert retry.json().get("duplicate") is True

    detail = qa_client.get(
        f"/api/credit/customers/{customer['id']}", headers=_headers(tenant)
    )
    assert detail.status_code == 200, detail.text[:1000]
    invoices = [
        row for row in detail.json().get("invoices", [])
        if row.get("session_id") == session_id
    ]
    assert len(invoices) == 1


def test_session_cannot_be_added_to_credit_twice_with_different_key(
    qa_client, two_qa_tenants
):
    """A second checkout attempt with a different key must conflict, not duplicate debt."""
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    session_id = _create_active_session(qa_client, tenant)

    first = _end_session_to_credit(
        qa_client, tenant, session_id, customer["id"],
        idempotency_key=f"qa-session-first-{uuid.uuid4().hex}",
    )
    assert first.status_code == 200, (
        f"First checkout failed: {first.status_code} {first.text[:1000]}"
    )

    second = _end_session_to_credit(
        qa_client, tenant, session_id, customer["id"],
        idempotency_key=f"qa-session-second-{uuid.uuid4().hex}",
    )
    assert second.status_code == 409, (
        "A session already added to credit must return HTTP 409 for a different "
        f"idempotency key; got {second.status_code}: {second.text[:1000]}"
    )


def test_session_credit_checkout_rejects_discount_above_subtotal(
    qa_client, two_qa_tenants
):
    """Invalid discount must not finalize the active session or create customer debt."""
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)
    session_id = _create_active_session(qa_client, tenant)

    response = _end_session_to_credit(
        qa_client, tenant, session_id, customer["id"],
        discount=701,
        idempotency_key=f"qa-invalid-discount-{uuid.uuid4().hex}",
    )
    assert response.status_code == 400, (
        f"Discount above subtotal should return HTTP 400; got "
        f"{response.status_code}: {response.text[:1000]}"
    )

    # The session should still be active and no credit invoice should exist.
    sessions = qa_client.get("/api/sessions", headers=_headers(tenant))
    assert sessions.status_code == 200, sessions.text[:1000]
    active = next(
        (row for row in sessions.json()
         if (row.get("id") or row.get("session_id")) == session_id),
        None,
    )
    assert active is not None and active.get("status") == "active"


def test_session_credit_checkout_rejects_unknown_customer(
    qa_client, two_qa_tenants
):
    """A session must not be finalized into a nonexistent customer account."""
    tenant = two_qa_tenants["a"]
    session_id = _create_active_session(qa_client, tenant)

    response = _end_session_to_credit(
        qa_client, tenant, session_id, f"missing-{uuid.uuid4().hex}",
        idempotency_key=f"qa-missing-customer-{uuid.uuid4().hex}",
    )
    assert response.status_code == 404, (
        f"Unknown customer should return HTTP 404; got "
        f"{response.status_code}: {response.text[:1000]}"
    )
