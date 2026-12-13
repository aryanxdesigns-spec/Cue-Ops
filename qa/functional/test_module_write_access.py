from __future__ import annotations

import os
import uuid
from contextlib import contextmanager

import pytest
from pymongo import MongoClient


MODULE_FIELDS = {
    "bookings": "bookings_enabled",
    "memberships": "memberships_enabled",
    "credit_management": "credit_management_enabled",
}


@contextmanager
def _module_switch(tenant: dict, module: str, enabled: bool):
    """Temporarily change one authoritative module flag in the QA platform DB."""
    field = MODULE_FIELDS[module]
    client = MongoClient(
        os.environ["SAAS_MONGO_URL"],
        serverSelectionTimeoutMS=5000,
    )
    clubs = client[os.environ["SAAS_PLATFORM_DB"]].clubs
    club_id = tenant["club"]["club_id"]
    before = clubs.find_one({"_id": club_id}, {"_id": 0, field: 1})
    assert before is not None, f"QA club {club_id} is missing from platform DB."
    old_value = before.get(field, True)

    try:
        result = clubs.update_one({"_id": club_id}, {"$set": {field: enabled}})
        assert result.matched_count == 1, f"Could not update {field}."
        yield
    finally:
        clubs.update_one({"_id": club_id}, {"$set": {field: old_value}})
        client.close()


def _assert_module_blocked(response, module: str, path: str):
    assert response.status_code == 403, (
        f"{module} is disabled, but write endpoint {path} returned "
        f"{response.status_code}: {response.text[:1000]}"
    )


@pytest.mark.parametrize(
    ("path_template", "method", "payload"),
    [
        (
            "/api/bookings",
            "post",
            {
                "customer_name": " ",
                "start_at": "2035-01-01T10:00:00+05:30",
                "end_at": "2035-01-01T10:30:00+05:30",
                "player_count": 2,
            },
        ),
        (
            "/api/ps5-bookings",
            "post",
            {
                "customer_name": " ",
                "start_at": "2035-01-01T10:00:00+05:30",
                "end_at": "2035-01-01T10:30:00+05:30",
                "player_count": 2,
            },
        ),
        ("/api/bookings/{id}/cancel", "post", None),
        ("/api/ps5-bookings/{id}/cancel", "post", None),
    ],
)
def test_booking_write_apis_are_blocked_when_bookings_disabled(
    qa_client, two_qa_tenants, path_template, method, payload
):
    tenant = two_qa_tenants["a"]
    path = path_template.format(id=f"qa-missing-{uuid.uuid4().hex}")

    with _module_switch(tenant, "bookings", enabled=False):
        response = getattr(qa_client, method)(
            path,
            headers=tenant["headers"],
            json=payload,
        ) if payload is not None else getattr(qa_client, method)(
            path,
            headers=tenant["headers"],
        )
        _assert_module_blocked(response, "bookings", path)


@pytest.mark.parametrize(
    ("path", "payload"),
    [
        (
            "/api/memberships",
            {"member_name": " ", "phone": "", "plan": "bronze"},
        ),
        (
            "/api/membership-admin/packages",
            {
                "name": "QA invalid package probe",
                "price": 0,
                "game_ids": ["qa-nonexistent-game"],
                "total_credit_mode": "shared",
                "shared_total_hours": 1,
                "daily_limit_mode": "shared",
                "shared_daily_minutes": 1,
                "validity_days": 30,
            },
        ),
    ],
)
def test_membership_write_apis_are_blocked_when_memberships_disabled(
    qa_client, two_qa_tenants, path, payload
):
    tenant = two_qa_tenants["a"]

    with _module_switch(tenant, "memberships", enabled=False):
        response = qa_client.post(path, headers=tenant["headers"], json=payload)
        _assert_module_blocked(response, "memberships", path)


@pytest.mark.parametrize(
    ("path", "method", "payload"),
    [
        (
            "/api/credit/customers",
            "post",
            {"name": " ", "mobile": "9876543210", "initial_amount": 0},
        ),
        (
            "/api/credit/customers/qa-missing-customer",
            "patch",
            {"name": "QA Updated Name"},
        ),
        (
            "/api/credit/customers/qa-missing-customer/payments",
            "post",
            {
                "amount": 10,
                "method": "cash",
                "notes": "QA module access probe",
                "idempotency_key": f"qa-{uuid.uuid4().hex}",
            },
        ),
    ],
)
def test_credit_write_apis_are_blocked_when_credit_management_disabled(
    qa_client, two_qa_tenants, path, method, payload
):
    tenant = two_qa_tenants["a"]

    with _module_switch(tenant, "credit_management", enabled=False):
        response = getattr(qa_client, method)(
            path,
            headers=tenant["headers"],
            json=payload,
        )
        _assert_module_blocked(response, "credit_management", path)
