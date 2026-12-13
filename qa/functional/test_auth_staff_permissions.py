from __future__ import annotations

import uuid

import pytest


def _club_login(client, tenant, email, password):
    response = client.post(
        "/api/auth/club-login",
        json={
            "email": email,
            "password": password,
            "club_code": tenant["club"]["club_code"],
            "device_name": "CueOps Phase 2 QA",
        },
    )
    return response


def _create_staff(client, tenant, *, permissions=None):
    suffix = uuid.uuid4().hex[:10]
    email = f"qa-staff-{suffix}@example.com"
    password = f"QA!StaffPass{suffix}9"

    payload = {
        "name": f"QA Staff {suffix}",
        "email": email,
        "password": password,
        "role": "staff",
    }
    if permissions is not None:
        payload["permissions"] = permissions

    response = client.post(
        "/api/users",
        headers=tenant["headers"],
        json=payload,
    )
    assert response.status_code == 200, (
        f"Could not create QA staff user: "
        f"{response.status_code} {response.text[:1000]}"
    )
    return {
        "id": response.json()["id"],
        "email": email,
        "password": password,
    }


def test_club_admin_login_and_invalid_credentials(qa_client, two_qa_tenants):
    """SaaS owner login accepts valid credentials and rejects invalid ones."""
    tenant = two_qa_tenants["a"]

    valid = _club_login(
        qa_client, tenant, tenant["email"], tenant["password"]
    )
    assert valid.status_code == 200, valid.text[:1000]
    assert valid.json().get("access_token")

    invalid_password = _club_login(
        qa_client, tenant, tenant["email"], "DefinitelyWrong!123"
    )
    assert invalid_password.status_code == 401, invalid_password.text[:1000]

    invalid_email = _club_login(
        qa_client, tenant, "missing-qa-user@example.com", "DefinitelyWrong!123"
    )
    assert invalid_email.status_code == 401, invalid_email.text[:1000]


def test_staff_login_defaults_and_admin_only_routes(qa_client, two_qa_tenants):
    """New staff receive view-only defaults and cannot access admin user management."""
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)

    login = _club_login(qa_client, tenant, staff["email"], staff["password"])
    assert login.status_code == 200, login.text[:1000]
    body = login.json()
    assert body.get("access_token")

    staff_headers = {"Authorization": f"Bearer {body['access_token']}"}

    me = qa_client.get("/api/auth/me", headers=staff_headers)
    assert me.status_code == 200, me.text[:1000]
    permissions = me.json().get("permissions") or {}

    # View permissions are enabled by default, while action permissions are off.
    assert permissions.get("view_dashboard") is True
    assert permissions.get("view_tables") is True
    assert permissions.get("view_sessions") is True
    assert permissions.get("tables_create") is False
    assert permissions.get("tables_edit") is False
    assert permissions.get("sessions_start") is False
    assert permissions.get("sessions_end") is False
    assert permissions.get("view_staff") is False

    users = qa_client.get("/api/users", headers=staff_headers)
    assert users.status_code == 403, (
        "Staff unexpectedly accessed the admin-only user list: "
        f"{users.status_code} {users.text[:1000]}"
    )


def test_admin_can_update_staff_permissions_and_parent_module_blocks_actions(
    qa_client, two_qa_tenants
):
    """Admin permission updates persist; disabling a parent view blocks child actions."""
    tenant = two_qa_tenants["a"]
    staff = _create_staff(qa_client, tenant)

    # Enable a single table action while keeping the parent module visible.
    update = qa_client.put(
        f"/api/users/{staff['id']}/permissions",
        headers=tenant["headers"],
        json={
            "permissions": {
                "view_tables": True,
                "tables_create": True,
                "tables_edit": False,
                "tables_delete": False,
            }
        },
    )
    assert update.status_code == 200, update.text[:1000]
    assert update.json()["permissions"].get("tables_create") is True

    login = _club_login(qa_client, tenant, staff["email"], staff["password"])
    assert login.status_code == 200, login.text[:1000]
    staff_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    me = qa_client.get("/api/auth/me", headers=staff_headers)
    assert me.status_code == 200, me.text[:1000]
    assert me.json()["permissions"].get("tables_create") is True

    # Explicitly disabling the parent view must override child action grants.
    disable_parent = qa_client.put(
        f"/api/users/{staff['id']}/permissions",
        headers=tenant["headers"],
        json={
            "permissions": {
                "view_tables": False,
                "tables_create": True,
                "tables_edit": True,
                "tables_delete": True,
            }
        },
    )
    assert disable_parent.status_code == 200, disable_parent.text[:1000]
    final_login = _club_login(qa_client, tenant, staff["email"], staff["password"])
    assert final_login.status_code == 200, final_login.text[:1000]
    final_headers = {
        "Authorization": f"Bearer {final_login.json()['access_token']}"
    }
    final_me = qa_client.get("/api/auth/me", headers=final_headers)
    assert final_me.status_code == 200, final_me.text[:1000]
    final_permissions = final_me.json()["permissions"]
    assert final_permissions.get("view_tables") is False
    assert final_permissions.get("tables_create") is False
    assert final_permissions.get("tables_edit") is False
    assert final_permissions.get("tables_delete") is False


def test_auth_me_rejects_missing_and_invalid_tokens(qa_client, two_qa_tenants):
    """Protected identity endpoint rejects requests without a valid bearer token."""
    missing = qa_client.get("/api/auth/me")
    assert missing.status_code == 401, missing.text[:1000]

    malformed = qa_client.get(
        "/api/auth/me",
        headers={"Authorization": "Bearer not-a-valid-token"},
    )
    assert malformed.status_code == 401, malformed.text[:1000]

    tenant = two_qa_tenants["a"]
    expired_or_invalid = qa_client.get(
        "/api/auth/me",
        headers={"Authorization": "Bearer invalid.qa.token"},
    )
    assert expired_or_invalid.status_code == 401, expired_or_invalid.text[:1000]
