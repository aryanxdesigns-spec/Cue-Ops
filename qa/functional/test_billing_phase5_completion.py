from __future__ import annotations

import uuid
import time

import pytest


def _headers(tenant):
    return tenant["headers"]


def _create_active_session(qa_client, tenant, *, hourly_rate=3600):
    suffix = uuid.uuid4().hex[:8]
    table = qa_client.post(
        "/api/tables",
        headers=_headers(tenant),
        json={
            "table_number": f"QA-BILL-{suffix}",
            "table_name": f"QA Billing Table {suffix}",
            "table_size": "large",
            "table_type_name": "QA Large",
            "supported_games": ["snooker"],
            "hourly_rate": hourly_rate,
            "status": "available",
        },
    )
    assert table.status_code in (200, 201), (
        f"Table creation failed: {table.status_code} {table.text[:1000]}"
    )
    started = qa_client.post(
        "/api/sessions/start",
        headers=_headers(tenant),
        json={
            "table_id": table.json()["id"],
            "customer_name": f"QA Billing {suffix}",
            "player_count": 2,
            "duration_minutes": 60,
            "billing_type": "normal",
            "game_type": "snooker",
        },
    )
    assert started.status_code in (200, 201), (
        f"Session start failed: {started.status_code} {started.text[:1000]}"
    )
    session = started.json()
    session_id = session.get("id") or session.get("session_id")
    assert session_id, f"Session response missing ID: {session}"
    return session_id, table.json()["id"]


def _preview(qa_client, tenant, session_id):
    response = qa_client.post(
        f"/api/sessions/{session_id}/finalize-preview",
        headers=_headers(tenant),
    )
    assert response.status_code == 200, (
        f"Finalize preview failed: {response.status_code} {response.text[:1000]}"
    )
    return response.json()


def _end(qa_client, tenant, session_id, **payload):
    body = {
        "payment_method": "cash",
        "discount": 0,
        "tax_percent": 0,
        "payment_notes": "QA Phase 5 billing completion",
    }
    body.update(payload)
    return qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_headers(tenant),
        json=body,
    )


def _sessions(qa_client, tenant):
    response = qa_client.get("/api/sessions", headers=_headers(tenant))
    assert response.status_code == 200, response.text[:1000]
    data = response.json()
    return data if isinstance(data, list) else data.get("sessions", [])


def _report(qa_client, tenant):
    response = qa_client.get(
        "/api/reports/payments?period=monthly", headers=_headers(tenant)
    )
    assert response.status_code == 200, response.text[:1000]
    return response.json()


def test_split_cash_and_upi_payments_are_saved_as_separate_payment_rows(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    preview = _preview(qa_client, tenant, session_id)
    snapshot = preview.get("freeze_snapshot", {})
    total = int(snapshot.get("grand_total", preview.get("grand_total", 0)) or 0)
    assert total > 0, f"Preview produced no bill total: {preview}"
    cash = round(total / 2, 2)
    upi = round(total - cash, 2)

    ended = _end(
        qa_client, tenant, session_id,
        payments=[{"method": "cash", "amount": cash}, {"method": "upi", "amount": upi}],
    )
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1200]}"
    result = ended.json()
    assert result.get("payment_method") == "split"
    saved = result.get("payments", [])
    assert len(saved) == 2
    assert {row.get("method") for row in saved} == {"cash", "upi"}
    assert round(sum(float(row.get("amount", 0)) for row in saved), 2) == total


def test_split_payment_methods_and_amounts_reconcile_in_payment_report(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    preview = _preview(qa_client, tenant, session_id)
    snap = preview.get("freeze_snapshot", {})
    total = int(snap.get("grand_total", preview.get("grand_total", 0)) or 0)
    assert total > 0, f"Preview produced no bill total: {preview}"
    cash = round(total / 2, 2)
    upi = round(total - cash, 2)
    ended = _end(qa_client, tenant, session_id, payments=[
        {"method": "cash", "amount": cash}, {"method": "upi", "amount": upi}
    ])
    assert ended.status_code == 200, ended.text[:1200]
    invoice_no = ended.json().get("invoice_no")

    report = _report(qa_client, tenant)
    rows = [row for row in report.get("payments", []) if row.get("invoice_no") == invoice_no]
    assert len(rows) == 2, f"Expected two report entries for split payment, got {rows}"
    assert round(sum(float(row.get("amount", 0)) for row in rows), 2) == total
    assert {row.get("method") for row in rows} == {"cash", "upi"}


def test_discount_reduces_session_invoice_total(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    preview = _preview(qa_client, tenant, session_id)
    snap = preview.get("freeze_snapshot", {})
    gross = float(snap.get("grand_total_exact", snap.get("grand_total", preview.get("grand_total", 0))) or 0)
    assert gross > 1, f"Preview produced insufficient bill total: {preview}"
    discount = 1.0
    expected = int(round(gross - discount))
    ended = _end(qa_client, tenant, session_id, discount=discount)
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1000]}"
    assert float(ended.json().get("discount", 0)) == discount
    assert int(ended.json().get("grand_total", -1)) == expected


def test_tax_is_applied_after_discount(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    preview = _preview(qa_client, tenant, session_id)
    snap = preview.get("freeze_snapshot", {})
    gross = float(snap.get("grand_total_exact", snap.get("grand_total", preview.get("grand_total", 0))) or 0)
    assert gross > 2, f"Preview produced insufficient bill total: {preview}"
    discount, tax_percent = 1.0, 10.0
    expected_tax = round((gross - discount) * tax_percent / 100, 2)
    expected_total = int(round(gross - discount + expected_tax))
    ended = _end(qa_client, tenant, session_id, discount=discount, tax_percent=tax_percent)
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1000]}"
    bill = ended.json()
    assert round(float(bill.get("tax_amount", 0)), 2) == expected_tax
    assert int(bill.get("grand_total", -1)) == expected_total


@pytest.mark.parametrize("discount", [-1, 1_000_000])
def test_invalid_discount_is_rejected_without_completing_session(qa_client, two_qa_tenants, discount):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    response = _end(qa_client, tenant, session_id, discount=discount)
    assert response.status_code == 400, f"Expected 400, got {response.status_code}: {response.text[:1000]}"
    assert any(row.get("id") == session_id and row.get("status") == "active" for row in _sessions(qa_client, tenant))


@pytest.mark.parametrize("tax_percent", [-0.01, 100.01])
def test_tax_outside_zero_to_hundred_percent_is_rejected(qa_client, two_qa_tenants, tax_percent):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    response = _end(qa_client, tenant, session_id, tax_percent=tax_percent)
    assert response.status_code == 400, f"Expected 400, got {response.status_code}: {response.text[:1000]}"
    assert any(row.get("id") == session_id and row.get("status") == "active" for row in _sessions(qa_client, tenant))


def test_zero_value_split_payment_rows_are_ignored_but_valid_total_is_accepted(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    preview = _preview(qa_client, tenant, session_id)
    snap = preview.get("freeze_snapshot", {})
    total = int(snap.get("grand_total", preview.get("grand_total", 0)) or 0)
    assert total > 0, f"Preview produced no bill total: {preview}"
    ended = _end(qa_client, tenant, session_id, payments=[
        {"method": "cash", "amount": total}, {"method": "upi", "amount": 0}
    ])
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1000]}"
    assert len(ended.json().get("payments", [])) == 1


def test_credit_method_on_normal_checkout_is_reported_as_credit_not_cash(qa_client, two_qa_tenants):
    """The payments endpoint accepts 'credit'; report totals must preserve its method classification."""
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    preview = _preview(qa_client, tenant, session_id)
    snap = preview.get("freeze_snapshot", {})
    total = int(snap.get("grand_total", preview.get("grand_total", 0)) or 0)
    assert total > 0, f"Preview produced no bill total: {preview}"
    ended = _end(qa_client, tenant, session_id, payment_method="credit")
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1000]}"
    invoice_no = ended.json().get("invoice_no")
    rows = [row for row in _report(qa_client, tenant).get("payments", []) if row.get("invoice_no") == invoice_no]
    assert len(rows) == 1
    assert rows[0].get("method") == "credit"
    assert round(float(rows[0].get("amount", 0)), 2) == total


def test_session_billing_and_payment_report_are_tenant_isolated(qa_client, two_qa_tenants):
    tenant_a, tenant_b = two_qa_tenants["a"], two_qa_tenants["b"]
    session_id, _ = _create_active_session(qa_client, tenant_a)
    time.sleep(1.05)
    preview = _preview(qa_client, tenant_a, session_id)
    snap = preview.get("freeze_snapshot", {})
    total = int(snap.get("grand_total", preview.get("grand_total", 0)) or 0)
    assert total > 0, f"Preview produced no bill total: {preview}"
    ended = _end(qa_client, tenant_a, session_id)
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1000]}"
    invoice_no = ended.json().get("invoice_no")
    report_a, report_b = _report(qa_client, tenant_a), _report(qa_client, tenant_b)
    assert any(row.get("invoice_no") == invoice_no for row in report_a.get("payments", []))
    assert not any(row.get("invoice_no") == invoice_no for row in report_b.get("payments", []))


def test_invoice_number_is_present_and_stable_after_session_completion(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    ended = _end(qa_client, tenant, session_id)
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1000]}"
    invoice_no = ended.json().get("invoice_no")
    assert isinstance(invoice_no, str) and invoice_no.strip(), f"Missing invoice number: {ended.json()}"
    rows = [row for row in _sessions(qa_client, tenant) if row.get("id") == session_id]
    assert len(rows) == 1
    assert rows[0].get("invoice_no") == invoice_no


def test_payment_report_method_totals_equal_sum_of_report_rows(qa_client, two_qa_tenants):
    tenant = two_qa_tenants["a"]
    session_id, _ = _create_active_session(qa_client, tenant)
    time.sleep(1.05)
    ended = _end(qa_client, tenant, session_id)
    assert ended.status_code == 200, f"Checkout failed: {ended.status_code} {ended.text[:1000]}"
    report = _report(qa_client, tenant)
    rows = report.get("payments", [])
    computed_total = round(sum(float(row.get("amount", 0) or 0) for row in rows), 2)
    assert round(float(report.get("total", 0)), 2) == computed_total
    by_method = report.get("by_method", {})
    for method in {str(row.get("method") or "cash").lower() for row in rows}:
        expected = round(sum(
            float(row.get("amount", 0) or 0)
            for row in rows
            if str(row.get("method") or "cash").lower() == method
        ), 2)
        assert round(float(by_method.get(method, 0)), 2) == expected
