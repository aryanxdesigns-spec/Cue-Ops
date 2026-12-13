from __future__ import annotations

import os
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
    """Temporarily change one QA tenant's authoritative platform module flag."""
    field = MODULE_FIELDS[module]
    client = MongoClient(os.environ["SAAS_MONGO_URL"], serverSelectionTimeoutMS=5000)
    clubs = client[os.environ["SAAS_PLATFORM_DB"]].clubs
    club_id = tenant["club"]["club_id"]
    before = clubs.find_one({"_id": club_id}, {"_id": 0, field: 1})
    assert before is not None, f"QA club {club_id} is missing from the platform database."
    old_value = before.get(field, True)
    try:
        result = clubs.update_one({"_id": club_id}, {"$set": {field: enabled}})
        assert result.matched_count == 1, f"Could not update {field} for QA club {club_id}."
        yield
    finally:
        clubs.update_one({"_id": club_id}, {"$set": {field: old_value}})
        client.close()


@pytest.mark.parametrize(
    ("module", "paths"),
    [
        ("bookings", ["/api/bookings", "/api/booking-games", "/api/ps5-bookings"]),
        ("memberships", ["/api/memberships", "/api/membership-admin/overview"]),
        ("credit_management", ["/api/credit/customers"]),
    ],
)
def test_disabled_module_read_apis_are_blocked_for_club_admin(
    qa_client, two_qa_tenants, module, paths
):
    """Super Admin module switches must be enforced by the backend for tenant admins."""
    tenant = two_qa_tenants["a"]

    with _module_switch(tenant, module, enabled=False):
        for path in paths:
            response = qa_client.get(path, headers=tenant["headers"])
            assert response.status_code == 403, (
                f"{module} is disabled, but {path} returned "
                f"{response.status_code}: {response.text[:1000]}"
            )


def test_enabled_modules_remain_available(qa_client, two_qa_tenants):
    """Control test: the same APIs remain reachable when all switches are enabled."""
    tenant = two_qa_tenants["a"]

    paths = [
        "/api/bookings",
        "/api/booking-games",
        "/api/ps5-bookings",
        "/api/memberships",
        "/api/membership-admin/overview",
        "/api/credit/customers",
    ]
    for path in paths:
        response = qa_client.get(path, headers=tenant["headers"])
        assert response.status_code == 200, (
            f"Enabled module API {path} unexpectedly returned "
            f"{response.status_code}: {response.text[:1000]}"
        )
