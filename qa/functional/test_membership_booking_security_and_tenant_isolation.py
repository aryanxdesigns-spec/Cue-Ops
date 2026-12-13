from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone


def test_membership_booking_security_and_tenant_isolation(
    qa_client, two_qa_tenants
):
    """Prove membership and booking records, IDs, and station access are tenant-scoped.

    The fixture creates two disposable QA tenants and removes both after the test.
    This single integration test creates one PS5 membership-backed booking in each
    tenant, verifies each tenant can see only its own records, rejects cross-tenant
    mutations/references, and confirms protected reads reject unauthenticated calls.
    """
    tenant_a = two_qa_tenants["a"]
    tenant_b = two_qa_tenants["b"]
    tenants = {"a": tenant_a, "b": tenant_b}
    suffix = uuid.uuid4().hex[:8]

    def assert_status(response, expected: int, action: str) -> None:
        assert response.status_code == expected, (
            f"{action} failed: expected HTTP {expected}, got "
            f"{response.status_code}: {response.text[:1200]}"
        )

    def ensure_ps5_game(headers: dict, label: str) -> str:
        """Create or normalize this tenant's PS5 Game Management configuration."""
        listed = qa_client.get("/api/games", headers=headers)
        assert_status(listed, 200, f"List games for tenant {label}")
        game = next(
            (
                item
                for item in listed.json()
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
            player_two = next(
                (item for item in player_options if int(item.get("players", 0)) == 2),
                None,
            )
            if player_two is None:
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
            updated = qa_client.put(
                f"/api/games/{game['id']}",
                headers=headers,
                json={
                    "name": game.get("name", "PS5"),
                    "description": game.get("description", ""),
                    "player_options": player_options,
                    "status": "active",
                    "membership_enabled": True,
                    "booking_enabled": True,
                },
            )
            assert_status(updated, 200, f"Enable PS5 membership and booking for tenant {label}")
            return game["id"]

        created = qa_client.post(
            "/api/games",
            headers=headers,
            json={
                "name": "PS5",
                "description": f"Temporary PS5 game for tenant isolation QA {label}",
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
        assert_status(created, 201, f"Create PS5 game for tenant {label}")
        game_id = created.json().get("id")
        assert game_id, f"Tenant {label} PS5 game creation returned no ID."
        return game_id

    def create_ps5_station(headers: dict, label: str) -> str:
        response = qa_client.post(
            "/api/tables",
            headers=headers,
            json={
                "table_number": f"QA-ISO-{label}-{suffix}",
                "table_name": f"QA Isolation Station {label} {suffix}",
                "table_size": "ps5",
                "supported_games": ["ps5"],
                "status": "available",
            },
        )
        assert_status(response, 200, f"Create isolated PS5 station for tenant {label}")
        station_id = response.json().get("id")
        assert station_id, f"Tenant {label} PS5 station creation returned no ID."
        return station_id

    def create_membership(headers: dict, game_id: str, label: str) -> str:
        package_response = qa_client.post(
            "/api/membership-admin/packages",
            headers=headers,
            json={
                "name": f"QA Isolation Package {label} {suffix}",
                "price": 500,
                "game_ids": [game_id],
                "total_credit_mode": "shared",
                "shared_total_hours": 2,
                "game_total_hours": {},
                "daily_limit_mode": "shared",
                "shared_daily_minutes": 120,
                "game_daily_minutes": {},
                "validity_days": 30,
                "description": "Temporary package for membership tenant isolation QA",
                "is_active": True,
            },
        )
        assert_status(package_response, 200, f"Create membership package for tenant {label}")
        package_id = package_response.json().get("id")
        assert package_id, f"Tenant {label} membership package returned no ID."

        member_response = qa_client.post(
            "/api/membership-admin/members",
            headers=headers,
            json={
                "member_name": f"QA Isolation Member {label} {suffix}",
                "phone": "9" + f"{uuid.uuid4().int % 1_000_000_000:09d}",
                "package_id": package_id,
                "payment_method": "cash",
            },
        )
        assert_status(member_response, 200, f"Create membership member for tenant {label}")
        member_id = member_response.json().get("id")
        assert member_id, f"Tenant {label} membership creation returned no ID."
        return member_id

    def create_membership_booking(
        headers: dict,
        station_id: str,
        member_id: str,
        label: str,
        day_offset: int,
    ) -> dict:
        start = (datetime.now(timezone.utc) + timedelta(days=day_offset)).replace(
            hour=10, minute=0, second=0, microsecond=0
        )
        end = start + timedelta(minutes=60)
        response = qa_client.post(
            "/api/bookings",
            headers=headers,
            json={
                "customer_name": f"QA Tenant {label} Member {suffix}",
                "phone": "8" + f"{uuid.uuid4().int % 1_000_000_000:09d}",
                "table_id": station_id,
                "game_type": "ps5",
                "start_at": start.isoformat(),
                "end_at": end.isoformat(),
                "player_count": 2,
                "membership_id": member_id,
                "notes": f"Tenant isolation booking for {label}",
            },
        )
        assert_status(response, 200, f"Create membership-backed booking for tenant {label}")
        booking = response.json()
        assert booking.get("id"), f"Tenant {label} booking returned no ID."
        assert booking.get("status") == "confirmed"
        assert booking.get("membership_id") == member_id
        assert booking.get("billing_type") == "membership"
        return booking

    # Provision independent game, station, member, and booking records in each DB.
    records = {}
    for label, tenant in tenants.items():
        headers = tenant["headers"]
        game_id = ensure_ps5_game(headers, label)
        station_id = create_ps5_station(headers, label)
        member_id = create_membership(headers, game_id, label)
        booking = create_membership_booking(
            headers, station_id, member_id, label, day_offset=3 if label == "a" else 4
        )
        records[label] = {
            "game_id": game_id,
            "station_id": station_id,
            "member_id": member_id,
            "booking_id": booking["id"],
        }

    # Each tenant can read its own membership and booking, but never the other DB's.
    for label, tenant in tenants.items():
        other = "b" if label == "a" else "a"
        headers = tenant["headers"]
        own = records[label]
        foreign = records[other]

        bookings = qa_client.get("/api/bookings", headers=headers)
        assert_status(bookings, 200, f"List bookings for tenant {label}")
        booking_ids = {item.get("id") for item in bookings.json()}
        assert own["booking_id"] in booking_ids, (
            f"Tenant {label} cannot see its own booking {own['booking_id']}."
        )
        assert foreign["booking_id"] not in booking_ids, (
            f"Tenant {label} can see tenant {other}'s booking {foreign['booking_id']}."
        )

        ps5_bookings = qa_client.get("/api/ps5-bookings", headers=headers)
        assert_status(ps5_bookings, 200, f"List PS5 bookings for tenant {label}")
        ps5_booking_ids = {item.get("id") for item in ps5_bookings.json()}
        assert own["booking_id"] in ps5_booking_ids
        assert foreign["booking_id"] not in ps5_booking_ids

        memberships = qa_client.get("/api/memberships", headers=headers)
        assert_status(memberships, 200, f"List active memberships for tenant {label}")
        membership_ids = {item.get("id") for item in memberships.json()}
        assert own["member_id"] in membership_ids, (
            f"Tenant {label} cannot see its own member {own['member_id']}."
        )
        assert foreign["member_id"] not in membership_ids, (
            f"Tenant {label} can see tenant {other}'s member {foreign['member_id']}."
        )

        managed_members = qa_client.get("/api/membership-admin/members", headers=headers)
        assert_status(managed_members, 200, f"List managed members for tenant {label}")
        managed_member_ids = {item.get("id") for item in managed_members.json()}
        assert own["member_id"] in managed_member_ids
        assert foreign["member_id"] not in managed_member_ids

        # Foreign IDs must not authorize destructive actions or references.
        foreign_cancel = qa_client.post(
            f"/api/bookings/{foreign['booking_id']}/cancel",
            headers=headers,
        )
        assert_status(
            foreign_cancel,
            404,
            f"Prevent tenant {label} from cancelling tenant {other}'s booking",
        )

        foreign_station_session = qa_client.post(
            "/api/sessions/start",
            headers=headers,
            json={
                "table_id": foreign["station_id"],
                "customer_name": f"Cross-tenant attempt {suffix}",
                "billing_type": "normal",
                "player_count": 2,
                "duration_minutes": 30,
                "game_type": "ps5",
            },
        )
        assert_status(
            foreign_station_session,
            404,
            f"Prevent tenant {label} from starting a session on tenant {other}'s station",
        )

        foreign_reference_start = (
            datetime.now(timezone.utc) + timedelta(days=8)
        ).replace(hour=10, minute=0, second=0, microsecond=0)
        foreign_membership_booking = qa_client.post(
            "/api/bookings",
            headers=headers,
            json={
                "customer_name": f"Cross-tenant membership attempt {suffix}",
                "phone": "7" + f"{uuid.uuid4().int % 1_000_000_000:09d}",
                "table_id": own["station_id"],
                "game_type": "ps5",
                "start_at": foreign_reference_start.isoformat(),
                "end_at": (foreign_reference_start + timedelta(minutes=60)).isoformat(),
                "player_count": 2,
                "membership_id": foreign["member_id"],
                "notes": "This foreign membership ID must never resolve in this tenant",
            },
        )
        assert_status(
            foreign_membership_booking,
            404,
            f"Prevent tenant {label} from booking with tenant {other}'s membership",
        )

    # Authentication is required to read either protected business module.
    unauthenticated_bookings = qa_client.get("/api/bookings")
    assert unauthenticated_bookings.status_code in (401, 403), (
        "Unauthenticated booking-list request should be denied; got "
        f"{unauthenticated_bookings.status_code}: {unauthenticated_bookings.text[:500]}"
    )
    unauthenticated_memberships = qa_client.get("/api/memberships")
    assert unauthenticated_memberships.status_code in (401, 403), (
        "Unauthenticated membership-list request should be denied; got "
        f"{unauthenticated_memberships.status_code}: {unauthenticated_memberships.text[:500]}"
    )
