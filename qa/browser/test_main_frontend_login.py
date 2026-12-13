import os
import allure
import pytest
from playwright.sync_api import expect


FRONTEND_URL = os.getenv("CUEOPS_FRONTEND_URL", "http://127.0.0.1:3000/login")


@pytest.mark.browser
@allure.feature("Main frontend")
@allure.story("Club login screen renders and password visibility works")
def test_main_frontend_login_screen(page):
    page_errors = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))

    page.goto(FRONTEND_URL, wait_until="domcontentloaded")
    expect(page.get_by_test_id("login-form")).to_be_visible()
    expect(page.get_by_role("heading", name="Sign in to your club")).to_be_visible()
    expect(page.get_by_test_id("login-email")).to_be_visible()
    expect(page.get_by_test_id("login-club-code")).to_be_visible()

    password = page.get_by_test_id("login-password")
    expect(password).to_have_attribute("type", "password")
    page.get_by_test_id("toggle-password-visibility").click()
    expect(password).to_have_attribute("type", "text")
    page.get_by_test_id("toggle-password-visibility").click()
    expect(password).to_have_attribute("type", "password")

    assert not page_errors, "Uncaught browser JavaScript errors: " + " | ".join(page_errors)
