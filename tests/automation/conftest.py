import hashlib
import json
import os
import subprocess
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

import pytest
from appium import webdriver as appium_webdriver
from appium.options.android import UiAutomator2Options
from selenium import webdriver as selenium_webdriver

ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS = Path(os.environ.get("QA_ARTIFACT_DIR", ROOT / "artifacts" / "qa"))


@pytest.fixture(scope="session")
def web_app():
    url = os.environ.get("SUPABASE_URL", "").strip()
    key = os.environ.get("SUPABASE_ANON_KEY", "").strip()
    if not url or not key:
        pytest.skip("[BLOCKED] An isolated Supabase URL and publishable key are required.")
    if not os.environ.get("SUPABASE_TEST_EMAIL") or not os.environ.get("SUPABASE_TEST_PASSWORD"):
        pytest.skip("[BLOCKED] Dedicated Supabase test-account credentials are unavailable.")

    env = os.environ.copy()
    env["VITE_SUPABASE_URL"] = url
    env["VITE_SUPABASE_PUBLISHABLE_KEY"] = key
    command = ["npm", "-w", "@nutryza/web", "run", "dev", "--", "--host", "127.0.0.1", "--port", "4177", "--strictPort"]
    if os.name == "nt":
        command = ["cmd", "/c", " ".join(command)]
    server = subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    app_url = "http://127.0.0.1:4177"
    deadline = time.monotonic() + 60
    try:
        while time.monotonic() < deadline:
            if server.poll() is not None:
                raise RuntimeError(f"Vite exited with code {server.returncode}.")
            try:
                with urlopen(app_url, timeout=1) as response:
                    if response.status == 200:
                        break
            except (OSError, URLError):
                time.sleep(0.25)
        else:
            raise RuntimeError("Vite did not become ready within 60 seconds.")
        yield app_url
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)


@pytest.fixture(scope="session")
def web_driver(web_app, tmp_path_factory, request):
    options = selenium_webdriver.ChromeOptions()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1280,900")
    options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
    chromium = os.environ.get("CHROMIUM_BIN")
    if chromium:
        options.binary_location = chromium
    download_dir = tmp_path_factory.mktemp("nutryza-downloads")
    options.add_experimental_option("prefs", {
        "download.default_directory": str(download_dir),
        "download.prompt_for_download": False,
        "safebrowsing.enabled": True,
    })
    driver = selenium_webdriver.Chrome(options=options)
    driver.set_window_size(1280, 900)
    driver.get(web_app)
    request.config._nutryza_web_driver = driver
    request.config._nutryza_web_url = web_app
    request.config._nutryza_download_dir = download_dir
    login_web(driver)
    yield driver
    driver.quit()


@pytest.fixture(scope="session")
def mobile_driver(request):
    server_url = os.environ.get("APPIUM_URL")
    app_path = os.environ.get("APPIUM_APP_PATH")
    if not server_url or not app_path or not Path(app_path).is_file():
        pytest.skip("[BLOCKED] Appium server or built Android APK is unavailable.")
    options = UiAutomator2Options()
    options.platform_name = "Android"
    options.automation_name = "UiAutomator2"
    options.device_name = os.environ.get("ANDROID_SERIAL", "emulator-5554")
    options.app = str(Path(app_path).resolve())
    options.app_package = "com.nutryza.app"
    options.app_activity = "com.nutryza.app.MainActivity"
    options.auto_grant_permissions = True
    options.no_reset = False
    options.new_command_timeout = 120
    options.set_capability("appium:settings[waitForIdleTimeout]", 0)
    driver = appium_webdriver.Remote(server_url, options=options)
    driver.implicitly_wait(0)
    device = os.environ.get("ANDROID_SERIAL", "emulator-5554")
    for port in ("54321", "8081"):
        subprocess.run(["adb", "-s", device, "reverse", f"tcp:{port}", f"tcp:{port}"], check=False)
    request.config._nutryza_mobile_driver = driver
    yield driver
    driver.quit()


@pytest.fixture
def authenticated_mobile_driver(mobile_driver):
    email = os.environ.get("SUPABASE_TEST_EMAIL", "")
    password = os.environ.get("SUPABASE_TEST_PASSWORD", "")
    if not email or not password:
        pytest.skip("[BLOCKED] Dedicated Supabase test-account credentials are unavailable.")
    from appium.webdriver.common.appiumby import AppiumBy
    from selenium.common.exceptions import WebDriverException
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import WebDriverWait

    driver = mobile_driver
    if driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods"):
        WebDriverWait(driver, 30).until(
            lambda current: not current.find_elements(AppiumBy.XPATH, "//*[contains(@text, 'Loading your data')]")
        )
        return driver

    if "Supabase required" in driver.page_source:
        pytest.skip("[BLOCKED] Android build does not contain isolated Supabase configuration.")

    def dismiss_keyboard():
        try:
            driver.execute_script("mobile: hideKeyboard")
        except WebDriverException:
            pass
        try:
            driver.hide_keyboard()
        except WebDriverException:
            pass

    if not driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods"):
        email_input = WebDriverWait(driver, 60).until(EC.visibility_of_element_located((AppiumBy.ACCESSIBILITY_ID, "Email")))
        email_input.click()
        email_input.clear()
        email_input.send_keys(email)
        password_input = driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Password")
        password_input.click()
        password_input.clear()
        password_input.send_keys(password)
        dismiss_keyboard()
        try:
            driver.find_element(
                AppiumBy.ANDROID_UIAUTOMATOR,
                'new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().description("Sign in"))',
            )
        except WebDriverException:
            pass
        driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Sign in").click()

    deadline = time.monotonic() + 90
    next_retry = time.monotonic() + 10
    while time.monotonic() < deadline:
        if driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods"):
            break
        messages = driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "account-message")
        if messages:
            msg = messages[0].text.strip()
            if msg and "Signed in" not in msg:
                raise RuntimeError(f"Mobile sign-in failed: {msg}")
        if time.monotonic() >= next_retry:
            sign_in_buttons = driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "Sign in")
            if sign_in_buttons:
                dismiss_keyboard()
                sign_in_buttons[0].click()
            next_retry = time.monotonic() + 10
        time.sleep(0.5)

    WebDriverWait(driver, 15).until(EC.presence_of_element_located(
        (AppiumBy.ACCESSIBILITY_ID, "tab-foods")
    ))
    WebDriverWait(driver, 30).until(
        lambda current: not current.find_elements(AppiumBy.XPATH, "//*[contains(@text, 'Loading your data')]")
    )
    return driver


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    report = outcome.get_result()
    if report.when == "call":
        report.user_properties.extend([
            ("test_id", hashlib.sha256(item.nodeid.encode("utf-8")).hexdigest()[:12]),
            ("category", test_category(item.originalname or item.name)),
            ("timestamp", datetime.now(timezone.utc).isoformat()),
        ])
    if not report.failed or report.when not in ("setup", "call"):
        return
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    driver = item.funcargs.get("web_driver") or item.funcargs.get("mobile_driver")
    if driver:
        path = ARTIFACTS / (item.nodeid.replace("/", "_").replace("::", "_").replace("[", "_").replace("]", "") + ".png")
        try:
            driver.save_screenshot(str(path))
            report.user_properties.append(("failure_screenshot", str(path)))
        except Exception as error:
            report.user_properties.append(("screenshot_error", str(error)))


def pytest_sessionfinish(session, exitstatus):
    driver = getattr(session.config, "_nutryza_web_driver", None)
    if not driver:
        return
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    try:
        logs = driver.get_log("browser")
        (ARTIFACTS / "browser-console.json").write_text(json.dumps(logs, indent=2), encoding="utf-8")
    except Exception as error:
        (ARTIFACTS / "browser-console-error.txt").write_text(str(error), encoding="utf-8")


def login_web(driver):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import WebDriverWait

    if driver.find_elements(By.CSS_SELECTOR, 'nav[aria-label="Main navigation"]'):
        return
    email = WebDriverWait(driver, 10).until(EC.visibility_of_element_located((By.CSS_SELECTOR, 'input[type="email"]')))
    email.clear()
    email.send_keys(os.environ["SUPABASE_TEST_EMAIL"])
    password = driver.find_element(By.CSS_SELECTOR, 'input[type="password"]')
    password.clear()
    password.send_keys(os.environ["SUPABASE_TEST_PASSWORD"])
    driver.find_element(By.CSS_SELECTOR, 'button[type="submit"]').click()
    WebDriverWait(driver, 90).until(EC.presence_of_element_located((By.CSS_SELECTOR, 'nav[aria-label="Main navigation"]')))


def test_category(name):
    value = name.casefold()
    for label, terms in (
        ("Authentication", ("auth", "login", "session", "sign")),
        ("Navigation and UI", ("navigation", "layout", "button", "modal", "form", "accessibility")),
        ("Profile and preferences", ("profile", "preference", "diet")),
        ("Food catalogue and nutrition", ("catalogue", "food", "search", "nutrition", "portion", "calorie", "unit")),
        ("Meal planning and safety rules", ("plan", "disease", "allergy", "rule")),
        ("Food log and reports", ("log", "report", "dashboard", "analytics", "persistence")),
        ("Data validation", ("invalid", "boundary", "empty", "duplicate", "missing", "response")),
        ("Device and resilience", ("offline", "network", "crash", "permission", "screen", "resolution", "back")),
    ):
        if any(term in value for term in terms):
            return label
    return "Other"


def normalize(value):
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    return "".join(character for character in decomposed if not unicodedata.category(character).startswith("M")).strip()


def visible_food_cases(catalogue, visible_limit):
    foods = json.loads((ROOT / "data" / catalogue).read_text(encoding="utf-8"))
    searchable = [normalize(" ".join([food["name"], food["category"], *food.get("aliases", [])])) for food in foods]
    selected = []
    names = set()
    for index, food in enumerate(foods):
        if len(selected) == 300:
            break
        energy = food.get("nutrients", {}).get("energy")
        if not food.get("name") or energy is None or food["name"] in names:
            continue
        tokens = normalize(food["name"]).split()
        rank = 0
        for previous in range(index + 1):
            if all(token in searchable[previous] for token in tokens):
                rank += 1
                if rank > visible_limit:
                    break
        if rank <= visible_limit:
            names.add(food["name"])
            selected.append(food)
    if len(selected) != 300:
        raise RuntimeError(f"Expected 300 distinct visible foods in {catalogue}, found {len(selected)}.")
    return selected


SELENIUM_FOODS = visible_food_cases("foods.json", 20)
APPIUM_FOODS = visible_food_cases("mobile-foods.json", 8)


def pytest_report_header(config):
    return f"Nutryza UI automation; Python {sys.version.split()[0]}"
