from __future__ import annotations

import os
import re
import uuid
from urllib.parse import urlparse

import allure
import pytest
import requests
from playwright.sync_api import Page, expect


API_URL = os.getenv("CUEOPS_API_URL", "http://127.0.0.1:8010").rstrip("/")
FRONTEND_URL = os.getenv("CUEOPS_FRONTEND_URL", "http://127.0.0.1:3000/login").rstrip("/")
SUPER_ADMIN_URL = os.getenv("CUEOPS_SUPER_ADMIN_URL", "http://127.0.0.1:3001/").rstrip("/")


def _require_qa_environment() -> None:
    """Fail closed unless this suite is explicitly pointed at the isolated QA stack."""
    required = {
        "SAAS_QA_MODE": "1",
        "SAAS_PLATFORM_DB": "cueops_qa_platform",
        "SAAS_QA_CLUSTER_CONFIRMATION": "I_CREATED_A_SEPARATE_QA_CLUSTER",
    }
    for key, expected in required.items():
        if os.getenv(key) != expected:
            raise pytest.UsageError(
                f"Phase 7 safety stop: {key} must equal {expected!r}. "
                "Run qa\\run_browser_tests.ps1 after configuring backend\\.env.saas.qa."
            )

    mongo_url = os.getenv("SAAS_MONGO_URL", "")
    if not mongo_url or any(x in mongo_url for x in ("YOUR_QA_CLUSTER_HOST", "QA_USER", "REPLACE")):
        raise pytest.UsageError("Phase 7 safety stop: SAAS_MONGO_URL is not configured.")

    if not os.getenv("SAAS_QA_SUPER_ADMIN_EMAIL") or not os.getenv("SAAS_QA_SUPER_ADMIN_PASSWORD"):
        raise pytest.UsageError("Set the QA Super Admin email and password in backend\\.env.saas.qa.")

    # This suite provisions and removes disposable tenants. Never allow it to
    # target a remote or production API host.
    api_host = urlparse(API_URL).hostname
    if api_host not in {"127.0.0.1", "localhost"}:
        raise pytest.UsageError(
            "Phase 7 safety stop: CUEOPS_API_URL must point to local QA backend "
            "127.0.0.1 or localhost, not a deployed environment."
        )


_require_qa_environment()


@pytest.fixture(scope="session")
def qa_tenant_factory():
    """Create disposable QA tenants through the real Super Admin API; always clean them up."""
    api = requests.Session()
    created: list[dict] = []

    health = api.get(f"{API_URL}/health", timeout=10)
    assert health.status_code == 200, (
        f"QA backend health check failed: HTTP {health.status_code} {health.text[:500]}"
    )

    login = api.post(
        f"{API_URL}/api/auth/super-admin/login",
        json={
            "email": os.environ["SAAS_QA_SUPER_ADMIN_EMAIL"],
            "password": os.environ["SAAS_QA_SUPER_ADMIN_PASSWORD"],
        },
        timeout=20,
    )
    assert login.status_code == 200, (
        f"QA Super Admin API login failed: HTTP {login.status_code} {login.text[:800]}"
    )
    token = login.json().get("access_token")
    assert token, "QA Super Admin login response did not contain access_token."
    headers = {"Authorization": f"Bearer {token}"}

    def create(label: str, *, bookings: bool = True, memberships: bool = True,
               credit_management: bool = True) -> dict:
        suffix = uuid.uuid4().hex[:10]
        email = f"qa-browser-{label.lower().replace(' ', '-')}-{suffix}@example.com"
        password = f"QA!Browser{suffix}9"
        payload = {
            "club_name": f"QA Browser {label} {suffix}",
            "owner_name": f"QA Browser Owner {label}",
            "owner_email": email,
            "owner_password": password,
            "access_type": "trial",
            "trial_days": 14,
            "bookings_enabled": bookings,
            "memberships_enabled": memberships,
            "credit_management_enabled": credit_management,
            "timezone": "Asia/Kolkata",
        }
        response = api.post(
            f"{API_URL}/api/super-admin/clubs",
            headers=headers,
            json=payload,
            timeout=30,
        )
        assert response.status_code == 201, (
            f"Could not provision disposable Phase 7 tenant: "
            f"HTTP {response.status_code} {response.text[:1200]}"
        )
        club = response.json()
        club_id = club.get("club_id")
        club_code = club.get("club_code")
        assert club_id and club_code, (
            "Tenant provisioning response must contain club_id and club_code; "
            f"received keys: {sorted(club.keys())}"
        )
        record = {
            "club": club,
            "club_id": club_id,
            "club_code": club_code,
            "club_name": club.get("club_name", payload["club_name"]),
            "email": email,
            "password": password,
            "modules": {
                "bookings": bookings,
                "memberships": memberships,
                "credit_management": credit_management,
            },
        }
        created.append(record)
        return record

    yield create

    cleanup_errors = []
    for record in reversed(created):
        try:
            result = api.delete(
                f"{API_URL}/api/super-admin/clubs/{record['club_id']}",
                headers=headers,
                timeout=30,
            )
            if result.status_code not in (200, 404):
                cleanup_errors.append(
                    f"{record['club_id']}: HTTP {result.status_code} {result.text[:700]}"
                )
        except requests.RequestException as exc:
            cleanup_errors.append(f"{record['club_id']}: {exc}")
    api.close()
    if cleanup_errors:
        pytest.fail(
            "Phase 7 QA tenant cleanup failed. Inspect these disposable tenants "
            "before rerunning: " + " | ".join(cleanup_errors)
        )


@pytest.fixture(scope="session")
def qa_tenant(qa_tenant_factory):
    return qa_tenant_factory("Full Modules", bookings=True, memberships=True, credit_management=True)


@pytest.fixture(scope="session")
def qa_limited_tenant(qa_tenant_factory):
    return qa_tenant_factory("Restricted Modules", bookings=False, memberships=False, credit_management=False)


def _login_club(page: Page, tenant: dict, *, remember: bool = True) -> None:
    page.goto(FRONTEND_URL, wait_until="domcontentloaded")
    expect(page.get_by_test_id("login-form")).to_be_visible()
    page.get_by_test_id("login-email").fill(tenant["email"])
    page.get_by_test_id("login-club-code").fill(tenant["club_code"])
    page.get_by_test_id("login-password").fill(tenant["password"])
    remember_box = page.get_by_test_id("remember-me")
    if remember:
        if not remember_box.is_checked():
            remember_box.check()
    elif remember_box.is_checked():
        remember_box.uncheck()
    page.get_by_test_id("login-submit-btn").click()
    expect(page).to_have_url(re.compile(r"/dashboard/?$"), timeout=30_000)
    expect(page.get_by_test_id("sidebar")).to_be_visible(timeout=20_000)


def _login_super_admin(page: Page) -> None:
    page.goto(SUPER_ADMIN_URL, wait_until="domcontentloaded")
    expect(page.get_by_role("heading", name="Welcome back.")).to_be_visible()
    page.locator("form.login-form input[type='email']").fill(os.environ["SAAS_QA_SUPER_ADMIN_EMAIL"])
    page.locator("form.login-form input[type='password']").fill(os.environ["SAAS_QA_SUPER_ADMIN_PASSWORD"])
    page.get_by_role("button", name="Sign in securely").click()
    expect(page.get_by_role("heading", name="Club overview")).to_be_visible(timeout=30_000)


@pytest.fixture
def club_admin_page(page: Page, qa_tenant: dict):
    _login_club(page, qa_tenant)
    return page


@pytest.fixture
def super_admin_page(page: Page):
    _login_super_admin(page)
    return page


# ---------------------------------------------------------------------------
# Super Admin browser workflows
# ---------------------------------------------------------------------------

@pytest.mark.browser
@allure.feature("Phase 7 - Super Admin")
@allure.story("Super Admin can authenticate and navigate platform sections")
def test_phase7_super_admin_login_and_navigation(super_admin_page: Page):
    page = super_admin_page
    for label, heading in [
        ("Overview", "Club overview"),
        ("Clubs", "Club directory"),
        ("Trial management", "Trial management"),
        ("Create club", "Create a club"),
        ("Maintenance", "Global maintenance"),
    ]:
        page.locator(".nav-list button.nav-item").filter(has_text=label).click()
        expect(page.locator("h1").filter(has_text=heading)).to_be_visible(timeout=15_000)

@pytest.mark.browser
@allure.feature("Phase 7 - Super Admin")
@allure.story("Super Admin can locate a QA tenant and inspect its module access")
def test_phase7_super_admin_tenant_directory_and_module_access(super_admin_page: Page, qa_tenant: dict):
    page = super_admin_page
    page.locator(".nav-list button.nav-item").filter(has_text="Clubs").click()
    search = page.get_by_placeholder("Search club or owner…")
    expect(search).to_be_visible()
    search.fill(qa_tenant["club_name"])
    tenant_button = page.locator("button.club-name-button").filter(has_text=qa_tenant["club_name"])
    expect(tenant_button).to_be_visible(timeout=15_000)
    tenant_button.click()
    expect(page.get_by_role("heading", name=qa_tenant["club_name"])).to_be_visible()
    page.get_by_role("tab", name="Module access").click()
    expect(page.get_by_role("switch", name="Bookings enabled")).to_be_visible()
    expect(page.get_by_role("switch", name="Memberships enabled")).to_be_visible()
    expect(page.get_by_role("switch", name="Credit Management enabled")).to_be_visible()
    # Read-only inspection: this test deliberately does not change or save tenant settings.


@pytest.mark.browser
@allure.feature("Phase 7 - Super Admin")
@allure.story("Club creation form renders and enforces required fields")
def test_phase7_super_admin_create_club_form_validation(super_admin_page: Page):
    page = super_admin_page
    page.locator(".nav-list button.nav-item").filter(has_text="Create club").click()
    form = page.locator("form.create-club-layout")
    expect(form).to_be_visible()
    expect(form.get_by_placeholder("e.g. The Cue Lounge")).to_be_visible()
    expect(form.get_by_placeholder("Full name")).to_be_visible()
    expect(form.get_by_placeholder("owner@example.com")).to_be_visible()
    expect(form.get_by_placeholder("Enter temporary password")).to_be_visible()
    for field in ("input[placeholder='e.g. The Cue Lounge']", "input[placeholder='Full name']", "input[placeholder='owner@example.com']", "input[placeholder='Enter temporary password']"):
        expect(form.locator(field)).to_have_attribute("required", "")
    # No club is submitted or created by this UI validation test.


@pytest.mark.browser
@allure.feature("Phase 7 - Super Admin")
@allure.story("Super Admin logout returns to the login screen")
def test_phase7_super_admin_logout(super_admin_page: Page):
    page = super_admin_page
    page.get_by_role("button", name="Sign out").last.click()
    expect(page.get_by_role("heading", name="Welcome back.")).to_be_visible(timeout=15_000)
    token = page.evaluate("sessionStorage.getItem('cueops_platform_token')")
    assert token is None, "Super Admin token remained in sessionStorage after logout."


# ---------------------------------------------------------------------------
# Club Admin authentication, navigation and module workflows
# ---------------------------------------------------------------------------

@pytest.mark.browser
@allure.feature("Phase 7 - Club Admin")
@allure.story("Club Admin can authenticate and dashboard renders")
def test_phase7_club_admin_login_and_dashboard(club_admin_page: Page):
    page = club_admin_page
    expect(page.get_by_test_id("dashboard-page")).to_be_visible()
    expect(page.get_by_test_id("nav-dashboard")).to_be_visible()
    expect(page.get_by_test_id("logout-btn")).to_be_visible()


@pytest.mark.browser
@allure.feature("Phase 7 - Authentication")
@allure.story("Remember me stores the club token persistently")
def test_phase7_remember_me_uses_local_storage(page: Page, qa_tenant: dict):
    _login_club(page, qa_tenant, remember=True)
    stored = page.evaluate("localStorage.getItem('snk_token')")
    session = page.evaluate("sessionStorage.getItem('snk_token')")
    assert stored, "Remember me was selected but localStorage has no snk_token."
    assert session is None, "Persistent login unexpectedly also stored a session token."


@pytest.mark.browser
@allure.feature("Phase 7 - Authentication")
@allure.story("Unselected remember me stores the club token for this browser session only")
def test_phase7_session_only_login_uses_session_storage(page: Page, qa_tenant: dict):
    _login_club(page, qa_tenant, remember=False)
    stored = page.evaluate("localStorage.getItem('snk_token')")
    session = page.evaluate("sessionStorage.getItem('snk_token')")
    assert stored is None, "Remember me was unchecked but localStorage contains snk_token."
    assert session, "Remember me was unchecked but sessionStorage has no snk_token."


MAIN_MODULES = [
    pytest.param("nav-dashboard", '[data-testid="dashboard-page"]', id="dashboard"),
    pytest.param("nav-tables", '[data-testid="tables-page"]', id="tables"),
    pytest.param("nav-bookings", "text=Bookings Overview", id="bookings-overview"),
    pytest.param("nav-membership", "text=Membership Dashboard", id="membership-overview"),
    pytest.param("nav-sessions", '[data-testid="sessions-page"]', id="sessions"),
    pytest.param("nav-snacks", '[data-testid="snacks-page"]', id="snacks"),
    pytest.param("nav-food orders", '[data-testid="food-orders-page"]', id="food-orders"),
    pytest.param("nav-expenses", '[data-testid="expenses-page"]', id="expenses"),
    pytest.param("nav-credit management", '[data-testid="credit-overview"]', id="credit-management"),
    pytest.param("nav-reports", '[data-testid="reports-page"]', id="reports"),
    pytest.param("nav-staff", '[data-testid="staff-page"]', id="staff"),
    pytest.param("nav-settings", "text=Timer Alerts", id="settings"),
]


@pytest.mark.browser
@allure.feature("Phase 7 - Club Admin modules")
@allure.story("Primary module navigation renders its actual page")
@pytest.mark.parametrize("nav_test_id, expected_selector", MAIN_MODULES)
def test_phase7_primary_module_navigation(club_admin_page: Page, nav_test_id: str, expected_selector: str):
    page = club_admin_page
    page_errors: list[str] = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    page.get_by_test_id(nav_test_id).click()
    expect(page.locator(expected_selector).first).to_be_visible(timeout=25_000)
    assert not page_errors, "Uncaught JavaScript errors: " + " | ".join(page_errors)


NESTED_MODULE_ROUTES = [
    pytest.param("/memberships/packages", "text=Membership Packages", id="membership-packages"),
    pytest.param("/memberships/members", "text=Members", id="membership-members"),
    pytest.param("/bookings/bookings", '[data-testid="ps5-bookings-page"]', id="booking-form"),
    pytest.param("/bookings/reservations", "text=Reservations", id="booking-reservations"),
    pytest.param("/credit/customers", '[data-testid="credit-customers"]', id="credit-customers"),
    pytest.param("/settings/game-management", "text=Game Management", id="game-management"),
]


@pytest.mark.browser
@allure.feature("Phase 7 - Nested module workflows")
@allure.story("Nested module routes render under an authenticated Club Admin")
@pytest.mark.parametrize("route, expected_selector", NESTED_MODULE_ROUTES)
def test_phase7_nested_module_routes(club_admin_page: Page, route: str, expected_selector: str):
    page = club_admin_page
    page.goto(f"{FRONTEND_URL.split('/login')[0]}{route}", wait_until="domcontentloaded")
    expect(page.locator(expected_selector).first).to_be_visible(timeout=25_000)


@pytest.mark.browser
@allure.feature("Phase 7 - Module access")
@allure.story("Disabled modules disappear from navigation and direct routes redirect")
def test_phase7_disabled_modules_are_hidden_and_blocked(page: Page, qa_limited_tenant: dict):
    _login_club(page, qa_limited_tenant)
    for test_id in ("nav-bookings", "nav-membership", "nav-credit management"):
        assert page.get_by_test_id(test_id).count() == 0, (
            f"Disabled module navigation item {test_id!r} is still visible."
        )

    base = FRONTEND_URL.split("/login")[0]
    for route in ("/bookings", "/memberships", "/credit"):
        page.goto(f"{base}{route}", wait_until="domcontentloaded")
        expect(page).to_have_url(re.compile(r"/dashboard/?$"), timeout=20_000)
        expect(page.get_by_test_id("dashboard-page")).to_be_visible()


@pytest.mark.browser
@allure.feature("Phase 7 - Tables and Sessions")
@allure.story("Table creation form opens with required fields without writing data")
def test_phase7_table_creation_form_opens(club_admin_page: Page):
    page = club_admin_page
    page.get_by_test_id("nav-tables").click()
    expect(page.get_by_test_id("tables-page")).to_be_visible()
    page.get_by_test_id("add-table-btn").click()
    form = page.get_by_test_id("table-form")
    expect(form).to_be_visible()
    expect(page.get_by_test_id("form-table-number")).to_be_visible()
    expect(page.get_by_test_id("form-table-name")).to_be_visible()
    expect(page.get_by_test_id("form-table-type")).to_be_visible()
    page.get_by_test_id("modal-close").click()
    expect(form).to_be_hidden()


@pytest.mark.browser
@allure.feature("Phase 7 - Staff and Permissions")
@allure.story("Staff creation form opens with role and credential fields")
def test_phase7_staff_creation_form_opens(club_admin_page: Page):
    page = club_admin_page
    page.get_by_test_id("nav-staff").click()
    expect(page.get_by_test_id("staff-page")).to_be_visible()
    page.get_by_test_id("add-user-btn").click()
    form = page.get_by_test_id("user-form")
    expect(form).to_be_visible()
    for test_id in ("form-name", "form-email", "form-password", "form-role"):
        expect(page.get_by_test_id(test_id)).to_be_visible()
    # Deliberately do not submit a new staff account in this UI-only test.


@pytest.mark.browser
@allure.feature("Phase 7 - Snacks and Inventory")
@allure.story("Snack creation form opens and exposes its required fields")
def test_phase7_snack_creation_form_opens(club_admin_page: Page):
    page = club_admin_page
    page.get_by_test_id("nav-snacks").click()
    expect(page.get_by_test_id("snacks-page")).to_be_visible()
    page.get_by_test_id("add-snack-btn").click()
    form = page.get_by_test_id("snack-form")
    expect(form).to_be_visible()
    expect(page.get_by_test_id("form-name")).to_be_visible()
    expect(page.get_by_test_id("form-price")).to_be_visible()
    expect(page.get_by_test_id("form-stock_quantity")).to_be_visible()


@pytest.mark.browser
@allure.feature("Phase 7 - PS5 and Bookings")
@allure.story("Booking form exposes game, customer, date, duration and station fields")
def test_phase7_booking_form_controls(club_admin_page: Page):
    page = club_admin_page
    base = FRONTEND_URL.split("/login")[0]
    page.goto(f"{base}/bookings/bookings", wait_until="domcontentloaded")
    form = page.locator("#new-booking-form")
    expect(form).to_be_visible(timeout=25_000)
    expect(form.get_by_placeholder("Customer name")).to_be_visible()
    expect(form.get_by_placeholder("10-digit mobile number")).to_be_visible()
    expect(form.get_by_label("Game")).to_be_visible()
    expect(form.get_by_label("Duration")).to_be_visible()
    expect(form.get_by_label("Station selection")).to_be_visible()


@pytest.mark.browser
@allure.feature("Phase 7 - Food Orders")
@allure.story("Food Orders add-food workflow opens without submitting a sale")
def test_phase7_food_order_add_food_dialog_opens(club_admin_page: Page):
    page = club_admin_page
    page.get_by_test_id("nav-food orders").click()
    expect(page.get_by_test_id("food-orders-page")).to_be_visible()
    page.get_by_role("button", name="Add Food").click()
    # AddFoodModal is a custom overlay (not an ARIA dialog); assert its real controls.
    expect(page.get_by_text("Quick Sale")).to_be_visible(timeout=10_000)
    expect(page.get_by_placeholder("Walk-in customer")).to_be_visible()
    expect(page.get_by_placeholder("Search food & drinks...")).to_be_visible()


@pytest.mark.browser
@allure.feature("Phase 7 - Reports")
@allure.story("Revenue report filters and export controls render")
def test_phase7_reports_filters_and_exports(club_admin_page: Page):
    page = club_admin_page
    base = FRONTEND_URL.split("/login")[0]

    # The CSV export belongs to RevenueTab, not the Reports Overview page.
    # Reports.jsx selects the active report from the second URL path segment.
    page.goto(f"{base}/reports/revenue", wait_until="domcontentloaded")

    expect(page.get_by_test_id("reports-page")).to_be_visible()
    expect(page.locator('[data-testid^="period-"]').first).to_be_visible()
    expect(page.get_by_test_id("export-rev-csv")).to_be_visible(timeout=25_000)


@pytest.mark.browser
@allure.feature("Phase 7 - Credit Management")
@allure.story("Customer credit search is available")
def test_phase7_credit_customer_search(club_admin_page: Page):
    page = club_admin_page
    base = FRONTEND_URL.split("/login")[0]
    page.goto(f"{base}/credit/customers", wait_until="domcontentloaded")
    expect(page.get_by_test_id("credit-customers")).to_be_visible()
    search = page.get_by_placeholder("Search by customer name, mobile or customer ID...")
    expect(search).to_be_visible()
    search.fill("phase7-no-match")
    expect(search).to_have_value("phase7-no-match")


@pytest.mark.browser
@allure.feature("Phase 7 - Responsive UI")
@allure.story("Mobile navigation opens, navigates and closes")
def test_phase7_mobile_navigation(club_admin_page: Page):
    page = club_admin_page
    page.set_viewport_size({"width": 390, "height": 844})
    menu = page.get_by_test_id("mobile-menu")
    expect(menu).to_be_visible()
    menu.click()
    expect(page.get_by_test_id("mobile-menu-overlay")).to_be_visible()
    page.get_by_test_id("nav-tables").click()
    expect(page.get_by_test_id("tables-page")).to_be_visible()
    expect(page.get_by_test_id("mobile-menu-overlay")).to_have_count(0)


@pytest.mark.browser
@allure.feature("Phase 7 - Authentication")
@allure.story("Club Admin logout clears credentials and returns to login")
def test_phase7_club_admin_logout(club_admin_page: Page):
    page = club_admin_page
    page.get_by_test_id("logout-btn").click()
    expect(page.get_by_test_id("login-form")).to_be_visible(timeout=20_000)
    local_token = page.evaluate("localStorage.getItem('snk_token')")
    session_token = page.evaluate("sessionStorage.getItem('snk_token')")
    assert local_token is None and session_token is None, "Club token remained after logout."
