import os
import allure
import pytest
from playwright.sync_api import expect


SUPER_ADMIN_URL = os.getenv("CUEOPS_SUPER_ADMIN_URL", "http://127.0.0.1:3001/")


@pytest.mark.browser
@allure.feature("Super Admin frontend")
@allure.story("Platform administrator login screen renders")
def test_super_admin_login_screen(page):
    page_errors = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))

    page.goto(SUPER_ADMIN_URL, wait_until="domcontentloaded")
    expect(page.get_by_role("heading", name="Welcome back.")).to_be_visible()
    expect(page.locator("form.login-form")).to_be_visible()
    expect(page.locator('form.login-form input[type="email"]')).to_be_visible()
    expect(page.locator('form.login-form input[type="password"]')).to_be_visible()
    expect(page.get_by_role("button", name="Sign in securely")).to_be_visible()

    assert not page_errors, "Uncaught browser JavaScript errors: " + " | ".join(page_errors)
