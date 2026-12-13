from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest


def _headers(tenant):
    return tenant["headers"]


def _create_customer(qa_client, tenant, *, amount=0, balance_type="advance"):
    suffix = uuid.uuid4().hex[:8]
    response = qa_client.post(
        "/api/credit/customers",
        headers=_headers(tenant),
        json={
            "name": f"QA Phase5 Ledger {suffix}",
            "mobile": f"9{uuid.uuid4().int % 1_000_000_000:09d}",
            "initial_amount": amount,
            "initial_balance_type": balance_type,
            "initial_method": "cash",
        },
    )
    assert response.status_code == 200, (
        f"Customer creation failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _customer_detail(qa_client, tenant, customer_id):
    response = qa_client.get(
        f"/api/credit/customers/{customer_id}",
        headers=_headers(tenant),
    )
    assert response.status_code == 200, (
        f"Customer detail failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _receive_payment(qa_client, tenant, customer_id, amount, *, key=None):
    return qa_client.post(
        f"/api/credit/customers/{customer_id}/payments",
        headers=_headers(tenant),
        json={
            "amount": amount,
            "method": "upi",
            "notes": "QA Phase 5 ledger integrity",
            "idempotency_key": key or f"qa-phase5-{uuid.uuid4().hex}",
        },
    )


def _create_active_session(qa_client, tenant):
    suffix = uuid.uuid4().hex[:8]
    table_response = qa_client.post(
        "/api/tables",
        headers=_headers(tenant),
        json={
            "table_number": f"QA-P5-ADV-{suffix}",
            "table_name": f"QA Phase5 Advance {suffix}",
            "table_size": "large",
            "table_type_name": "QA Large",
            "supported_games": ["snooker"],
            "hourly_rate": 100,
            "status": "available",
        },
    )
    assert table_response.status_code in (200, 201), (
        f"Table creation failed: {table_response.status_code} "
        f"{table_response.text[:1000]}"
    )

    start = qa_client.post(
        "/api/sessions/start",
        headers=_headers(tenant),
        json={
            "table_id": table_response.json()["id"],
            "customer_name": f"QA Phase5 Session {suffix}",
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
    assert session_id, f"Session response has no ID: {session}"
    return session_id


def _checkout_session_to_credit(
    qa_client, tenant, session_id, customer_id, *, key=None
):
    return qa_client.post(
        f"/api/sessions/{session_id}/end-to-credit",
        headers=_headers(tenant),
        json={
            "customer_id": customer_id,
            "discount": 0,
            "tax_percent": 0,
            "payment_received": 0,
            "payment_method": "cash",
            "payment_notes": "QA existing advance auto-application",
            "freeze_snapshot": {
                "end_time": datetime.now(timezone.utc).isoformat(),
                "duration_minutes": 60,
                "duration_seconds": 3600,
                "table_amount": 600,
                "snacks_amount": 100,
            },
            "idempotency_key": key or f"qa-phase5-session-{uuid.uuid4().hex}",
        },
    )


def test_existing_advance_is_applied_to_new_session_credit_invoice(
    qa_client, two_qa_tenants
):
    """Existing advance must settle a new credit invoice before new debt is created."""
    tenant = two_qa_tenants["a"]
    customer = _create_customer(
        qa_client, tenant, amount=1000, balance_type="advance"
    )
    session_id = _create_active_session(qa_client, tenant)

    checkout = _checkout_session_to_credit(
        qa_client, tenant, session_id, customer["id"]
    )
    assert checkout.status_code == 200, (
        f"Credit checkout failed: {checkout.status_code} {checkout.text[:1200]}"
    )
    result = checkout.json()
    assert result.get("credit_added") == 700
    assert result.get("credit_remaining") == 0

    detail = _customer_detail(qa_client, tenant, customer["id"])
    account = detail["customer"]
    assert float(account["outstanding"]) == 0
    assert float(account["advance"]) == 300

    invoice = next(
        row for row in detail["invoices"] if row.get("session_id") == session_id
    )
    assert float(invoice["amount"]) == 700
    assert float(invoice["remaining"]) == 0
    assert invoice["status"] == "settled"

    advance_rows = [
        row for row in detail["ledger"] if row.get("type") == "advance_applied"
    ]
    assert any(float(row.get("amount", 0)) == 700 for row in advance_rows)


@pytest.mark.parametrize(
    ("amount", "balance_type", "expected_message"),
    [
        (500, "outstanding", "outstanding debt"),
        (500, "advance", "advance balance"),
    ],
)
def test_customer_with_nonzero_balance_cannot_be_deleted(
    qa_client, two_qa_tenants, amount, balance_type, expected_message
):
    tenant = two_qa_tenants["a"]
    customer = _create_customer(
        qa_client, tenant, amount=amount, balance_type=balance_type
    )

    response = qa_client.delete(
        f"/api/credit/customers/{customer['id']}",
        headers=_headers(tenant),
    )
    assert response.status_code == 409, (
        f"Account with {balance_type} balance must not be deletable: "
        f"{response.status_code} {response.text[:1000]}"
    )
    assert expected_message in response.text.lower()

    detail = _customer_detail(qa_client, tenant, customer["id"])
    assert detail["customer"]["status"] != "deleted"


def test_customer_update_rejects_blank_name_and_invalid_mobile(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    customer = _create_customer(qa_client, tenant)

    blank_name = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=_headers(tenant),
        json={"name": "   "},
    )
    assert blank_name.status_code == 400, (
        f"Blank name should be rejected: {blank_name.status_code} "
        f"{blank_name.text[:500]}"
    )

    invalid_mobile = qa_client.patch(
        f"/api/credit/customers/{customer['id']}",
        headers=_headers(tenant),
        json={"mobile": "12345"},
    )
    assert invalid_mobile.status_code == 400, (
        f"Invalid mobile should be rejected: {invalid_mobile.status_code} "
        f"{invalid_mobile.text[:500]}"
    )

    detail = _customer_detail(qa_client, tenant, customer["id"])
    assert detail["customer"]["name"] == customer["name"]
    assert detail["customer"]["mobile"] == customer["mobile"]


def test_customer_transaction_filter_returns_only_requested_customer_and_type(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    customer_a = _create_customer(
        qa_client, tenant, amount=500, balance_type="outstanding"
    )
    customer_b = _create_customer(
        qa_client, tenant, amount=800, balance_type="outstanding"
    )

    payment = _receive_payment(
        qa_client, tenant, customer_a["id"], 100
    )
    assert payment.status_code == 200, payment.text[:1000]

    response = qa_client.get(
        "/api/credit/transactions",
        headers=_headers(tenant),
        params={
            "customer_id": customer_a["id"],
            "transaction_type": "payment_received",
        },
    )
    assert response.status_code == 200, response.text[:1000]
    rows = response.json()
    assert rows
    assert all(row.get("customer_id") == customer_a["id"] for row in rows)
    assert all(row.get("type") == "payment_received" for row in rows)
    assert not any(row.get("customer_id") == customer_b["id"] for row in rows)


def test_credit_receipt_detail_is_not_accessible_from_another_tenant(
    qa_client, two_qa_tenants
):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    customer = _create_customer(
        qa_client, tenant_a, amount=500, balance_type="outstanding"
    )

    payment = _receive_payment(
        qa_client, tenant_a, customer["id"], 100
    )
    assert payment.status_code == 200, payment.text[:1000]
    payment_id = payment.json()["payment"]["id"]

    own_receipt = qa_client.get(
        f"/api/credit/receipts/{payment_id}",
        headers=_headers(tenant_a),
    )
    assert own_receipt.status_code == 200, own_receipt.text[:1000]

    cross_tenant_receipt = qa_client.get(
        f"/api/credit/receipts/{payment_id}",
        headers=_headers(tenant_b),
    )
    assert cross_tenant_receipt.status_code == 404, (
        "A payment receipt from another tenant must not be visible: "
        f"{cross_tenant_receipt.status_code} {cross_tenant_receipt.text[:1000]}"
    )


def test_idempotency_key_cannot_be_reused_for_a_different_customer(
    qa_client, two_qa_tenants
):
    """Regression test: a payment retry key must never alias another customer's payment."""
    tenant = two_qa_tenants["a"]
    customer_a = _create_customer(
        qa_client, tenant, amount=500, balance_type="outstanding"
    )
    customer_b = _create_customer(
        qa_client, tenant, amount=500, balance_type="outstanding"
    )
    key = f"qa-cross-customer-key-{uuid.uuid4().hex}"

    first = _receive_payment(
        qa_client, tenant, customer_a["id"], 100, key=key
    )
    assert first.status_code == 200, first.text[:1000]

    second = _receive_payment(
        qa_client, tenant, customer_b["id"], 100, key=key
    )
    assert second.status_code == 409, (
        "Reusing a payment idempotency key for another customer must return "
        "HTTP 409 rather than returning the first customer's payment. "
        f"Got {second.status_code}: {second.text[:1000]}"
    )

    detail_a = _customer_detail(qa_client, tenant, customer_a["id"])
    detail_b = _customer_detail(qa_client, tenant, customer_b["id"])
    assert float(detail_a["customer"]["outstanding"]) == 400
    assert float(detail_b["customer"]["outstanding"]) == 500
    assert not any(
        row.get("type") == "payment_received" for row in detail_b["ledger"]
    )
