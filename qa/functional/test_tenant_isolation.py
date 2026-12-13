from __future__ import annotations

import uuid


def test_two_clubs_are_provisioned_into_different_databases(qa_client, two_qa_tenants):
    a = two_qa_tenants["a"]
    b = two_qa_tenants["b"]

    a_me = qa_client.get("/api/club/me", headers=a["headers"])
    b_me = qa_client.get("/api/club/me", headers=b["headers"])

    assert a_me.status_code == 200, a_me.text
    assert b_me.status_code == 200, b_me.text

    a_data = a_me.json()
    b_data = b_me.json()

    assert a_data["club_id"] == a["club"]["club_id"]
    assert b_data["club_id"] == b["club"]["club_id"]
    assert a_data["database_name"] == a["club"]["database_name"]
    assert b_data["database_name"] == b["club"]["database_name"]
    assert a_data["database_name"] != b_data["database_name"]
    assert a_data["club_id"] != b_data["club_id"]


def test_table_data_is_invisible_across_tenants(qa_client, two_qa_tenants):
    a = two_qa_tenants["a"]
    b = two_qa_tenants["b"]
    shared_table_number = f"QA-ISOLATION-{uuid.uuid4().hex[:8]}"

    # Create the same table number independently in each tenant. This should
    # succeed because uniqueness is scoped to each tenant database.
    body_a = {
        "table_number": shared_table_number,
        "table_name": "QA Tenant A Table",
        "table_size": "large",
        "supported_games": ["snooker"],
        "hourly_rate": 100,
        "status": "available",
    }
    body_b = {**body_a, "table_name": "QA Tenant B Table"}

    create_a = qa_client.post("/api/tables", headers=a["headers"], json=body_a)
    assert create_a.status_code == 200, create_a.text

    b_before = qa_client.get("/api/tables", headers=b["headers"])
    assert b_before.status_code == 200, b_before.text
    assert all(row.get("table_number") != shared_table_number for row in b_before.json()), (
        "Tenant B can see a table created by Tenant A."
    )

    create_b = qa_client.post("/api/tables", headers=b["headers"], json=body_b)
    assert create_b.status_code == 200, (
        "Tenant B could not create an identical table number independently: "
        + create_b.text
    )

    tables_a = qa_client.get("/api/tables", headers=a["headers"])
    tables_b = qa_client.get("/api/tables", headers=b["headers"])
    assert tables_a.status_code == 200, tables_a.text
    assert tables_b.status_code == 200, tables_b.text

    a_matches = [x for x in tables_a.json() if x.get("table_number") == shared_table_number]
    b_matches = [x for x in tables_b.json() if x.get("table_number") == shared_table_number]
    assert len(a_matches) == 1
    assert len(b_matches) == 1
    assert a_matches[0]["table_name"] == "QA Tenant A Table"
    assert b_matches[0]["table_name"] == "QA Tenant B Table"
    assert a_matches[0]["id"] != b_matches[0]["id"]


def test_token_cannot_switch_to_another_tenants_database(qa_client, two_qa_tenants):
    from saas_core.security import create_access_token

    a = two_qa_tenants["a"]
    b = two_qa_tenants["b"]
    from saas_app import app

    # Sign a token with Tenant A's user ID but Tenant B's club ID. A correctly
    # isolated Tenant B database must not contain Tenant A's user record.
    forged_cross_tenant_token = create_access_token(
        user_id=a["user"]["id"],
        club_id=b["club"]["club_id"],
        role="club_admin",
        settings=app.state.saas_settings,
        session_id=None,
    )
    response = qa_client.get(
        "/api/club/me",
        headers={"Authorization": f"Bearer {forged_cross_tenant_token}"},
    )
    assert response.status_code == 401, (
        "Cross-tenant identity was unexpectedly accepted: "
        f"{response.status_code} {response.text[:1000]}"
    )
