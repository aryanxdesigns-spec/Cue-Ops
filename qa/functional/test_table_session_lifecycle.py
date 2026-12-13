from __future__ import annotations

import uuid

import pytest


def _assert_status(response, expected: int, action: str) -> None:
    assert response.status_code == expected, (
        f"{action} returned {response.status_code}; expected {expected}. "
        f"Response: {response.text[:1500]}"
    )


@pytest.mark.functional
def test_table_session_full_lifecycle(qa_client, two_qa_tenants):
    """
    Exercise one real table/session lifecycle in a disposable QA tenant:
    create table -> start -> pause -> resume -> end -> verify invoice/payment
    and table availability -> reject a second end request.

    Uses only the QA tenant fixture. No production database or app data is touched.
    """
    tenant = two_qa_tenants["a"]
    headers = tenant["headers"]
    suffix = uuid.uuid4().hex[:8].upper()
    table_number = f"QA-{suffix}"

    # 1. Create a physical table with Snooker as its supported game.
    create_table = qa_client.post(
        "/api/tables",
        headers=headers,
        json={
            "table_number": table_number,
            "table_name": f"QA Lifecycle Table {suffix}",
            "table_size": "large",
            "supported_games": ["snooker"],
            "hourly_rate": 0,
            "status": "available",
        },
    )
    _assert_status(create_table, 200, "Create QA table")
    table = create_table.json()
    table_id = table["id"]

    assert table["table_number"] == table_number
    assert table["status"] == "available"
    assert "snooker" in table.get("supported_games", [])

    session_id = None
    try:
        # 2. Start a standard Snooker session on the newly-created table.
        start = qa_client.post(
            "/api/sessions/start",
            headers=headers,
            json={
                "table_id": table_id,
                "customer_name": f"QA Customer {suffix}",
                "billing_type": "normal",
                "player_count": 2,
                "rd_selected": False,
                "duration_minutes": 30,
                "game_type": "snooker",
                "billing_mode": "fixed_duration",
            },
        )
        _assert_status(start, 200, "Start QA session")
        session = start.json()
        session_id = session["id"]

        assert session["status"] == "active"
        assert session["table_id"] == table_id
        assert session["game_type"] == "snooker"
        assert session["player_count"] == 2

        # 3. The table must transition to running after session creation.
        tables = qa_client.get("/api/tables", headers=headers)
        _assert_status(tables, 200, "List tables after session start")
        matching_table = next(
            (item for item in tables.json() if item.get("id") == table_id),
            None,
        )
        assert matching_table is not None, "Created table disappeared from table list"
        assert matching_table["status"] == "running"

        # 4. Pause the session and verify the paused state.
        pause = qa_client.post(
            f"/api/sessions/{session_id}/pause",
            headers=headers,
            params={"reason": "MANUAL"},
        )
        _assert_status(pause, 200, "Pause QA session")
        assert pause.json().get("is_paused") is True

        # A second pause must be rejected rather than silently changing state.
        pause_again = qa_client.post(
            f"/api/sessions/{session_id}/pause",
            headers=headers,
            params={"reason": "MANUAL"},
        )
        assert pause_again.status_code == 400, (
            "Pausing an already-paused session should return 400; "
            f"got {pause_again.status_code}: {pause_again.text[:1000]}"
        )

        # 5. Resume and verify the session is running again.
        resume = qa_client.post(
            f"/api/sessions/{session_id}/resume",
            headers=headers,
        )
        _assert_status(resume, 200, "Resume QA session")
        assert resume.json().get("is_paused") is False
        assert resume.json().get("status") == "active"

        # Resuming a session that is not paused must be rejected.
        resume_again = qa_client.post(
            f"/api/sessions/{session_id}/resume",
            headers=headers,
        )
        assert resume_again.status_code == 400, (
            "Resuming a non-paused session should return 400; "
            f"got {resume_again.status_code}: {resume_again.text[:1000]}"
        )

        # 6. End the session. The API calculates the bill and creates its invoice
        #    and payment record(s). With a zero table rate, a zero-value invoice
        #    is valid and avoids depending on club-specific pricing configuration.
        end = qa_client.post(
            f"/api/sessions/{session_id}/end",
            headers=headers,
            json={
                "discount": 0,
                "tax_percent": 0,
                "payment_method": "cash",
            },
        )
        _assert_status(end, 200, "End QA session")
        completed = end.json()

        assert completed["status"] == "completed"
        assert completed["id"] == session_id
        assert completed.get("invoice_no"), "Completed session has no invoice number"
        assert completed.get("end_time"), "Completed session has no end time"
        assert completed.get("grand_total") is not None

        # 7. The table must be available again after the session is finalized.
        tables_after_end = qa_client.get("/api/tables", headers=headers)
        _assert_status(tables_after_end, 200, "List tables after session end")
        final_table = next(
            (item for item in tables_after_end.json() if item.get("id") == table_id),
            None,
        )
        assert final_table is not None, "Table disappeared after session end"
        assert final_table["status"] == "available"

        # 8. Ending the same session twice must not create another invoice/payment.
        end_again = qa_client.post(
            f"/api/sessions/{session_id}/end",
            headers=headers,
            json={"payment_method": "cash"},
        )
        assert end_again.status_code == 400, (
            "Ending an already-completed session should return 400; "
            f"got {end_again.status_code}: {end_again.text[:1000]}"
        )

    finally:
        # If a preceding assertion fails while the session is still active,
        # attempt to close it so the disposable QA table is not left running.
        if session_id:
            qa_client.post(
                f"/api/sessions/{session_id}/end",
                headers=headers,
                json={"payment_method": "cash"},
            )

        # Delete only the uniquely named QA table created by this test.
        qa_client.delete(f"/api/tables/{table_id}", headers=headers)
