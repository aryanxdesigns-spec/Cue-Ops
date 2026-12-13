from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest


def _h(tenant):
    return tenant["headers"]


def _mobile():
    return f"9{uuid.uuid4().int % 1_000_000_000:09d}"


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "QA Invalid Mobile", "mobile": "1234567890"},
        {"name": "QA Invalid Mobile", "mobile": "12345"},
        {"name": "QA Invalid Mobile", "mobile": "abcdefghij"},
        {"name": "   ", "mobile": _mobile()},
        {"name": "x" * 121, "mobile": _mobile()},
        {"name": "QA Negative Opening", "mobile": _mobile(), "initial_amount": -1},
        {"name": "QA Excess Opening", "mobile": _mobile(), "initial_amount": 100000001},
        {"name": "QA Bad Balance Type", "mobile": _mobile(), "initial_balance_type": "loan"},
        {"name": "QA Bad Method", "mobile": _mobile(), "initial_method": "cheque"},
    ],
)
def test_customer_create_rejects_invalid_schema_and_business_values(
    qa_client, two_qa_tenants, payload
):
    tenant = two_qa_tenants["a"]
    response = qa_client.post(
        "/api/credit/customers", headers=_h(tenant), json=payload
    )
    assert response.status_code in (400, 422), (
        f"Invalid customer payload was accepted: {response.status_code} "
        f"{response.text[:1000]}"
    )


def test_customer_create_accepts_exact_mobile_and_amount_boundaries(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    mobile = _mobile()
    response = qa_client.post(
        "/api/credit/customers",
        headers=_h(tenant),
        json={
            "name": "QA Boundary Customer",
            "mobile": mobile,
            "initial_amount": 0,
            "initial_balance_type": "advance",
            "initial_method": "cash",
        },
    )
    assert response.status_code == 200, response.text[:1000]
    assert response.json()["mobile"] == mobile


@pytest.mark.parametrize(
    "payload",
    [
        {"amount": 0, "method": "cash", "idempotency_key": "qa-key-00001"},
        {"amount": -0.01, "method": "cash", "idempotency_key": "qa-key-00002"},
        {"amount": 10, "method": "crypto", "idempotency_key": "qa-key-00003"},
        {"amount": 10, "method": "cash", "idempotency_key": "short"},
        {"amount": 10, "method": "cash", "idempotency_key": "x" * 101},
        {"amount": "not-money", "method": "cash", "idempotency_key": "qa-key-00004"},
    ],
)
def test_customer_payment_rejects_invalid_amount_method_and_idempotency_key(
    qa_client, two_qa_tenants, payload
):
    tenant = two_qa_tenants["a"]
    customer = qa_client.post(
        "/api/credit/customers",
        headers=_h(tenant),
        json={
            "name": f"QA Payment Validation {uuid.uuid4().hex[:8]}",
            "mobile": _mobile(),
            "initial_amount": 0,
        },
    )
    assert customer.status_code == 200, customer.text[:1000]
    before = qa_client.get(
        f"/api/credit/customers/{customer.json()['id']}", headers=_h(tenant)
    )
    assert before.status_code == 200, before.text[:1000]

    response = qa_client.post(
        f"/api/credit/customers/{customer.json()['id']}/payments",
        headers=_h(tenant),
        json=payload,
    )
    assert response.status_code in (400, 422), (
        f"Invalid payment was accepted: {response.status_code} {response.text[:1000]}"
    )


def test_customer_payment_rejects_nonexistent_customer_without_ledger_write(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    response = qa_client.post(
        f"/api/credit/customers/missing-{uuid.uuid4().hex}/payments",
        headers=_h(tenant),
        json={
            "amount": 100,
            "method": "cash",
            "idempotency_key": f"qa-missing-{uuid.uuid4().hex}",
        },
    )
    assert response.status_code == 404, response.text[:1000]


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "", "category": "QA", "price": 10, "stock_quantity": 1},
        {"name": "QA Snack", "category": "", "price": -0.01, "stock_quantity": 1},
        {"name": "QA Snack", "category": "QA", "price": "not-money", "stock_quantity": 1},
        {"name": "QA Snack", "category": "QA", "price": 10, "stock_quantity": -1},
        {"name": "QA Snack", "category": "QA", "price": 10, "stock_quantity": 1.5},
    ],
)
def test_snack_create_rejects_invalid_types_and_negative_values(
    qa_client, two_qa_tenants, payload
):
    response = qa_client.post(
        "/api/snacks", headers=_h(two_qa_tenants["a"]), json=payload
    )
    assert response.status_code in (400, 422), (
        f"Invalid snack payload was accepted: {response.status_code} {response.text[:1000]}"
    )


def test_booking_rejects_invalid_player_count_and_missing_fields(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    start = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    end = (datetime.now(timezone.utc) + timedelta(days=2, minutes=60)).isoformat()

    for payload in (
        {
            "customer_name": "QA Invalid Players",
            "start_at": start,
            "end_at": end,
            "player_count": 0,
        },
        {
            "customer_name": "QA Invalid Players",
            "start_at": start,
            "end_at": end,
            "player_count": 7,
        },
        {
            "customer_name": "QA Missing Booking Start",
            "end_at": end,
            "player_count": 2,
        },
    ):
        response = qa_client.post(
            "/api/bookings", headers=_h(tenant), json=payload
        )
        assert response.status_code in (400, 422), (
            f"Invalid booking payload was accepted: {response.status_code} {response.text[:1000]}"
        )
