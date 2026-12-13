
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))


def _require_qa_environment() -> None:
    # Fail closed. Running pytest directly without the QA launcher is blocked.
    required = {
        "SAAS_QA_MODE": "1",
        "SAAS_PLATFORM_DB": "cueops_qa_platform",
        "SAAS_QA_CLUSTER_CONFIRMATION": "I_CREATED_A_SEPARATE_QA_CLUSTER",
    }
    for key, expected in required.items():
        if os.getenv(key) != expected:
            raise pytest.UsageError(
                f"QA safety stop: {key} must equal {expected!r}. "
                "Run qa\\run_functional.ps1 after configuring backend\\.env.saas.qa."
            )
    uri = os.getenv("SAAS_MONGO_URL", "")
    if not uri or any(x in uri for x in ("YOUR_QA_CLUSTER_HOST", "QA_USER", "REPLACE")):
        raise pytest.UsageError("QA safety stop: SAAS_MONGO_URL is not configured.")
    if not os.getenv("SAAS_QA_SUPER_ADMIN_EMAIL") or not os.getenv("SAAS_QA_SUPER_ADMIN_PASSWORD"):
        raise pytest.UsageError("Set the QA Super Admin email and password in backend\\.env.saas.qa.")


_require_qa_environment()


@pytest.fixture(scope="session")
def qa_client():
    # Import only after the safety gate has validated the QA environment.
    from fastapi.testclient import TestClient
    from saas_app import app

    with TestClient(app) as client:
        yield client


# Function scope: obtain a fresh Super Admin token for each test.
# This prevents the 30-minute JWT from expiring during a long QA suite.
@pytest.fixture
def qa_super_admin_headers(qa_client):
    response = qa_client.post(
        "/api/auth/super-admin/login",
        json={
            "email": os.environ["SAAS_QA_SUPER_ADMIN_EMAIL"],
            "password": os.environ["SAAS_QA_SUPER_ADMIN_PASSWORD"],
        },
    )
    assert response.status_code == 200, (
        "QA Super Admin login failed. Create it with "
        "qa\\bootstrap_qa_super_admin.ps1. Response: " + response.text[:1000]
    )
    token = response.json().get("access_token")
    assert token, "Super Admin login response did not contain access_token."
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def two_qa_tenants(qa_client, qa_super_admin_headers):
    """Create two disposable tenants through the real Super Admin API and delete them after the test."""
    import uuid

    suffix = uuid.uuid4().hex[:10]
    created = []

    def create_tenant(label: str):
        email = f"qa-{label.lower()}-{suffix}@example.com"
        password = f"QA!Pass{suffix}9"
        response = qa_client.post(
            "/api/super-admin/clubs",
            headers=qa_super_admin_headers,
            json={
                "club_name": f"QA {label} {suffix}",
                "owner_name": f"QA Owner {label}",
                "owner_email": email,
                "owner_password": password,
                "access_type": "trial",
                "trial_days": 14,
                "bookings_enabled": True,
                "memberships_enabled": True,
                "credit_management_enabled": True,
                "timezone": "Asia/Kolkata",
            },
        )
        assert response.status_code == 201, (
            f"Could not provision disposable QA tenant {label}: "
            f"{response.status_code} {response.text[:1200]}"
        )
        club = response.json()
        created.append(club)
        login = qa_client.post(
            "/api/auth/club-login",
            json={
                "email": email,
                "password": password,
                "club_code": club["club_code"],
                "device_name": "CueOps automated QA",
            },
        )
        assert login.status_code == 200, (
            f"QA tenant {label} login failed: {login.status_code} {login.text[:1000]}"
        )
        token = login.json()["access_token"]
        return {
            "club": club,
            "email": email,
            "password": password,
            "headers": {"Authorization": f"Bearer {token}"},
            "user": login.json()["user"],
        }

    try:
        tenants = {"a": create_tenant("A"), "b": create_tenant("B")}
        yield tenants
    finally:
        # Cleanup is performed through the app's own Super Admin deletion endpoint.
        # This drops only the generated tenant DB and removes its QA registry records.
        for item in reversed(created):
            cleanup = qa_client.delete(
                f"/api/super-admin/clubs/{item['club_id']}",
                headers=qa_super_admin_headers,
            )
            assert cleanup.status_code in (200, 404), (
                f"QA tenant cleanup failed for {item['club_id']}: "
                f"{cleanup.status_code} {cleanup.text[:1000]}. "
                "Do not rerun until this tenant is inspected and cleaned up."
            )
            # The current production delete endpoint does not remove device-session
            # records. Clean only the generated QA club's sessions in the QA platform DB.
            from pymongo import MongoClient
            cleanup_client = MongoClient(
                os.environ["SAAS_MONGO_URL"],
                serverSelectionTimeoutMS=5000,
            )
            try:
                cleanup_client[os.environ["SAAS_PLATFORM_DB"]].device_sessions.delete_many(
                    {"club_id": item["club_id"]}
                )
            finally:
                cleanup_client.close()
