from __future__ import annotations

import time
import uuid


def test_membership_end_to_end_lifecycle(qa_client, two_qa_tenants):
    """Exercise package creation, member purchase, game-specific credit usage,
    wrong-game rejection, and member deactivation through the real API.

    The test uses only the disposable tenant created by the QA fixture. The
    fixture removes that tenant and its database after the test completes.
    """
    tenant = two_qa_tenants["a"]
    headers = tenant["headers"]
    suffix = uuid.uuid4().hex[:8]

    def assert_status(response, expected: int, action: str) -> None:
        assert response.status_code == expected, (
            f"{action} failed: expected HTTP {expected}, got "
            f"{response.status_code}: {response.text[:1200]}"
        )

    def create_membership_game(label: str) -> tuple[str, str]:
        """Create an isolated Game Management entry that supports memberships."""
        name = f"QA Membership {label} {suffix}"
        response = qa_client.post(
            "/api/games",
            headers=headers,
            json={
                "name": name,
                "description": "Temporary game created by automated membership QA",
                "player_options": [
                    {
                        "players": 2,
                        "pricing_options": [
                            {
                                "type": "time_based",
                                "minute_rate": 5,
                                "hour_rate": 250,
                                "billing_unit": "per_hour",
                            }
                        ],
                    }
                ],
                "membership_enabled": True,
                "booking_enabled": False,
                "status": "active",
            },
        )
        assert_status(response, 201, f"Create QA game {label}")
        game = response.json()
        assert game.get("id"), f"Create QA game {label} returned no ID: {game}"
        return game["id"], name.casefold()

    def create_table(label: str, game_type: str) -> str:
        response = qa_client.post(
            "/api/tables",
            headers=headers,
            json={
                "table_number": f"QA-{label}-{suffix}",
                "table_name": f"QA Membership {label} {suffix}",
                "table_size": "large",
                "supported_games": [game_type],
                "status": "available",
            },
        )
        assert_status(response, 200, f"Create QA table for {label}")
        table = response.json()
        assert table.get("id"), f"Create QA table for {label} returned no ID: {table}"
        return table["id"]

    def game_membership_state(game_id: str, member_id: str) -> dict:
        response = qa_client.get(
            "/api/memberships",
            headers=headers,
            params={"game_id": game_id},
        )
        assert_status(response, 200, f"Read membership state for game {game_id}")
        row = next(
            (item for item in response.json() if item.get("id") == member_id),
            None,
        )
        assert row is not None, (
            f"Membership {member_id} was not returned for eligible game {game_id}."
        )
        return row

    # Create two eligible games and one game that is deliberately excluded
    # from this membership package.
    game_a_id, game_a_type = create_membership_game("A")
    game_b_id, game_b_type = create_membership_game("B")
    excluded_game_id, excluded_game_type = create_membership_game("Excluded")

    # Invalid per-game credit must be rejected before a package can be saved.
    invalid_package = qa_client.post(
        "/api/membership-admin/packages",
        headers=headers,
        json={
            "name": f"QA Invalid Membership {suffix}",
            "price": 500,
            "game_ids": [game_a_id, game_b_id],
            "total_credit_mode": "per_game",
            "game_total_hours": {game_a_id: 0, game_b_id: 3},
            "daily_limit_mode": "per_game",
            "game_daily_minutes": {game_a_id: 60, game_b_id: 90},
            "validity_days": 30,
            "is_active": True,
        },
    )
    assert_status(invalid_package, 400, "Reject zero-hour membership package")

    # Create the valid package with independent balances and daily limits.
    package_response = qa_client.post(
        "/api/membership-admin/packages",
        headers=headers,
        json={
            "name": f"QA Per-Game Membership {suffix}",
            "price": 500,
            "game_ids": [game_a_id, game_b_id],
            "total_credit_mode": "per_game",
            "game_total_hours": {game_a_id: 2, game_b_id: 3},
            "daily_limit_mode": "per_game",
            "game_daily_minutes": {game_a_id: 60, game_b_id: 90},
            "validity_days": 30,
            "description": "QA package for independent game credit testing",
            "is_active": True,
        },
    )
    assert_status(package_response, 200, "Create per-game membership package")
    package = package_response.json()
    package_id = package["id"]

    # Sell/assign the package to a member.
    member_payload = {
        "member_name": f"QA Lifecycle Member {suffix}",
        "phone": f"9{uuid.uuid4().int % 1_000_000_000:09d}",
        "package_id": package_id,
        "payment_method": "cash",
    }
    member_response = qa_client.post(
        "/api/membership-admin/members",
        headers=headers,
        json=member_payload,
    )
    assert_status(member_response, 200, "Create managed membership member")
    member = member_response.json()
    member_id = member["id"]

    assert member["member_name"] == member_payload["member_name"]
    assert member["package_id"] == package_id
    assert member["status"] == "active"
    assert set(member["game_ids"]) == {game_a_id, game_b_id}
    assert member["game_total_hours"] == {game_a_id: 2, game_b_id: 3}
    assert member["game_daily_minutes"] == {game_a_id: 60, game_b_id: 90}
    assert float(member["payment_amount"]) == 500.0
    assert member.get("payment_id"), "Membership purchase did not create a payment record."
    assert member.get("payment_invoice"), "Membership purchase did not create an invoice reference."
    assert member["remaining_total_seconds"] == 5 * 60 * 60
    assert member["is_expired"] is False

    # Verify per-game balances before any play time is consumed.
    game_a_before = game_membership_state(game_a_id, member_id)
    game_b_before = game_membership_state(game_b_id, member_id)
    assert game_a_before["remaining_total_seconds"] == 2 * 60 * 60
    assert game_a_before["remaining_seconds_today"] == 60 * 60
    assert game_b_before["remaining_total_seconds"] == 3 * 60 * 60
    assert game_b_before["remaining_seconds_today"] == 90 * 60

    # Start and end a real membership session against Game A. A brief elapsed
    # interval makes the usage debit observable without slowing the suite down.
    table_a_id = create_table("A", game_a_type)
    started = qa_client.post(
        "/api/sessions/start",
        headers=headers,
        json={
            "table_id": table_a_id,
            "customer_name": member_payload["member_name"],
            "billing_type": "membership",
            "membership_id": member_id,
            "player_count": 2,
            "duration_minutes": 30,
            "game_type": game_a_type,
        },
    )
    assert_status(started, 200, "Start membership session for Game A")
    session = started.json()
    session_id = session["id"]
    assert session["billing_type"] == "membership"
    assert session["membership_id"] == member_id

    time.sleep(1.2)

    ended = qa_client.post(
        f"/api/sessions/{session_id}/end",
        headers=headers,
        json={"payment_method": "cash"},
    )
    assert_status(ended, 200, "End membership session")

    # Game A's credit must decrease, while Game B's independent balance stays
    # untouched. The daily allowance must decrease by the same recorded usage.
    game_a_after = game_membership_state(game_a_id, member_id)
    game_b_after = game_membership_state(game_b_id, member_id)
    assert game_a_after["total_used_seconds"] >= 1, (
        "Ending a membership session did not record any game-specific usage."
    )
    assert game_a_after["remaining_total_seconds"] < game_a_before["remaining_total_seconds"]
    assert game_a_after["remaining_seconds_today"] < game_a_before["remaining_seconds_today"]
    assert game_b_after["total_used_seconds"] == 0, (
        "Playing Game A incorrectly deducted Game B membership credit."
    )
    assert game_b_after["remaining_total_seconds"] == game_b_before["remaining_total_seconds"]
    assert game_b_after["remaining_seconds_today"] == game_b_before["remaining_seconds_today"]

    # A game not included in the package must not be playable through this member.
    excluded_table_id = create_table("Excluded", excluded_game_type)
    excluded_attempt = qa_client.post(
        "/api/sessions/start",
        headers=headers,
        json={
            "table_id": excluded_table_id,
            "customer_name": member_payload["member_name"],
            "billing_type": "membership",
            "membership_id": member_id,
            "player_count": 2,
            "duration_minutes": 30,
            "game_type": excluded_game_type,
        },
    )
    assert_status(excluded_attempt, 403, "Reject membership use for excluded game")

    # A linked package cannot be permanently deleted while its member is active.
    protected_delete = qa_client.delete(
        f"/api/membership-admin/packages/{package_id}",
        headers=headers,
    )
    assert_status(protected_delete, 409, "Prevent deletion of package with active member")

    # Deactivation removes the member from the active membership list and
    # blocks any subsequent attempt to start another membership session.
    deactivated = qa_client.delete(
        f"/api/membership-admin/members/{member_id}",
        headers=headers,
    )
    assert_status(deactivated, 200, "Deactivate membership member")

    active_memberships = qa_client.get("/api/memberships", headers=headers)
    assert_status(active_memberships, 200, "List active memberships after deactivation")
    assert all(row.get("id") != member_id for row in active_memberships.json())

    blocked_after_deactivation = qa_client.post(
        "/api/sessions/start",
        headers=headers,
        json={
            "table_id": table_a_id,
            "customer_name": member_payload["member_name"],
            "billing_type": "membership",
            "membership_id": member_id,
            "player_count": 2,
            "duration_minutes": 30,
            "game_type": game_a_type,
        },
    )
    assert_status(blocked_after_deactivation, 404, "Reject use of deactivated membership")
