import pytest
from appium.webdriver.common.appiumby import AppiumBy
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

from conftest import APPIUM_FOODS
from pages import NutryzaMobilePage


def select_tab(driver, name):
    NutryzaMobilePage(driver).select_tab(name)


def number_text(value):
    return f"{value:,.1f}".rstrip("0").rstrip(".")


@pytest.mark.parametrize("food", APPIUM_FOODS, ids=lambda food: food["id"])
def test_catalogue_search_detail_and_nutrition_value(authenticated_mobile_driver, food):
    driver = authenticated_mobile_driver
    page = NutryzaMobilePage(driver)
    page.select_tab("Foods")
    page.search_food(food)
    detail = page.food_details(food)
    assert detail is not None
    expected = f"{number_text(food['nutrients']['energy'])} kcal"
    assert expected in driver.page_source
    page.close_food()


def test_authentication_gate_hides_personal_tabs(mobile_driver):
    driver = mobile_driver
    if driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods"):
        select_tab(driver, "Account")
        driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Sign out").click()
        WebDriverWait(driver, 20).until(lambda current: not current.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods"))
    assert not driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods")
    assert "Sign in to Nutryza" in driver.page_source or "Supabase required" in driver.page_source


def test_native_navigation_and_cloud_data_source(authenticated_mobile_driver):
    driver = authenticated_mobile_driver
    for tab in ("Today", "Foods", "Planner", "Profile", "Account"):
        select_tab(driver, tab)
    assert "Data source: Supabase" in driver.page_source


def test_profile_estimate_validation_and_persistence(authenticated_mobile_driver):
    driver = authenticated_mobile_driver
    select_tab(driver, "Profile")
    age = driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Age (19–78 years)")
    age.send_keys("30")
    height = driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Height (cm)")
    height.send_keys("170")
    weight = driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Weight (kg)")
    weight.send_keys("70")
    assert "Estimated maintenance" in driver.page_source
    select_tab(driver, "Foods")
    select_tab(driver, "Profile")
    assert "Estimated maintenance" in driver.page_source


def test_planner_pauses_for_allergy_information(authenticated_mobile_driver):
    driver = authenticated_mobile_driver
    select_tab(driver, "Profile")
    allergy = driver.find_element(AppiumBy.ACCESSIBILITY_ID, "Allergies (comma-separated)")
    allergy.send_keys("peanuts")
    select_tab(driver, "Planner")
    driver.find_element(AppiumBy.ACCESSIBILITY_ID, "planner-generate-day").click()
    assert "Automated plans are paused" in driver.page_source
