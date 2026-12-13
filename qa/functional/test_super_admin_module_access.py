from __future__ import annotations

import os
import uuid

import pytest
from pymongo import MongoClient


MODULE_KEYS = (
    "bookings_enabled",
    "memberships_enabled",
    "credit_management_enabled",
)

MODULE_RESPONSE_KEYS = {
    "bookings_enabled": "bookings",
    "memberships_enabled": "memberships",
    "credit_management_enabled": "credit_management",
}


def _payload(bookings: bool, memberships: bool, credit: bool) -> dict:
    return {
        "bookings_enabled": bookings,
        "memberships_enabled": memberships,
        "credit_management_enabled": credit,
    }


def _expected_modules(payload: dict) -> dict:
    return {
        MODULE_RESPONSE_KEYS[key]: value
        for key, value in payload.items()
    }


def _patch_modules(qa_client, headers: dict, club_id: str, payload: dict):
    return qa_client.patch(
        f"/api/super-admin/clubs/{club_id}/modules",
        headers=headers,
        json=payload,
    )


def _platform_club(club_id: str) -> dict:
    client = MongoClient(
        os.environ["SAAS_MONGO_URL"],
        serverSelectionTimeoutMS=5000,
    )
    try:
        return client[os.environ["SAAS_PLATFORM_DB"]].clubs.find_one(
            {"_id": club_id},
            {"_id": 0, **{key: 1 for key in MODULE_KEYS}},
        ) or {}
    finally:
        client.close()


def test_super_admin_can_update_all_three_module_switches(
    qa_client, qa_super_admin_headers, two_qa_tenants
):
    """The real Super Admin endpoint must update all module flags independently."""
    club_id = two_qa_tenants["a"]["club"]["club_id"]

    for payload in (
        _payload(False, True, True),
        _payload(True, False, True),
        _payload(True, True, False),
        _payload(False, False, False),
        _payload(True, True, True),
    ):
        response = _patch_modules(
            qa_client, qa_super_admin_headers, club_id, payload
        )
        assert response.status_code == 200, (
            f"Module update failed: {response.status_code} {response.text[:1000]}"
        )
        body = response.json()
        assert body.get("ok") is True
        assert body.get("club_id") == club_id
        assert body.get("modules") == _expected_modules(payload)


@pytest.mark.parametrize(
    "bookings,memberships,credit",
    [
        (False, False, False),
        (False, False, True),
        (False, True, False),
        (False, True, True),
        (True, False, False),
        (True, False, True),
        (True, True, False),
        (True, True, True),
    ],
)
def test_all_eight_module_access_combinations_are_supported(
    qa_client, qa_super_admin_headers, two_qa_tenants,
    bookings, memberships, credit,
):
    """Every combination of the three independent switches must be persisted."""
    club_id = two_qa_tenants["a"]["club"]["club_id"]
    payload = _payload(bookings, memberships, credit)

    response = _patch_modules(
        qa_client, qa_super_admin_headers, club_id, payload
    )

    assert response.status_code == 200, (
        f"Combination {payload} rejected: "
        f"{response.status_code} {response.text[:1000]}"
    )
    assert response.json().get("modules") == _expected_modules(payload)

    stored = _platform_club(club_id)
    assert {key: stored.get(key, True) for key in MODULE_KEYS} == payload


def test_partial_module_update_preserves_other_switches(
    qa_client, qa_super_admin_headers, two_qa_tenants
):
    """Updating one supplied field must not reset the other two module flags."""
    club_id = two_qa_tenants["a"]["club"]["club_id"]
    initial = _payload(False, True, False)

    first = _patch_modules(
        qa_client, qa_super_admin_headers, club_id, initial
    )
    assert first.status_code == 200, first.text[:1000]

    second = _patch_modules(
        qa_client,
        qa_super_admin_headers,
        club_id,
        {"memberships_enabled": False},
    )
    assert second.status_code == 200, second.text[:1000]
    assert second.json().get("modules") == {
        "bookings": False,
        "memberships": False,
        "credit_management": False,
    }

    stored = _platform_club(club_id)
    assert {key: stored.get(key, True) for key in MODULE_KEYS} == {
        "bookings_enabled": False,
        "memberships_enabled": False,
        "credit_management_enabled": False,
    }


def test_module_update_is_isolated_to_target_tenant(
    qa_client, qa_super_admin_headers, two_qa_tenants
):
    """Changing Tenant A's flags must not mutate Tenant B's platform record."""
    club_a = two_qa_tenants["a"]["club"]["club_id"]
    club_b = two_qa_tenants["b"]["club"]["club_id"]
    before_b = _platform_club(club_b)

    payload = _payload(False, False, True)
    response = _patch_modules(
        qa_client, qa_super_admin_headers, club_a, payload
    )

    assert response.status_code == 200, response.text[:1000]
    after_a = _platform_club(club_a)
    after_b = _platform_club(club_b)

    assert {key: after_a.get(key, True) for key in MODULE_KEYS} == payload
    assert {key: after_b.get(key, True) for key in MODULE_KEYS} == {
        key: before_b.get(key, True) for key in MODULE_KEYS
    }


def test_tenant_admin_cannot_change_module_access(
    qa_client, two_qa_tenants
):
    """A club owner token must not authorize platform-level module changes."""
    tenant = two_qa_tenants["a"]
    club_id = tenant["club"]["club_id"]

    response = _patch_modules(
        qa_client,
        tenant["headers"],
        club_id,
        _payload(False, False, False),
    )

    assert response.status_code == 403, (
        "Tenant admin unexpectedly changed Super Admin module access: "
        f"{response.status_code} {response.text[:1000]}"
    )


def test_missing_auth_cannot_change_module_access(
    qa_client, two_qa_tenants
):
    """The module-management endpoint must reject unauthenticated requests."""
    club_id = two_qa_tenants["a"]["club"]["club_id"]

    response = _patch_modules(
        qa_client, {}, club_id, _payload(False, False, False)
    )

    assert response.status_code == 401, (
        "Unauthenticated module update was not rejected: "
        f"{response.status_code} {response.text[:1000]}"
    )


def test_module_update_returns_not_found_for_unknown_club(
    qa_client, qa_super_admin_headers
):
    """A valid platform admin cannot update a club ID that does not exist."""
    unknown_id = f"qa-missing-{uuid.uuid4().hex}"

    response = _patch_modules(
        qa_client,
        qa_super_admin_headers,
        unknown_id,
        _payload(False, False, False),
    )

    assert response.status_code == 404, (
        f"Unknown club returned {response.status_code}: {response.text[:1000]}"
    )


def test_module_update_rejects_empty_payload(
    qa_client, qa_super_admin_headers, two_qa_tenants
):
    """At least one explicit module flag must be supplied."""
    club_id = two_qa_tenants["a"]["club"]["club_id"]

    response = _patch_modules(
        qa_client, qa_super_admin_headers, club_id, {}
    )

    assert response.status_code == 400, (
        f"Empty module update returned {response.status_code}: "
        f"{response.text[:1000]}"
    )
