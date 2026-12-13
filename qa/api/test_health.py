import os
import requests
import allure
import pytest


API_BASE = os.getenv("CUEOPS_API_URL", "http://127.0.0.1:8010").rstrip("/")


@pytest.mark.api
@allure.feature("API health")
@allure.story("QA backend is reachable and connected to its database")
def test_qa_backend_health():
    response = requests.get(f"{API_BASE}/health", timeout=15)
    assert response.status_code == 200, response.text[:1000]
    payload = response.json()
    assert payload.get("ok") is True
    assert payload.get("service") == "cueops-saas-api"
    assert payload.get("database") == "connected"
