import pytest
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait

from conftest import SELENIUM_FOODS
from conftest import login_web
from pages import NutryzaWebPage


def navigate(driver, section):
    NutryzaWebPage(driver).navigate(section)


def set_input(driver, element, value):
    if str(value):
        element.clear()
        element.send_keys(str(value))
    else:
        element.click()
        element.send_keys(Keys.CONTROL, "a", Keys.BACKSPACE)


@pytest.fixture(autouse=True)
def ensure_signed_in(web_driver):
    login_web(web_driver)


@pytest.mark.parametrize("food", SELENIUM_FOODS, ids=lambda food: food["id"])
def test_catalogue_search_detail_and_calorie_value(web_driver, food):
    driver = web_driver
    page = NutryzaWebPage(driver)
    page.navigate("Food catalogue")
    details = page.open_food(food["name"])
    assert details.find_element(By.CSS_SELECTOR, "h2").text == food["name"]
    expected = driver.execute_script(
        "return new Intl.NumberFormat(undefined, {maximumFractionDigits: 1}).format(arguments[0]) + ' kcal';",
        food["nutrients"]["energy"],
    )
    calories = details.find_element(By.XPATH, ".//dt[normalize-space(.)='Calories']/following-sibling::dd[1]").text
    assert calories == expected
    page.close_food()


def test_existing_navigation_sections_are_reachable(web_driver):
    for section in ("Overview", "Food catalogue", "Meal planner", "Food log", "Reports", "Profile", "Settings", "Data & rules"):
        navigate(web_driver, section)


def test_invalid_profile_measurements_do_not_create_estimates(web_driver):
    driver = web_driver
    navigate(driver, "Profile")
    for label, value in (("Age (19–78 years)", 18), ("Height (cm)", 170), ("Weight (kg)", 70)):
        set_input(driver, driver.find_element(By.XPATH, f"//label[contains(., '{label}')]/input"), value)
    assert "Enter valid measurements for estimated adult energy needs." in driver.find_element(By.CSS_SELECTOR, "#main article").text


def test_profile_preferences_and_disease_rule_show_safety_notice(web_driver):
    driver = web_driver
    navigate(driver, "Profile")
    for label, value in (("Age (19–78 years)", 30), ("Height (cm)", 170), ("Weight (kg)", 70)):
        set_input(driver, driver.find_element(By.XPATH, f"//label[contains(., '{label}')]/input"), value)
    allergy = driver.find_element(By.XPATH, "//label[contains(., 'Food allergies')]/input")
    set_input(driver, allergy, "peanuts")
    condition = driver.find_element(By.XPATH, "//label[contains(., 'Chronic kidney disease')]/input")
    if not condition.is_selected():
        condition.click()
    navigate(driver, "Meal planner")
    driver.find_element(By.XPATH, "//button[normalize-space(.)='Generate day']").click()
    text = driver.find_element(By.CSS_SELECTOR, "#main article").text
    assert "Automated plans are paused" in text
    assert "Renal nutrition targets need individualized assessment." in text


def test_catalogue_category_filter_and_empty_state(web_driver):
    driver = web_driver
    navigate(driver, "Food catalogue")
    category = driver.find_element(By.CSS_SELECTOR, "select")
    Select(category).select_by_value("")
    set_input(driver, driver.find_element(By.CSS_SELECTOR, 'input[type="search"]'), "")
    Select(category).select_by_visible_text(SELENIUM_FOODS[0]["category"])
    food_links = WebDriverWait(driver, 10).until(
        lambda current: current.find_elements(By.CSS_SELECTOR, "ul.food-list .food-link")
    )
    assert food_links
    search = driver.find_element(By.CSS_SELECTOR, 'input[type="search"]')
    set_input(driver, search, "zzzz-no-such-food")
    WebDriverWait(driver, 10).until(
        EC.text_to_be_present_in_element((By.CSS_SELECTOR, "#main article"), "Try another food name or category.")
    )


def test_invalid_portion_is_rejected_before_logging(web_driver):
    driver = web_driver
    navigate(driver, "Food catalogue")
    Select(driver.find_element(By.CSS_SELECTOR, "select")).select_by_value("")
    set_input(driver, driver.find_element(By.CSS_SELECTOR, 'input[type="search"]'), "")
    food = SELENIUM_FOODS[0]
    set_input(driver, driver.find_element(By.CSS_SELECTOR, 'input[type="search"]'), food["name"])
    driver.find_element(By.CSS_SELECTOR, "ul.food-list .food-link").click()
    portion = driver.find_element(By.CSS_SELECTOR, '[aria-label="Food details"] input[type="number"]')
    set_input(driver, portion, 0)
    assert not driver.find_element(By.XPATH, "//button[normalize-space(.)='Log this portion']").is_enabled()


def test_food_log_and_report_period_navigation(web_driver):
    driver = web_driver
    navigate(driver, "Food catalogue")
    Select(driver.find_element(By.CSS_SELECTOR, "select")).select_by_value("")
    set_input(driver, driver.find_element(By.CSS_SELECTOR, 'input[type="search"]'), "")
    food = SELENIUM_FOODS[0]
    set_input(driver, driver.find_element(By.CSS_SELECTOR, 'input[type="search"]'), food["name"])
    driver.find_element(By.CSS_SELECTOR, "ul.food-list .food-link").click()
    driver.find_element(By.XPATH, "//button[normalize-space(.)='Log this portion']").click()
    navigate(driver, "Food log")
    assert food["name"] in driver.find_element(By.CSS_SELECTOR, "#main article").text
    navigate(driver, "Reports")
    period = driver.find_element(By.CSS_SELECTOR, "#main select")
    period.find_element(By.CSS_SELECTOR, "option[value='30']").click()
    assert driver.find_element(By.CSS_SELECTOR, "#main table tbody").is_displayed()


def test_authentication_rejection_uses_local_stub(web_driver):
    driver = web_driver
    navigate(driver, "Settings")
    driver.find_element(By.XPATH, "//button[normalize-space(.)='Sign out']").click()
    WebDriverWait(driver, 10).until(EC.visibility_of_element_located((By.CSS_SELECTOR, 'input[type="email"]')))
    driver.find_element(By.CSS_SELECTOR, 'input[type="email"]').send_keys("test@example.invalid")
    driver.find_element(By.CSS_SELECTOR, 'input[type="password"]').send_keys("not-a-real-password")
    driver.find_element(By.CSS_SELECTOR, 'button[type="submit"]').click()
    message = WebDriverWait(driver, 10).until(EC.visibility_of_element_located((By.CSS_SELECTOR, '[role="status"]')))
    assert message.text == "Invalid login credentials"


def test_layout_remains_navigable_at_mobile_viewport(web_driver):
    driver = web_driver
    driver.set_window_size(390, 844)
    navigate(driver, "Food catalogue")
    assert driver.find_element(By.CSS_SELECTOR, 'input[type="search"]').is_displayed()
    driver.set_window_size(1280, 900)
