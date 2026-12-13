from __future__ import annotations

import uuid
from datetime import date, timedelta


def _h(tenant):
    return tenant["headers"]


def _today_range():
    today = date.today().isoformat()
    return {"start": today, "end": today}


def _create_snack(client, tenant, *, price=37.50, stock=20):
    suffix = uuid.uuid4().hex[:10]
    response = client.post(
        "/api/snacks",
        headers=_h(tenant),
        json={
            "name": f"QA Report Snack {suffix}",
            "category": "QA Report Testing",
            "price": price,
            "stock_quantity": stock,
            "image_url": "",
        },
    )
    assert response.status_code in (200, 201), (
        f"Snack creation failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _create_completed_food_order(client, tenant, *, quantity=2, price=37.50):
    snack = _create_snack(client, tenant, price=price)
    response = client.post(
        "/api/food-orders",
        headers=_h(tenant),
        json={
            "customer_name": f"QA Report Customer {uuid.uuid4().hex[:8]}",
            "items": [{"snack_id": snack["id"], "quantity": quantity}],
            "discount": 0,
            "payment_method": "upi",
            "status": "completed",
        },
    )
    assert response.status_code == 200, (
        f"Food sale creation failed: {response.status_code} {response.text[:1200]}"
    )
    order = response.json()
    assert order["status"] == "completed"
    return snack, order


def _create_expense(client, tenant, *, amount=125.75, category=None,
                    vendor_name=None, payment_method="cash", day=None):
    suffix = uuid.uuid4().hex[:8]
    payload = {
        "date": day or date.today().isoformat(),
        "category": category or f"QA Report Expense {suffix}",
        "subcategory": "QA",
        "amount": amount,
        "payment_method": payment_method,
        "vendor_name": vendor_name or f"QA Vendor {suffix}",
        "notes": "Created by Phase 5D report QA",
        "bill_url": "",
        "recurring": False,
    }
    response = client.post(
        "/api/expenses", headers=_h(tenant), json=payload
    )
    assert response.status_code == 200, (
        f"Expense creation failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _report(client, tenant, path, *, params=None):
    response = client.get(path, headers=_h(tenant), params=params or _today_range())
    assert response.status_code == 200, (
        f"{path} failed: {response.status_code} {response.text[:1500]}"
    )
    return response.json()


# REVENUE REPORTS


def test_revenue_report_reconciles_completed_food_only_sale(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    quantity, price = 3, 37.50
    _, order = _create_completed_food_order(
        qa_client, tenant, quantity=quantity, price=price
    )
    expected = round(quantity * price, 2)

    report = _report(qa_client, tenant, "/api/reports")
    assert float(report["food_only_revenue"]) >= expected
    assert report["food_only_orders"] >= 1
    assert float(report["total_revenue"]) >= expected

    matching_details = [
        row for row in report.get("snack_details", [])
        if row.get("source") == "food_only"
        and row.get("customer_name") == order["customer_name"]
    ]
    assert len(matching_details) == 1
    assert matching_details[0]["total_qty"] == quantity
    assert float(matching_details[0]["revenue"]) == expected

    matching_sessions = [
        row for row in report.get("sessions", [])
        if row.get("id") == order.get("session_id")
    ]
    assert not matching_sessions, (
        "A food-only order must not be reported as a completed table session."
    )


def test_revenue_report_excludes_pending_and_cancelled_food_orders(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    snack = _create_snack(qa_client, tenant, price=40, stock=20)

    pending = qa_client.post(
        "/api/food-orders",
        headers=_h(tenant),
        json={
            "customer_name": "QA Pending Report Order",
            "items": [{"snack_id": snack["id"], "quantity": 2}],
            "discount": 0,
            "payment_method": "cash",
            "status": "pending",
        },
    )
    assert pending.status_code == 200, pending.text[:1000]
    pending_id = pending.json()["id"]

    cancelled = qa_client.delete(
        f"/api/food-orders/{pending_id}", headers=_h(tenant)
    )
    assert cancelled.status_code == 200, cancelled.text[:1000]

    report = _report(qa_client, tenant, "/api/reports")
    assert not any(
        row.get("customer_name") == "QA Pending Report Order"
        for row in report.get("snack_details", [])
    )


def test_payment_report_includes_food_only_sale_and_payment_method_total(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    quantity, price = 2, 64.25
    _, order = _create_completed_food_order(
        qa_client, tenant, quantity=quantity, price=price
    )
    expected = round(quantity * price, 2)

    report = _report(qa_client, tenant, "/api/reports/payments")
    matching = [
        row for row in report.get("payments", [])
        if row.get("food_order_id") == order["id"]
    ]
    assert len(matching) == 1
    assert float(matching[0]["amount"]) == expected
    assert matching[0]["method"] == "upi"
    assert matching[0]["table_number"] == "Food Only"
    assert float(report["total"]) >= expected
    assert float(report["by_method"]["upi"]) >= expected


# EXPENSE REPORTS AND P&L


def test_expense_report_reconciles_total_category_and_vendor_spend(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    category = f"QA Category {uuid.uuid4().hex[:8]}"
    vendor = f"QA Vendor {uuid.uuid4().hex[:8]}"
    first = _create_expense(
        qa_client, tenant, amount=125.75, category=category,
        vendor_name=vendor, payment_method="cash"
    )
    second = _create_expense(
        qa_client, tenant, amount=74.25, category=category,
        vendor_name=vendor, payment_method="upi"
    )
    expected = 200.00

    report = _report(qa_client, tenant, "/api/reports/expenses")
    assert float(report["total"]) >= expected
    assert report["count"] >= 2

    category_row = next(
        row for row in report["by_category"]
        if row["category"] == category
    )
    vendor_row = next(
        row for row in report["vendor_spending"]
        if row["vendor"] == vendor
    )
    assert float(category_row["amount"]) == expected
    assert float(vendor_row["amount"]) == expected

    ids = {row["id"] for row in report["expenses"]}
    assert first["id"] in ids and second["id"] in ids


def test_pnl_reconciles_food_revenue_expenses_and_net_profit(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    quantity, price = 2, 90.00
    _, order = _create_completed_food_order(
        qa_client, tenant, quantity=quantity, price=price
    )
    expense_amount = 55.50
    expense = _create_expense(
        qa_client, tenant, amount=expense_amount,
        category=f"QA PNL {uuid.uuid4().hex[:8]}"
    )

    pnl = _report(qa_client, tenant, "/api/reports/pnl")
    expected_food = quantity * price
    assert float(pnl["food_only_revenue"]) >= expected_food
    assert float(pnl["total_expenses"]) >= expense_amount
    assert round(
        float(pnl["gross_revenue"]) - float(pnl["total_expenses"]), 2
    ) == round(float(pnl["net_profit"]), 2)
    expected_margin = (
        round(float(pnl["net_profit"]) / float(pnl["gross_revenue"]) * 100, 2)
        if float(pnl["gross_revenue"]) > 0 else 0.0
    )
    assert round(float(pnl["margin_percent"]), 2) == expected_margin

    # The generated food order and expense must be represented in the report's
    # totals, not just in a detail-only list.
    assert order["id"]
    assert expense["id"]


def test_expense_report_custom_date_range_excludes_previous_day(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    today = date.today()
    yesterday = today - timedelta(days=1)
    category = f"QA Date Boundary {uuid.uuid4().hex[:8]}"

    current = _create_expense(
        qa_client, tenant, amount=81.25, category=category,
        day=today.isoformat()
    )
    previous = _create_expense(
        qa_client, tenant, amount=19.75, category=category,
        day=yesterday.isoformat()
    )

    report = _report(
        qa_client, tenant, "/api/reports/expenses",
        params={"start": today.isoformat(), "end": today.isoformat()}
    )
    report_ids = {row["id"] for row in report["expenses"]}
    assert current["id"] in report_ids
    assert previous["id"] not in report_ids


def test_reports_reject_invalid_or_reversed_custom_date_range(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    today = date.today()
    yesterday = today - timedelta(days=1)

    reversed_range = qa_client.get(
        "/api/reports",
        headers=_h(tenant),
        params={"start": today.isoformat(), "end": yesterday.isoformat()},
    )
    assert reversed_range.status_code == 400, reversed_range.text[:1000]

    malformed = qa_client.get(
        "/api/reports/pnl",
        headers=_h(tenant),
        params={"start": "not-a-date", "end": today.isoformat()},
    )
    assert malformed.status_code in (400, 422), (
        "Malformed dates must be rejected cleanly, not cause a server error: "
        f"{malformed.status_code} {malformed.text[:1000]}"
    )


# TENANT ISOLATION AND PERMISSION BOUNDARIES


def test_financial_reports_do_not_include_another_tenants_food_or_expenses(
    qa_client, two_qa_tenants
):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    unique_customer = f"QA Private Report Customer {uuid.uuid4().hex[:10]}"
    snack = _create_snack(qa_client, tenant_a, price=88, stock=5)

    food = qa_client.post(
        "/api/food-orders",
        headers=_h(tenant_a),
        json={
            "customer_name": unique_customer,
            "items": [{"snack_id": snack["id"], "quantity": 1}],
            "discount": 0,
            "payment_method": "cash",
            "status": "completed",
        },
    )
    assert food.status_code == 200, food.text[:1000]

    private_category = f"QA Private Expense {uuid.uuid4().hex[:10]}"
    private_vendor = f"QA Private Vendor {uuid.uuid4().hex[:10]}"
    expense = _create_expense(
        qa_client, tenant_a, amount=987.65,
        category=private_category, vendor_name=private_vendor
    )

    for path in (
        "/api/reports",
        "/api/reports/pnl",
        "/api/reports/expenses",
        "/api/reports/payments",
    ):
        response = qa_client.get(
            path, headers=_h(tenant_b), params=_today_range()
        )
        assert response.status_code == 200, response.text[:1000]
        assert unique_customer not in response.text
        assert private_category not in response.text
        assert private_vendor not in response.text
        assert food.json()["id"] not in response.text
        assert expense["id"] not in response.text


def test_reports_require_their_configured_permissions(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    email = f"qa-phase5d-reports-{suffix}@example.com"
    password = f"QA!Phase5D{suffix}9"

    created = qa_client.post(
        "/api/users",
        headers=_h(tenant),
        json={
            "name": "QA Reports Restricted",
            "email": email,
            "password": password,
            "role": "staff",
            "permissions": {
                "view_reports": False,
                "view_profit": False,
                "view_expenses": False,
                "view_revenue": False,
            },
        },
    )
    assert created.status_code == 200, created.text[:1000]

    login = qa_client.post(
        "/api/auth/club-login",
        json={
            "email": email,
            "password": password,
            "club_code": tenant["club"]["club_code"],
            "device_name": "CueOps Phase 5D report permission QA",
        },
    )
    assert login.status_code == 200, login.text[:1000]
    staff_headers = {
        "Authorization": f"Bearer {login.json()['access_token']}"
    }

    cases = (
        ("/api/reports", "view_reports"),
        ("/api/reports/pnl", "view_profit"),
        ("/api/reports/expenses", "view_expenses"),
        ("/api/reports/payments", "view_revenue"),
    )
    for path, permission in cases:
        response = qa_client.get(
            path, headers=staff_headers, params=_today_range()
        )
        assert response.status_code == 403, (
            f"{path} should require {permission}: "
            f"{response.status_code} {response.text[:1000]}"
        )
