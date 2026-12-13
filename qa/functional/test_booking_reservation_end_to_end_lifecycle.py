from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone


def test_booking_reservation_end_to_end_lifecycle(qa_client, two_qa_tenants):
    """Exercise PS5 booking creation, overlap protection, cancellation/rebooking,
    and membership-booking credit reservation through the real API.

    All records are created inside the disposable QA tenant supplied by the
    fixture. The fixture deletes both QA tenants and their databases afterward.
    """
    tenant = two_qa_tenants["a"]
    headers = tenant["headers"]
    suffix = uuid.uuid4().hex[:8]

    def assert_status(response, expected: int, action: str) -> None:
        assert response.status_code == expected, (
            f"{action} failed: expected HTTP {expected}, got "
            f"{response.status_code}: {response.text[:1200]}"
        )

    def ensure_ps5_game() -> str:
        """Ensure a PS5 Game Management record permits bookings and memberships."""
        listed = qa_client.get("/api/games", headers=headers)
        assert_status(listed, 200, "List Game Management games")
        games = listed.json()
        game = next(
            (
                item
                for item in games
                if str(item.get("normalized_name") or item.get("name") or "")
                .strip()
                .casefold()
                .replace(" ", "_")
                == "ps5"
            ),
            None,
        )

        if game:
            player_options = game.get("player_options") or []
            if not any(int(option.get("players", 0)) == 2 for option in player_options):
                player_options.append(
                    {
                        "players": 2,
                        "pricing_options": [
                            {
                                "type": "fixed_duration",
                                "duration_minutes": 60,
                                "price": 200,
                            }
                        ],
                    }
                )
            payload = {
                "name": game.get("name", "PS5"),
                "description": game.get("description", ""),
                "player_options": player_options,
                "status": "active",
                "membership_enabled": True,
                "booking_enabled": True,
            }
            updated = qa_client.put(
                f"/api/games/{game['id']}", headers=headers, json=payload
            )
            assert_status(updated, 200, "Enable PS5 bookings and memberships")
            return game["id"]

        created = qa_client.post(
            "/api/games",
            headers=headers,
            json={
                "name": "PS5",
                "description": "Temporary PS5 game created by booking QA",
                "player_options": [
                    {
                        "players": 2,
                        "pricing_options": [
                            {
                                "type": "fixed_duration",
                                "duration_minutes": 30,
                                "price": 100,
                            },
                            {
                                "type": "fixed_duration",
                                "duration_minutes": 60,
                                "price": 200,
                            },
                        ],
                    }
                ],
                "membership_enabled": True,
                "booking_enabled": True,
                "status": "active",
            },
        )
        assert_status(created, 201, "Create QA PS5 game")
        game_id = created.json().get("id")
        assert game_id, f"PS5 game creation returned no ID: {created.text[:1000]}"
        return game_id

    def create_ps5_station() -> str:
        response = qa_client.post(
            "/api/tables",
            headers=headers,
            json={
                "table_number": f"QA-PS5-{suffix}",
                "table_name": f"QA PS5 Booking Station {suffix}",
                "table_size": "ps5",
                "supported_games": ["ps5"],
                "status": "available",
            },
        )
        assert_status(response, 200, "Create disposable PS5 station")
        station_id = response.json().get("id")
        assert station_id, f"PS5 station creation returned no ID: {response.text[:1000]}"
        return station_id

    def create_booking(
        station_id: str,
        start: datetime,
        end: datetime,
        customer_name: str,
        membership_id: str | None = None,
    ):
        return qa_client.post(
            "/api/bookings",
            headers=headers,
            json={
                "customer_name": customer_name,
                "phone": "9" + f"{uuid.uuid4().int % 1_000_000_000:09d}",
                "table_id": station_id,
                "game_type": "ps5",
                "start_at": start.isoformat(),
                "end_at": end.isoformat(),
                "player_count": 2,
                "membership_id": membership_id,
                "notes": "Automated QA booking lifecycle",
            },
        )

    def membership_state(game_id: str, member_id: str) -> dict:
        response = qa_client.get(
            "/api/memberships",
            headers=headers,
            params={"game_id": game_id},
        )
        assert_status(response, 200, "Read membership balance")
        member = next(
            (row for row in response.json() if row.get("id") == member_id),
            None,
        )
        assert member is not None, f"Member {member_id} not found in membership list."
        return member

    game_id = ensure_ps5_game()
    station_id = create_ps5_station()

    # Use a future daytime slot in the club timezone (UTC instant) so the test
    # is stable regardless of when it is executed and cannot be marked no-show.
    now = datetime.now(timezone.utc)
    start = (now + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    end = start + timedelta(minutes=60)

    # 1) A valid booking is created and confirmed for the requested station.
    first = create_booking(
        station_id,
        start,
        end,
        f"QA Booking Customer {suffix}",
    )
    assert_status(first, 200, "Create first PS5 booking")
    first_booking = first.json()
    first_id = first_booking.get("id")
    assert first_id, f"Booking creation returned no ID: {first.text[:1000]}"
    assert first_booking.get("status") == "confirmed"
    assert first_booking.get("table_id") == station_id
    assert first_booking.get("game_type") == "ps5"
    assert int(first_booking.get("duration_minutes", 0)) == 60

    # 2) An overlapping request for the same station must be rejected.
    overlap = create_booking(
        station_id,
        start + timedelta(minutes=30),
        end + timedelta(minutes=30),
        f"QA Overlap Customer {suffix}",
    )
    assert_status(overlap, 409, "Reject overlapping booking on the same station")

    # 3) A booking that starts exactly when the first one ends is not an overlap.
    adjacent_start = end
    adjacent_end = adjacent_start + timedelta(minutes=30)
    adjacent = create_booking(
        station_id,
        adjacent_start,
        adjacent_end,
        f"QA Adjacent Customer {suffix}",
    )
    assert_status(adjacent, 200, "Allow adjacent non-overlapping booking")
    adjacent_id = adjacent.json().get("id")
    assert adjacent_id, f"Adjacent booking returned no ID: {adjacent.text[:1000]}"

    # 4) Cancelling a confirmed booking must release its original time slot.
    cancelled = qa_client.post(
        f"/api/bookings/{first_id}/cancel",
        headers=headers,
    )
    assert_status(cancelled, 200, "Cancel confirmed PS5 booking")

    repeated_cancel = qa_client.post(
        f"/api/bookings/{first_id}/cancel",
        headers=headers,
    )
    assert repeated_cancel.status_code in (400, 404, 409), (
        "A booking that has already been cancelled must not be cancelled again; "
        f"got {repeated_cancel.status_code}: {repeated_cancel.text[:1000]}"
    )

    rebooked = create_booking(
        station_id,
        start,
        end,
        f"QA Rebooked Customer {suffix}",
    )
    assert_status(rebooked, 200, "Rebook a slot after cancellation")
    rebooked_id = rebooked.json().get("id")
    assert rebooked_id and rebooked_id != first_id

    # 5) A 45-minute regular PS5 booking is invalid; supported durations use
    # 30-minute increments (30, 60, 90, or 120 minutes).
    invalid_duration = create_booking(
        station_id,
        start + timedelta(days=2),
        start + timedelta(days=2, minutes=45),
        f"QA Invalid Duration Customer {suffix}",
    )
    assert invalid_duration.status_code in (400, 422), (
        "A 45-minute PS5 booking should be rejected; "
        f"got {invalid_duration.status_code}: {invalid_duration.text[:1000]}"
    )

    # 6) Create a game-specific membership with a 2-hour credit balance and a
    # 60-minute daily cap, then reserve one hour using that membership.
    package_response = qa_client.post(
        "/api/membership-admin/packages",
        headers=headers,
        json={
            "name": f"QA PS5 Booking Membership {suffix}",
            "price": 500,
            "game_ids": [game_id],
            "total_credit_mode": "per_game",
            "game_total_hours": {game_id: 2},
            "daily_limit_mode": "per_game",
            "game_daily_minutes": {game_id: 60},
            "validity_days": 30,
            "description": "QA package for membership booking integration",
            "is_active": True,
        },
    )
    assert_status(package_response, 200, "Create QA PS5 membership package")
    package_id = package_response.json().get("id")
    assert package_id, f"Membership package returned no ID: {package_response.text[:1000]}"

    member_response = qa_client.post(
        "/api/membership-admin/members",
        headers=headers,
        json={
            "member_name": f"QA PS5 Booking Member {suffix}",
            "phone": "8" + f"{uuid.uuid4().int % 1_000_000_000:09d}",
            "package_id": package_id,
            "payment_method": "cash",
        },
    )
    assert_status(member_response, 200, "Create QA membership member")
    member_id = member_response.json().get("id")
    assert member_id, f"Membership member returned no ID: {member_response.text[:1000]}"

    member_before = membership_state(game_id, member_id)
    assert member_before["remaining_total_seconds"] == 2 * 60 * 60
    assert member_before["remaining_seconds_today"] == 60 * 60

    member_start = start + timedelta(days=1)
    member_end = member_start + timedelta(minutes=60)
    member_booking = create_booking(
        station_id,
        member_start,
        member_end,
        f"QA Membership Booking {suffix}",
        membership_id=member_id,
    )
    assert_status(member_booking, 200, "Create membership-backed PS5 booking")
    member_booking_data = member_booking.json()
    member_booking_id = member_booking_data.get("id")
    assert member_booking_id, "Membership booking returned no ID."
    assert member_booking_data.get("billing_type") == "membership"
    assert member_booking_data.get("membership_id") == member_id
    assert member_booking_data.get("payment_due_at_session_end") is True

    # A reservation is not a play session: its creation must not debit the
    # member's total game credit or recorded usage.
    member_after_reservation = membership_state(game_id, member_id)
    assert member_after_reservation["remaining_total_seconds"] == member_before["remaining_total_seconds"]
    assert member_after_reservation["total_used_seconds"] == member_before["total_used_seconds"]

    # The confirmed one-hour membership reservation consumes the 60-minute
    # daily reservation allowance, so another same-day reservation is rejected.
    over_daily_limit = create_booking(
        station_id,
        member_start + timedelta(minutes=90),
        member_start + timedelta(minutes=120),
        f"QA Membership Daily Limit {suffix}",
        membership_id=member_id,
    )
    assert over_daily_limit.status_code in (400, 409, 422), (
        "A second same-day reservation should exceed the membership daily limit; "
        f"got {over_daily_limit.status_code}: {over_daily_limit.text[:1000]}"
    )

    # Cancelling the membership reservation must release its reserved daily
    # capacity without charging the member's credit.
    member_cancel = qa_client.post(
        f"/api/bookings/{member_booking_id}/cancel",
        headers=headers,
    )
    assert_status(member_cancel, 200, "Cancel membership-backed booking")

    released_quota_booking = create_booking(
        station_id,
        member_start + timedelta(minutes=90),
        member_start + timedelta(minutes=120),
        f"QA Membership Quota Released {suffix}",
        membership_id=member_id,
    )
    assert_status(released_quota_booking, 200, "Reuse membership daily allowance after cancellation")

    member_final = membership_state(game_id, member_id)
    assert member_final["remaining_total_seconds"] == member_before["remaining_total_seconds"]
    assert member_final["total_used_seconds"] == member_before["total_used_seconds"]

    # Cancel the remaining QA reservations explicitly; tenant teardown is a
    # final safety net, not the primary cleanup strategy.
    for booking_id in (adjacent_id, rebooked_id, released_quota_booking.json().get("id")):
        if booking_id:
            cleanup = qa_client.post(
                f"/api/bookings/{booking_id}/cancel",
                headers=headers,
            )
            assert cleanup.status_code in (200, 400, 404, 409), (
                f"QA booking cleanup failed for {booking_id}: "
                f"{cleanup.status_code} {cleanup.text[:1000]}"
            )
