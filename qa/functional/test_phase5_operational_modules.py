from __future__ import annotations

import uuid
from datetime import date

import pytest


def _h(tenant):
    return tenant["headers"]


def _snack(qa_client, tenant, *, stock=10, price=25):
    suffix = uuid.uuid4().hex[:8]
    response = qa_client.post(
        "/api/snacks",
        headers=_h(tenant),
        json={
            "name": f"QA Snack {suffix}",
            "category": "QA Phase 5",
            "price": price,
            "stock_quantity": stock,
            "image_url": "",
        },
    )
    assert response.status_code in (200, 201), (
        f"Snack create failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _stock(qa_client, tenant, snack_id):
    response = qa_client.get("/api/snacks", headers=_h(tenant))
    assert response.status_code == 200, response.text[:1000]
    item = next((x for x in response.json() if x.get("id") == snack_id), None)
    assert item is not None, f"Snack {snack_id} not found in menu"
    return item


def _food_order(qa_client, tenant, snack_id, *, quantity=1, status="pending"):
    return qa_client.post(
        "/api/food-orders",
        headers=_h(tenant),
        json={
            "customer_name": "QA Phase 5 Food Customer",
            "items": [{"snack_id": snack_id, "quantity": quantity}],
            "discount": 0,
            "payment_method": "cash",
            "status": status,
        },
    )


def test_pending_food_order_deducts_stock_and_cancel_restores_it(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    snack = _snack(qa_client, tenant, stock=8, price=30)

    created = _food_order(qa_client, tenant, snack["id"], quantity=3)
    assert created.status_code == 200, (
        f"Food order create failed: {created.status_code} {created.text[:1200]}"
    )
    order = created.json()
    assert order["status"] == "pending"
    assert round(float(order["total"]), 2) == 90
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 5

    pending = qa_client.get("/api/food-orders/pending", headers=_h(tenant))
    assert pending.status_code == 200, pending.text[:1000]
    assert any(x.get("id") == order["id"] for x in pending.json())

    cancelled = qa_client.delete(
        f"/api/food-orders/{order['id']}", headers=_h(tenant)
    )
    assert cancelled.status_code == 200, (
        f"Cancel failed: {cancelled.status_code} {cancelled.text[:1000]}"
    )
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 8

    duplicate_cancel = qa_client.delete(
        f"/api/food-orders/{order['id']}", headers=_h(tenant)
    )
    assert duplicate_cancel.status_code in (400, 409), (
        "A cancelled food order must not be processed/restocked twice: "
        f"{duplicate_cancel.status_code} {duplicate_cancel.text[:800]}"
    )
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 8


def test_food_only_completed_sale_creates_invoice_and_deducts_stock(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    snack = _snack(qa_client, tenant, stock=7, price=42.50)

    created = _food_order(
        qa_client, tenant, snack["id"], quantity=2, status="completed"
    )
    assert created.status_code == 200, (
        f"Food-only checkout failed: {created.status_code} {created.text[:1200]}"
    )
    order = created.json()
    assert order["status"] == "completed"
    assert round(float(order["total"]), 2) == 85
    assert order.get("invoice_no"), f"Completed food sale missing invoice: {order}"
    assert order.get("paid_at"), f"Completed food sale missing paid_at: {order}"
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 5

    detail = qa_client.get(
        f"/api/food-orders/{order['id']}", headers=_h(tenant)
    )
    assert detail.status_code == 200, detail.text[:1000]
    assert detail.json()["status"] == "completed"

    repeat = qa_client.post(
        f"/api/food-orders/{order['id']}/complete",
        headers=_h(tenant),
        json={"payment_method": "cash"},
    )
    assert repeat.status_code in (400, 409), (
        "Completed order must not be completed twice: "
        f"{repeat.status_code} {repeat.text[:800]}"
    )
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 5


@pytest.mark.parametrize("quantity", [0, -1])
def test_food_order_rejects_nonpositive_quantity_without_stock_change(
    qa_client, two_qa_tenants, quantity
):
    tenant = two_qa_tenants["a"]
    snack = _snack(qa_client, tenant, stock=4)
    response = _food_order(qa_client, tenant, snack["id"], quantity=quantity)
    assert response.status_code in (400, 422), (
        f"Invalid quantity should fail: {response.status_code} {response.text[:800]}"
    )
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 4


def test_food_order_rejects_oversell_without_negative_stock(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    snack = _snack(qa_client, tenant, stock=2)
    response = _food_order(qa_client, tenant, snack["id"], quantity=3)
    assert response.status_code in (400, 409), (
        f"Oversell should fail: {response.status_code} {response.text[:800]}"
    )
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 2


def test_duplicate_snack_lines_are_aggregated_for_stock_deduction(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    snack = _snack(qa_client, tenant, stock=6, price=10)
    response = qa_client.post(
        "/api/food-orders",
        headers=_h(tenant),
        json={
            "customer_name": "QA Duplicate Lines",
            "items": [
                {"snack_id": snack["id"], "quantity": 2},
                {"snack_id": snack["id"], "quantity": 3},
            ],
            "payment_method": "cash",
        },
    )
    assert response.status_code == 200, (
        f"Duplicate snack lines failed: {response.status_code} {response.text[:1000]}"
    )
    order = response.json()
    assert round(float(order["total"]), 2) == 50
    assert _stock(qa_client, tenant, snack["id"])["stock_quantity"] == 1


def test_menu_category_rename_updates_assigned_snacks_and_delete_is_guarded(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    old_name = f"QA Category {suffix}"
    new_name = f"QA Renamed Category {suffix}"

    created = qa_client.post(
        "/api/categories", headers=_h(tenant), json={"name": old_name}
    )
    assert created.status_code == 200, (
        f"Category create failed: {created.status_code} {created.text[:800]}"
    )
    category = created.json()

    snack = _snack(qa_client, tenant, stock=5)
    updated_snack = qa_client.put(
        f"/api/snacks/{snack['id']}",
        headers=_h(tenant),
        json={"category": old_name},
    )
    assert updated_snack.status_code == 200, updated_snack.text[:800]

    renamed = qa_client.put(
        f"/api/categories/{category['id']}",
        headers=_h(tenant),
        json={"name": new_name},
    )
    assert renamed.status_code == 200, renamed.text[:800]
    assert _stock(qa_client, tenant, snack["id"])["category"] == new_name

    blocked = qa_client.delete(
        f"/api/categories/{category['id']}", headers=_h(tenant)
    )
    assert blocked.status_code == 400, (
        "Category assigned to a menu item must not be deleted: "
        f"{blocked.status_code} {blocked.text[:800]}"
    )

    deleted_snack = qa_client.delete(
        f"/api/snacks/{snack['id']}", headers=_h(tenant)
    )
    assert deleted_snack.status_code == 200, deleted_snack.text[:800]
    deleted_category = qa_client.delete(
        f"/api/categories/{category['id']}", headers=_h(tenant)
    )
    assert deleted_category.status_code == 200, deleted_category.text[:800]


def test_snack_update_and_delete_are_persisted(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    snack = _snack(qa_client, tenant, stock=9, price=15)

    updated = qa_client.put(
        f"/api/snacks/{snack['id']}",
        headers=_h(tenant),
        json={"name": f"{snack['name']} Updated", "price": 22, "stock_quantity": 11},
    )
    assert updated.status_code == 200, updated.text[:800]
    saved = _stock(qa_client, tenant, snack["id"])
    assert saved["name"].endswith("Updated")
    assert float(saved["price"]) == 22
    assert saved["stock_quantity"] == 11

    deleted = qa_client.delete(
        f"/api/snacks/{snack['id']}", headers=_h(tenant)
    )
    assert deleted.status_code == 200, deleted.text[:800]
    missing = qa_client.put(
        f"/api/snacks/{snack['id']}",
        headers=_h(tenant),
        json={"price": 30},
    )
    assert missing.status_code == 404


def test_expense_category_and_expense_crud_round_trip(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    suffix = uuid.uuid4().hex[:8]
    category_name = f"QA Expense {suffix}"

    category_response = qa_client.post(
        "/api/expenses/categories",
        headers=_h(tenant),
        json={"name": category_name},
    )
    assert category_response.status_code in (200, 201), (
        f"Expense category create failed: {category_response.status_code} "
        f"{category_response.text[:1000]}"
    )
    category = category_response.json()
    category_id = category.get("id")
    assert category_id, f"Expense category missing ID: {category}"

    expense_response = qa_client.post(
        "/api/expenses",
        headers=_h(tenant),
        json={
            "date": date.today().isoformat(),
            "category": category_name,
            "subcategory": "",
            "amount": 275.50,
            "payment_method": "upi",
            "vendor_name": "QA Vendor",
            "notes": "Phase 5 expense CRUD",
            "bill_url": "",
            "recurring": False,
        },
    )
    assert expense_response.status_code == 200, (
        f"Expense create failed: {expense_response.status_code} "
        f"{expense_response.text[:1000]}"
    )
    expense = expense_response.json()

    listing = qa_client.get(
        "/api/expenses",
        headers=_h(tenant),
        params={"category": category_name, "payment_method": "upi"},
    )
    assert listing.status_code == 200, listing.text[:1000]
    assert any(x.get("id") == expense["id"] for x in listing.json())

    updated = qa_client.put(
        f"/api/expenses/{expense['id']}",
        headers=_h(tenant),
        json={"amount": 300, "notes": "Updated by QA"},
    )
    assert updated.status_code == 200, updated.text[:1000]
    assert float(updated.json()["amount"]) == 300
    assert updated.json()["notes"] == "Updated by QA"

    deleted = qa_client.delete(
        f"/api/expenses/{expense['id']}", headers=_h(tenant)
    )
    assert deleted.status_code == 200, deleted.text[:1000]
    assert deleted.json().get("deleted") == 1

    category_deleted = qa_client.delete(
        f"/api/expenses/categories/{category_id}", headers=_h(tenant)
    )
    assert category_deleted.status_code in (200, 204), category_deleted.text[:1000]


def test_food_orders_and_menu_are_isolated_between_tenants(
    qa_client, two_qa_tenants
):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    snack = _snack(qa_client, tenant_a, stock=5)
    order_response = _food_order(qa_client, tenant_a, snack["id"], quantity=1)
    assert order_response.status_code == 200, order_response.text[:1000]
    order_id = order_response.json()["id"]

    other_menu = qa_client.get("/api/snacks", headers=_h(tenant_b))
    assert other_menu.status_code == 200, other_menu.text[:800]
    assert not any(x.get("id") == snack["id"] for x in other_menu.json())

    other_order = qa_client.get(
        f"/api/food-orders/{order_id}", headers=_h(tenant_b)
    )
    assert other_order.status_code == 404, (
        "Food order must not be visible across tenants: "
        f"{other_order.status_code} {other_order.text[:800]}"
    )
