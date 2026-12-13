from __future__ import annotations

import uuid


def test_credit_customer_advance_and_payment_workflow(qa_client, two_qa_tenants):
    """Create a credit customer, receive an advance payment, and verify the ledger balance."""
    tenant = two_qa_tenants["a"]
    headers = tenant["headers"]
    suffix = uuid.uuid4().hex[:8]

    created = qa_client.post(
        "/api/credit/customers",
        headers=headers,
        json={
            "name": f"QA Credit Customer {suffix}",
            "mobile": f"9{uuid.uuid4().int % 1_000_000_000:09d}",
            "initial_amount": 500,
            "initial_balance_type": "advance",
            "initial_method": "cash",
        },
    )
    assert created.status_code == 200, (
        f"Credit customer creation failed: {created.status_code} {created.text[:1000]}"
    )
    customer = created.json()
    customer_id = customer["id"]
    assert float(customer.get("advance", 0)) == 500.0
    assert float(customer.get("outstanding", 0)) == 0.0

    payment = qa_client.post(
        f"/api/credit/customers/{customer_id}/payments",
        headers=headers,
        json={
            "amount": 200,
            "method": "upi",
            "notes": "Automated QA payment",
            "idempotency_key": f"qa-payment-{uuid.uuid4().hex}",
        },
    )
    assert payment.status_code == 200, (
        f"Recording credit payment failed: {payment.status_code} {payment.text[:1000]}"
    )
    assert payment.json().get("duplicate") is False

    detail = qa_client.get(
        f"/api/credit/customers/{customer_id}",
        headers=headers,
    )
    assert detail.status_code == 200, (
        f"Credit customer detail failed: {detail.status_code} {detail.text[:1000]}"
    )
    account = detail.json()["customer"]
    assert float(account["advance"]) == 700.0
    assert float(account["outstanding"]) == 0.0

    payment_rows = [
        row for row in detail.json().get("ledger", [])
        if row.get("type") == "payment_received"
    ]
    assert any(float(row.get("amount", 0)) == 200.0 for row in payment_rows), (
        "The received payment was not present in the customer's ledger."
    )


def test_membership_creation_workflow(qa_client, two_qa_tenants):
    """Create a membership and verify it appears in the active membership list."""
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    payload = {
        "member_name": f"QA Member {suffix}",
        "phone": f"8{uuid.uuid4().int % 1_000_000_000:09d}",
        "plan": "bronze",
    }

    created = qa_client.post(
        "/api/memberships",
        headers=tenant["headers"],
        json=payload,
    )
    assert created.status_code == 200, (
        f"Membership creation failed: {created.status_code} {created.text[:1000]}"
    )
    membership = created.json()
    assert membership["member_name"] == payload["member_name"]
    assert membership["status"] == "active"
    assert membership.get("id")

    listing = qa_client.get("/api/memberships", headers=tenant["headers"])
    assert listing.status_code == 200, (
        f"Membership listing failed: {listing.status_code} {listing.text[:1000]}"
    )
    assert any(row.get("id") == membership["id"] for row in listing.json()), (
        "Newly created membership was not returned by the membership list."
    )


def test_food_only_order_checkout_and_inventory_workflow(qa_client, two_qa_tenants):
    """Create a QA snack, sell it as a completed food-only order, and verify stock and invoice."""
    tenant = two_qa_tenants["a"]
    headers = tenant["headers"]
    suffix = uuid.uuid4().hex[:8]

    snack_response = qa_client.post(
        "/api/snacks",
        headers=headers,
        json={
            "name": f"QA Juice {suffix}",
            "category": "QA Test",
            "price": 50,
            "stock_quantity": 10,
        },
    )
    assert snack_response.status_code == 200, (
        f"Snack creation failed: {snack_response.status_code} {snack_response.text[:1000]}"
    )
    snack = snack_response.json()

    order_response = qa_client.post(
        "/api/food-orders",
        headers=headers,
        json={
            "customer_name": f"QA Food Customer {suffix}",
            "items": [{"snack_id": snack["id"], "quantity": 2}],
            "discount": 10,
            "payment_method": "cash",
            "status": "completed",
        },
    )
    assert order_response.status_code == 200, (
        f"Food-only checkout failed: {order_response.status_code} {order_response.text[:1000]}"
    )
    order = order_response.json()
    assert order["status"] == "completed"
    assert float(order["total"]) == 100.0
    assert float(order["discount"]) == 10.0
    assert float(order["final_total"]) == 90.0
    assert order.get("invoice_no"), "Completed food-only order should have an invoice number."

    snacks_response = qa_client.get("/api/snacks", headers=headers)
    assert snacks_response.status_code == 200, (
        f"Snack inventory read failed: {snacks_response.status_code} {snacks_response.text[:1000]}"
    )
    updated_snack = next(row for row in snacks_response.json() if row["id"] == snack["id"])
    assert int(updated_snack["stock_quantity"]) == 8

    order_detail = qa_client.get(f"/api/food-orders/{order['id']}", headers=headers)
    assert order_detail.status_code == 200, (
        f"Food order detail failed: {order_detail.status_code} {order_detail.text[:1000]}"
    )
    assert order_detail.json()["invoice_no"] == order["invoice_no"]
    assert order_detail.json()["status"] == "completed"
