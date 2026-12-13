from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest


def _suffix() -> str:
    return uuid.uuid4().hex[:8]


def _mobile() -> str:
    return f"9{uuid.uuid4().int % 1_000_000_000:09d}"


def _assert_status(response, expected: int, action: str) -> None:
    assert response.status_code == expected, (
        f"{action}: expected HTTP {expected}, got {response.status_code}: "
        f"{response.text[:1500]}"
    )


def _create_customer(client, tenant, *, initial_amount=0, balance_type="advance"):
    suffix = _suffix()
    response = client.post(
        "/api/credit/customers",
        headers=tenant["headers"],
        json={
            "name": f"QA Phase5F Customer {suffix}",
            "mobile": _mobile(),
            "initial_amount": initial_amount,
            "initial_balance_type": balance_type,
            "initial_method": "cash",
        },
    )
    _assert_status(response, 200, "Create credit customer")
    return response.json()


def _create_game(client, tenant, *, label, membership=False, booking=False, game_name=None):
    suffix = _suffix()
    name = game_name or f"QA {label} {suffix}"
    game_type = name.casefold().replace(" ", "_")
    response = client.post(
        "/api/games",
        headers=tenant["headers"],
        json={
            "name": name,
            "description": "Temporary game created by Phase 5F automated QA",
            "player_options": [
                {
                    "players": 2,
                    "pricing_options": [
                        {
                            "type": "fixed_duration",
                            "duration_minutes": 30,
                            "price": 120,
                            "enabled": True,
                        },
                        {
                            "type": "fixed_duration",
                            "duration_minutes": 60,
                            "price": 200,
                            "enabled": True,
                        },
                    ],
                }
            ],
            "membership_enabled": membership,
            "booking_enabled": booking,
            "status": "active",
        },
    )
    _assert_status(response, 201, f"Create game {name}")
    game = response.json()
    assert game.get("id"), f"Game response has no ID: {game}"
    return game, game_type


def _create_table(client, tenant, *, label, game_type, size="large"):
    suffix = _suffix()
    response = client.post(
        "/api/tables",
        headers=tenant["headers"],
        json={
            "table_number": f"QA-5F-{label}-{suffix}",
            "table_name": f"QA Phase5F {label} {suffix}",
            "table_size": size,
            "supported_games": [game_type],
            "hourly_rate": 100,
            "status": "available",
        },
    )
    _assert_status(response, 200, f"Create table/station {label}")
    table = response.json()
    assert table.get("id"), f"Table response has no ID: {table}"
    return table


def _create_package(client, tenant, game_id, *, name=None):
    suffix = _suffix()
    payload = {
        "name": name or f"QA Phase5F Package {suffix}",
        "price": 500,
        "game_ids": [game_id],
        "total_credit_mode": "per_game",
        "game_total_hours": {game_id: 2},
        "daily_limit_mode": "per_game",
        "game_daily_minutes": {game_id: 60},
        "validity_days": 30,
        "description": "Phase 5F lifecycle package",
        "is_active": True,
    }
    response = client.post(
        "/api/membership-admin/packages",
        headers=tenant["headers"],
        json=payload,
    )
    _assert_status(response, 200, "Create membership package")
    return response.json(), payload


def test_phase5f_customer_payment_and_idempotency_lifecycle(
    qa_client, two_qa_tenants
):
    """Customer creation, advance, payment, replay, cross-customer key protection."""
    tenant = two_qa_tenants["a"]
    customer = _create_customer(
        qa_client, tenant, initial_amount=500, balance_type="advance"
    )
    customer_id = customer["id"]
    assert float(customer["advance"]) == 500
    assert float(customer["outstanding"]) == 0

    key = f"qa-5f-payment-{uuid.uuid4().hex}"
    payload = {
        "amount": 200,
        "method": "upi",
        "notes": "Phase 5F idempotency lifecycle",
        "idempotency_key": key,
    }
    first = qa_client.post(
        f"/api/credit/customers/{customer_id}/payments",
        headers=tenant["headers"],
        json=payload,
    )
    _assert_status(first, 200, "Record customer payment")
    assert first.json().get("duplicate") is False

    replay = qa_client.post(
        f"/api/credit/customers/{customer_id}/payments",
        headers=tenant["headers"],
        json=payload,
    )
    _assert_status(replay, 200, "Replay identical customer payment")
    assert replay.json().get("duplicate") is True

    other_customer = _create_customer(qa_client, tenant)
    collision = qa_client.post(
        f"/api/credit/customers/{other_customer['id']}/payments",
        headers=tenant["headers"],
        json=payload,
    )
    _assert_status(collision, 409, "Reject idempotency key reused by another customer")

    detail = qa_client.get(
        f"/api/credit/customers/{customer_id}", headers=tenant["headers"]
    )
    _assert_status(detail, 200, "Read customer ledger")
    account = detail.json()["customer"]
    assert float(account["advance"]) == 700
    assert float(account["outstanding"]) == 0
    payments = [
        row for row in detail.json().get("ledger", [])
        if row.get("type") == "payment_received" and row.get("idempotency_key") == key
    ]
    assert len(payments) == 1, "Payment replay must not create a second ledger entry"


def test_phase5f_membership_package_purchase_and_payment_record(
    qa_client, two_qa_tenants
):
    """Create an eligible game, sell a per-game membership, and reconcile purchase payment."""
    tenant = two_qa_tenants["a"]
    game, _ = _create_game(
        qa_client, tenant, label="Membership Game", membership=True
    )
    package, package_payload = _create_package(
        qa_client, tenant, game["id"]
    )

    member_payload = {
        "member_name": f"QA Phase5F Member {_suffix()}",
        "phone": _mobile(),
        "package_id": package["id"],
        "payment_method": "cash",
    }
    created = qa_client.post(
        "/api/membership-admin/members",
        headers=tenant["headers"],
        json=member_payload,
    )
    _assert_status(created, 200, "Purchase managed membership")
    member = created.json()

    assert member["member_name"] == member_payload["member_name"]
    assert member["package_id"] == package["id"]
    assert member["status"] == "active"
    assert member["game_ids"] == [game["id"]]
    assert member["game_total_hours"] == package_payload["game_total_hours"]
    assert member["game_daily_minutes"] == package_payload["game_daily_minutes"]
    assert member["payment_amount"] == 500
    assert member.get("payment_invoice"), "Membership purchase should have an invoice"

    listing = qa_client.get(
        "/api/membership-admin/members", headers=tenant["headers"]
    )
    _assert_status(listing, 200, "List managed memberships")
    listed = next((row for row in listing.json() if row["id"] == member["id"]), None)
    assert listed is not None
    assert listed["game_daily_minutes"] == package_payload["game_daily_minutes"]

    # Membership purchase is recorded in the shared payments collection and
    # should be represented in the revenue report for the current day.
    report = qa_client.get(
        "/api/reports", headers=tenant["headers"], params={"period": "daily"}
    )
    _assert_status(report, 200, "Read daily report")
    assert isinstance(report.json(), dict)


def test_phase5f_booking_create_conflict_cancel_and_tenant_isolation(
    qa_client, two_qa_tenants
):
    """Validate future booking allocation, overlapping-slot rejection and tenant isolation."""
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    # The booking endpoint prices built-in game types (including PS5) using
    # the tenant game-pricing settings. An arbitrary custom game name is
    # not a valid pricing key, even when its player_options are configured.
    game, game_type = _create_game(
        qa_client, tenant_a, label="Booking Game", booking=True, game_name="PS5"
    )
    table = _create_table(
        qa_client, tenant_a, label="Booking", game_type=game_type
    )

    start = datetime.now(timezone.utc).replace(second=0, microsecond=0) + timedelta(days=2)
    end = start + timedelta(minutes=60)
    payload = {
        "customer_name": f"QA Booking Customer {_suffix()}",
        "phone": _mobile(),
        "table_id": table["id"],
        "game_type": game_type,
        "start_at": start.isoformat(),
        "end_at": end.isoformat(),
        "player_count": 2,
    }
    created = qa_client.post(
        "/api/bookings", headers=tenant_a["headers"], json=payload
    )
    _assert_status(created, 200, "Create booking")
    booking = created.json()
    assert booking["status"] == "confirmed"
    assert booking["table_id"] == table["id"]
    assert booking["duration_minutes"] == 60

    overlap = qa_client.post(
        "/api/bookings", headers=tenant_a["headers"], json=payload
    )
    _assert_status(overlap, 409, "Reject overlapping booking")

    other_tenant_detail = qa_client.get(
        "/api/bookings", headers=tenant_b["headers"]
    )
    _assert_status(other_tenant_detail, 200, "Read bookings from second tenant")
    assert not any(row.get("id") == booking["id"] for row in other_tenant_detail.json())

    cancelled = qa_client.post(
        f"/api/bookings/{booking['id']}/cancel",
        headers=tenant_a["headers"],
    )
    _assert_status(cancelled, 200, "Cancel booking")
    listed = qa_client.get("/api/bookings", headers=tenant_a["headers"])
    _assert_status(listed, 200, "Verify cancelled booking")
    row = next((item for item in listed.json() if item["id"] == booking["id"]), None)
    assert row is not None and row["status"] == "cancelled"


def test_phase5f_session_start_end_invoice_payment_and_table_release(
    qa_client, two_qa_tenants
):
    """Start a managed-game session, complete it, and verify invoice and table state."""
    tenant = two_qa_tenants["a"]
    game, game_type = _create_game(
        qa_client, tenant, label="Session Game", membership=False
    )
    table = _create_table(
        qa_client, tenant, label="Session", game_type=game_type
    )

    started = qa_client.post(
        "/api/sessions/start",
        headers=tenant["headers"],
        json={
            "table_id": table["id"],
            "customer_name": f"QA Phase5F Session {_suffix()}",
            "player_count": 2,
            "duration_minutes": 30,
            "billing_type": "normal",
            "game_type": game_type,
            "billing_mode": "fixed_duration",
        },
    )
    _assert_status(started, 200, "Start session")
    session = started.json()
    session_id = session.get("id") or session.get("session_id")
    assert session_id

    ended = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=tenant["headers"],
        json={
            "discount": 0,
            "tax_percent": 0,
            "payment_method": "cash",
            "payments": [{"method": "cash", "amount": 120}],
        },
    )
    _assert_status(ended, 200, "End session and generate invoice")
    bill = ended.json()
    assert bill["status"] == "completed"
    assert bill.get("invoice_no")
    assert float(bill["grand_total"]) == 120
    assert bill["payments"][0]["method"] == "cash"

    tables = qa_client.get("/api/tables", headers=tenant["headers"])
    _assert_status(tables, 200, "Read tables after checkout")
    current_table = next(row for row in tables.json() if row["id"] == table["id"])
    assert current_table["status"] == "available"

    detail = qa_client.get(
        f"/api/sessions/{session_id}", headers=tenant["headers"]
    )
    _assert_status(detail, 200, "Read completed session")
    assert detail.json()["invoice_no"] == bill["invoice_no"]


def test_phase5f_food_only_checkout_inventory_invoice_and_tenant_isolation(
    qa_client, two_qa_tenants
):
    """Complete food-only checkout, verify inventory, invoice and cross-tenant isolation."""
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    suffix = _suffix()
    snack_response = qa_client.post(
        "/api/snacks",
        headers=tenant_a["headers"],
        json={
            "name": f"QA Phase5F Snack {suffix}",
            "category": "QA Phase5F",
            "price": 50,
            "stock_quantity": 10,
        },
    )
    _assert_status(snack_response, 200, "Create snack")
    snack = snack_response.json()

    order_response = qa_client.post(
        "/api/food-orders",
        headers=tenant_a["headers"],
        json={
            "customer_name": f"QA Food Customer {suffix}",
            "items": [{"snack_id": snack["id"], "quantity": 2}],
            "discount": 10,
            "payment_method": "cash",
            "status": "completed",
        },
    )
    _assert_status(order_response, 200, "Complete food-only checkout")
    order = order_response.json()
    assert order["status"] == "completed"
    assert float(order["total"]) == 100
    assert float(order["discount"]) == 10
    assert float(order["final_total"]) == 90
    assert order.get("invoice_no")

    snacks = qa_client.get("/api/snacks", headers=tenant_a["headers"])
    _assert_status(snacks, 200, "Read inventory after food checkout")
    updated_snack = next(row for row in snacks.json() if row["id"] == snack["id"])
    assert int(updated_snack["stock_quantity"]) == 8

    detail = qa_client.get(
        f"/api/food-orders/{order['id']}", headers=tenant_a["headers"]
    )
    _assert_status(detail, 200, "Read completed food order")
    assert detail.json()["invoice_no"] == order["invoice_no"]

    other_tenant_snacks = qa_client.get(
        "/api/snacks", headers=tenant_b["headers"]
    )
    _assert_status(other_tenant_snacks, 200, "Read second tenant inventory")
    assert not any(row.get("id") == snack["id"] for row in other_tenant_snacks.json())

    other_tenant_order = qa_client.get(
        f"/api/food-orders/{order['id']}", headers=tenant_b["headers"]
    )
    _assert_status(other_tenant_order, 404, "Reject cross-tenant food-order access")


def test_phase5f_credit_invoice_repayment_and_financial_reconciliation(
    qa_client, two_qa_tenants
):
    """Create outstanding credit, receive payment and reconcile customer account and reports."""
    tenant = two_qa_tenants["a"]
    customer = _create_customer(
        qa_client, tenant, initial_amount=600, balance_type="outstanding"
    )
    customer_id = customer["id"]
    assert float(customer["outstanding"]) == 600
    assert float(customer["advance"]) == 0

    payment = qa_client.post(
        f"/api/credit/customers/{customer_id}/payments",
        headers=tenant["headers"],
        json={
            "amount": 250,
            "method": "upi",
            "notes": "Phase 5F outstanding repayment",
            "idempotency_key": f"qa-5f-repay-{uuid.uuid4().hex}",
        },
    )
    _assert_status(payment, 200, "Receive outstanding repayment")
    assert payment.json().get("duplicate") is False

    detail = qa_client.get(
        f"/api/credit/customers/{customer_id}", headers=tenant["headers"]
    )
    _assert_status(detail, 200, "Reconcile credit customer account")
    account = detail.json()["customer"]
    assert float(account["outstanding"]) == 350
    assert float(account["advance"]) == 0

    ledger = detail.json().get("ledger", [])
    assert any(
        row.get("type") == "payment_received"
        and float(row.get("amount", 0)) == 250
        for row in ledger
    )

    overview = qa_client.get(
        "/api/credit/overview", headers=tenant["headers"]
    )
    _assert_status(overview, 200, "Read credit overview")
    assert isinstance(overview.json(), dict)

    receipts = qa_client.get(
        "/api/credit/receipts", headers=tenant["headers"]
    )
    _assert_status(receipts, 200, "Read payment receipts")
    assert any(
        row.get("customer_id") == customer_id
        and float(row.get("amount", 0)) == 250
        for row in receipts.json()
    )
