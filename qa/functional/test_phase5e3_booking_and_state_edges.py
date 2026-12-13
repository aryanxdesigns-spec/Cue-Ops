from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest


def _h(tenant):
    return tenant["headers"]


def _future_range(minutes=60):
    start = datetime.now(timezone.utc) + timedelta(days=2)
    end = start + timedelta(minutes=minutes)
    return start.isoformat(), end.isoformat()


def _create_ps5_station(qa_client, tenant):
    suffix = uuid.uuid4().hex[:8]
    response = qa_client.post(
        "/api/tables",
        headers=_h(tenant),
        json={
            "table_number": f"QA-5E-PS5-{suffix}",
            "table_name": f"QA Phase5E PS5 {suffix}",
            "table_size": "ps5",
            "supported_games": ["ps5"],
            "game_type": "ps5",
            "hourly_rate": 100,
            "status": "available",
        },
    )
    assert response.status_code in (200, 201), response.text[:1000]
    return response.json()


@pytest.mark.parametrize("minutes", [0, 1, 29, 31, 45, 121, 181, 361])
def test_booking_rejects_unsupported_duration_increments(
    qa_client, two_qa_tenants, minutes
):
    tenant = two_qa_tenants["a"]
    station = _create_ps5_station(qa_client, tenant)
    start, end = _future_range(minutes)
    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "QA Unsupported Duration",
            "table_id": station["id"],
            "game_type": "ps5",
            "start_at": start,
            "end_at": end,
            "player_count": 2,
        },
    )
    assert response.status_code == 400, (
        f"{minutes}-minute booking should be rejected: "
        f"{response.status_code} {response.text[:1000]}"
    )


def test_booking_rejects_end_time_before_start_time(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    station = _create_ps5_station(qa_client, tenant)
    start, _ = _future_range(60)
    end = (datetime.fromisoformat(start) - timedelta(minutes=30)).isoformat()

    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "QA Reversed Booking",
            "table_id": station["id"],
            "game_type": "ps5",
            "start_at": start,
            "end_at": end,
            "player_count": 2,
        },
    )
    assert response.status_code == 400, response.text[:1000]


def test_booking_rejects_past_start_time(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    station = _create_ps5_station(qa_client, tenant)
    start = datetime.now(timezone.utc) - timedelta(hours=2)
    end = start + timedelta(minutes=60)

    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "QA Past Booking",
            "table_id": station["id"],
            "game_type": "ps5",
            "start_at": start.isoformat(),
            "end_at": end.isoformat(),
            "player_count": 2,
        },
    )
    assert response.status_code == 400, response.text[:1000]


def test_booking_rejects_blank_customer_name(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    station = _create_ps5_station(qa_client, tenant)
    start, end = _future_range(60)

    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "   ",
            "table_id": station["id"],
            "game_type": "ps5",
            "start_at": start,
            "end_at": end,
            "player_count": 2,
        },
    )
    assert response.status_code == 400, response.text[:1000]


def test_booking_rejects_invalid_datetime_format_cleanly(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    station = _create_ps5_station(qa_client, tenant)
    _, end = _future_range(60)

    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "QA Invalid Booking Date",
            "table_id": station["id"],
            "game_type": "ps5",
            "start_at": "not-a-date",
            "end_at": end,
            "player_count": 2,
        },
    )
    assert response.status_code in (400, 422), (
        f"Malformed datetime should be a client error, not a server error: "
        f"{response.status_code} {response.text[:1000]}"
    )


def test_booking_rejects_nonexistent_station_or_unsupported_game(
    qa_client, two_qa_tenants
):
    tenant = two_qa_tenants["a"]
    start, end = _future_range(60)
    response = qa_client.post(
        "/api/ps5-bookings",
        headers=_h(tenant),
        json={
            "customer_name": "QA Unknown Station",
            "table_id": f"missing-{uuid.uuid4().hex}",
            "game_type": "ps5",
            "start_at": start,
            "end_at": end,
            "player_count": 2,
        },
    )
    assert response.status_code in (400, 404), response.text[:1000]
