from __future__ import annotations

import uuid


def _create_credit_customer(qa_client, headers, *, amount=0, balance_type="advance"):
    suffix = uuid.uuid4().hex[:8]
    response = qa_client.post(
        "/api/credit/customers",
        headers=headers,
        json={
            "name": f"QA Billing Customer {suffix}",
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


def _receive_payment(qa_client, headers, customer_id, amount, *, key=None):
    return qa_client.post(
        f"/api/credit/customers/{customer_id}/payments",
        headers=headers,
        json={
            "amount": amount,
            "method": "upi",
            "notes": "Automated QA payment",
            "idempotency_key": key or f"qa-pay-{uuid.uuid4().hex}",
        },
    )


def _customer_detail(qa_client, headers, customer_id):
    response = qa_client.get(
        f"/api/credit/customers/{customer_id}",
        headers=headers,
    )
    assert response.status_code == 200, (
        f"Customer detail failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def test_opening_outstanding_balance_creates_customer_due(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    customer = _create_credit_customer(
        qa_client, tenant["headers"], amount=750, balance_type="outstanding"
    )

    assert float(customer.get("outstanding", 0)) == 750.0
    assert float(customer.get("advance", 0)) == 0.0

    detail = _customer_detail(qa_client, tenant["headers"], customer["id"])
    assert float(detail["customer"]["outstanding"]) == 750.0
    assert float(detail["customer"]["advance"]) == 0.0
    assert any(
        invoice.get("source_type") == "opening_balance"
        and float(invoice.get("remaining", 0)) == 750.0
        for invoice in detail.get("invoices", [])
    ), "Opening outstanding balance must have a corresponding open invoice."


def test_payment_reduces_outstanding_and_allocates_to_invoice(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    customer = _create_credit_customer(
        qa_client, tenant["headers"], amount=1000, balance_type="outstanding"
    )

    payment = _receive_payment(qa_client, tenant["headers"], customer["id"], 400)
    assert payment.status_code == 200, (
        f"Payment failed: {payment.status_code} {payment.text[:1000]}"
    )
    assert payment.json().get("duplicate") is False

    detail = _customer_detail(qa_client, tenant["headers"], customer["id"])
    assert float(detail["customer"]["outstanding"]) == 600.0
    assert float(detail["customer"]["advance"]) == 0.0

    invoice = next(
        row for row in detail["invoices"]
        if row.get("source_type") == "opening_balance"
    )
    assert float(invoice["remaining"]) == 600.0
    assert invoice["status"] == "partial"


def test_overpayment_clears_due_and_creates_advance(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    customer = _create_credit_customer(
        qa_client, tenant["headers"], amount=300, balance_type="outstanding"
    )

    payment = _receive_payment(qa_client, tenant["headers"], customer["id"], 500)
    assert payment.status_code == 200, (
        f"Overpayment failed: {payment.status_code} {payment.text[:1000]}"
    )

    detail = _customer_detail(qa_client, tenant["headers"], customer["id"])
    assert float(detail["customer"]["outstanding"]) == 0.0
    assert float(detail["customer"]["advance"]) == 200.0

    payment_rows = [
        row for row in detail.get("ledger", [])
        if row.get("type") == "payment_received"
    ]
    assert any(
        float(row.get("amount", 0)) == 500.0
        and float(row.get("advance_added", 0)) == 200.0
        for row in payment_rows
    ), "Ledger must record the full payment and the excess as advance."


def test_payment_idempotency_does_not_record_same_payment_twice(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    customer = _create_credit_customer(
        qa_client, tenant["headers"], amount=1000, balance_type="outstanding"
    )
    key = f"qa-idempotent-{uuid.uuid4().hex}"

    first = _receive_payment(
        qa_client, tenant["headers"], customer["id"], 250, key=key
    )
    second = _receive_payment(
        qa_client, tenant["headers"], customer["id"], 250, key=key
    )

    assert first.status_code == 200, first.text[:1000]
    assert second.status_code == 200, second.text[:1000]
    assert first.json().get("duplicate") is False
    assert second.json().get("duplicate") is True

    detail = _customer_detail(qa_client, tenant["headers"], customer["id"])
    payment_rows = [
        row for row in detail.get("ledger", [])
        if row.get("type") == "payment_received"
    ]
    assert len(payment_rows) == 1, "Idempotent retry must not create a second ledger payment."
    assert float(detail["customer"]["outstanding"]) == 750.0


def test_zero_or_negative_credit_payment_is_rejected(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    customer = _create_credit_customer(
        qa_client, tenant["headers"], amount=500, balance_type="outstanding"
    )

    for amount in (0, -10):
        response = _receive_payment(
            qa_client, tenant["headers"], customer["id"], amount
        )
        assert response.status_code == 422, (
            f"Invalid payment {amount} should be rejected; got "
            f"{response.status_code}: {response.text[:500]}"
        )

    detail = _customer_detail(qa_client, tenant["headers"], customer["id"])
    assert float(detail["customer"]["outstanding"]) == 500.0
    assert not any(
        row.get("type") == "payment_received"
        for row in detail.get("ledger", [])
    )


def test_payment_receipt_matches_recorded_customer_payment(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    customer = _create_credit_customer(
        qa_client, tenant["headers"], amount=900, balance_type="outstanding"
    )

    response = _receive_payment(qa_client, tenant["headers"], customer["id"], 300)
    assert response.status_code == 200, response.text[:1000]
    payment = response.json()["payment"]

    receipt = qa_client.get(
        f"/api/credit/receipts/{payment['id']}",
        headers=tenant["headers"],
    )
    assert receipt.status_code == 200, (
        f"Receipt lookup failed: {receipt.status_code} {receipt.text[:1000]}"
    )
    receipt_data = receipt.json()
    assert float(receipt_data["amount"]) == 300.0
    assert receipt_data["customer"]["id"] == customer["id"]
    assert float(receipt_data["previous_outstanding"]) == 900.0
    assert float(receipt_data["remaining_outstanding"]) == 600.0


def test_customer_credit_accounts_are_isolated_between_tenants(qa_client, two_qa_tenants):
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    customer = _create_credit_customer(
        qa_client, tenant_a["headers"], amount=625, balance_type="outstanding"
    )

    visible_in_a = qa_client.get(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant_a["headers"],
    )
    invisible_in_b = qa_client.get(
        f"/api/credit/customers/{customer['id']}",
        headers=tenant_b["headers"],
    )

    assert visible_in_a.status_code == 200, visible_in_a.text[:500]
    assert invisible_in_b.status_code == 404, (
        "A customer credit account from one tenant must not be visible in another."
    )
