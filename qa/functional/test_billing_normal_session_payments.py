from __future__ import annotations

import re
import uuid


def _headers(tenant):
    return tenant["headers"]


def _create_active_session(qa_client, tenant):
    suffix = uuid.uuid4().hex[:8]
    table_response = qa_client.post(
        "/api/tables",
        headers=_headers(tenant),
        json={
            "table_number": f"QA-PAY-{suffix}",
            "table_name": f"QA Payment Table {suffix}",
            "table_size": "large",
            "table_type_name": "QA Large",
            "supported_games": ["snooker"],
            "hourly_rate": 6000,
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
            "customer_name": f"QA Payment {suffix}",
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


def _get_preview(qa_client, tenant, session_id):
    response = qa_client.post(
        f"/api/sessions/{session_id}/finalize-preview",
        headers=_headers(tenant),
    )
    assert response.status_code == 200, (
        f"Finalize preview failed: {response.status_code} {response.text[:1000]}"
    )
    snapshot = response.json().get("freeze_snapshot")
    assert snapshot, f"Preview did not return freeze_snapshot: {response.json()}"
    return snapshot


def test_normal_session_checkout_completes_session_and_frees_table(
    qa_client, two_qa_tenants
):
    """Normal checkout should complete the session and release its table."""
    tenant = two_qa_tenants["a"]
    session_id = _create_active_session(qa_client, tenant)

    preview = _get_preview(qa_client, tenant, session_id)
    total = int(preview.get("grand_total") or 0)
    assert total > 0, f"QA session produced no billable amount: {preview}"

    response = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_headers(tenant),
        json={
            "payment_method": "cash",
            "payments": [{"method": "cash", "amount": total}],
            "freeze_snapshot": preview,
        },
    )
    assert response.status_code == 200, (
        f"Session checkout failed: {response.status_code} {response.text[:1200]}"
    )
    ended = response.json()
    assert ended.get("status") == "completed"
    assert ended.get("invoice_no")
    assert ended.get("payment_method") == "cash"

    tables = qa_client.get("/api/tables", headers=_headers(tenant))
    assert tables.status_code == 200, tables.text[:1000]
    table = next(
        (row for row in tables.json()
         if row.get("id") == ended.get("table_id")),
        None,
    )
    assert table is not None, "Session table disappeared after checkout"
    assert table.get("status") == "available"


def test_normal_session_split_payment_amount_must_match_bill(
    qa_client, two_qa_tenants
):
    """Split payments that do not add up to the invoice total must be rejected."""
    tenant = two_qa_tenants["a"]
    session_id = _create_active_session(qa_client, tenant)
    preview = _get_preview(qa_client, tenant, session_id)
    total = int(preview.get("grand_total") or 0)
    assert total > 1, f"QA session produced insufficient bill total: {preview}"

    response = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_headers(tenant),
        json={
            "payment_method": "split",
            "payments": [{"method": "cash", "amount": total - 1}],
            "freeze_snapshot": preview,
        },
    )
    assert response.status_code == 400, (
        f"Underpaid split checkout should return HTTP 400; got "
        f"{response.status_code}: {response.text[:1000]}"
    )

    # Failed validation must not close the session.
    sessions = qa_client.get("/api/sessions", headers=_headers(tenant))
    assert sessions.status_code == 200, sessions.text[:1000]
    active = next(
        (row for row in sessions.json()
         if (row.get("id") or row.get("session_id")) == session_id),
        None,
    )
    assert active is not None and active.get("status") == "active"


def test_normal_session_checkout_rejects_invalid_payment_method(
    qa_client, two_qa_tenants
):
    """Unsupported payment methods must not finalize a session."""
    tenant = two_qa_tenants["a"]
    session_id = _create_active_session(qa_client, tenant)
    preview = _get_preview(qa_client, tenant, session_id)

    response = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_headers(tenant),
        json={
            "payment_method": "crypto",
            "payments": [{"method": "crypto", "amount": 1}],
            "freeze_snapshot": preview,
        },
    )
    assert response.status_code == 400, (
        f"Invalid payment method should return HTTP 400; got "
        f"{response.status_code}: {response.text[:1000]}"
    )


def test_completed_session_invoice_appears_in_payment_report(
    qa_client, two_qa_tenants
):
    """Collected session payments should be represented in the payment report."""
    tenant = two_qa_tenants["a"]
    session_id = _create_active_session(qa_client, tenant)
    preview = _get_preview(qa_client, tenant, session_id)
    total = int(preview.get("grand_total") or 0)
    assert total > 0, f"QA session produced no billable amount: {preview}"

    ended_response = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_headers(tenant),
        json={
            "payment_method": "upi",
            "payments": [{"method": "upi", "amount": total}],
            "freeze_snapshot": preview,
        },
    )
    assert ended_response.status_code == 200, (
        f"Session checkout failed: {ended_response.status_code} "
        f"{ended_response.text[:1000]}"
    )
    ended = ended_response.json()
    invoice_no = ended.get("invoice_no")
    assert invoice_no, f"Completed session has no invoice number: {ended}"

    report = qa_client.get("/api/reports/payments", headers=_headers(tenant))
    assert report.status_code == 200, (
        f"Payment report failed: {report.status_code} {report.text[:1000]}"
    )
    report_data = report.json()
    matching = [
        row for row in report_data.get("payments", [])
        if row.get("invoice_no") == invoice_no
    ]
    assert matching, f"Invoice {invoice_no} missing from payment report"
    assert round(sum(float(row.get("amount", 0)) for row in matching), 2) == float(total)
    assert all(row.get("method") == "upi" for row in matching)


def test_session_end_cannot_be_repeated_after_completion(qa_client, two_qa_tenants):
    """A completed session must not create a second invoice on a repeated end call."""
    tenant = two_qa_tenants["a"]
    session_id = _create_active_session(qa_client, tenant)
    preview = _get_preview(qa_client, tenant, session_id)
    total = int(preview.get("grand_total") or 0)
    assert total > 0, f"QA session produced no billable amount: {preview}"

    payload = {
        "payment_method": "cash",
        "payments": [{"method": "cash", "amount": total}],
        "freeze_snapshot": preview,
    }
    first = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_headers(tenant),
        json=payload,
    )
    assert first.status_code == 200, (
        f"Initial checkout failed: {first.status_code} {first.text[:1000]}"
    )
    invoice_no = first.json().get("invoice_no")
    assert invoice_no

    retry = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=_headers(tenant),
        json=payload,
    )
    assert retry.status_code == 400, (
        f"Repeated checkout should reject a completed session; got "
        f"{retry.status_code}: {retry.text[:1000]}"
    )
