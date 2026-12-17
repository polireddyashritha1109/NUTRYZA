import os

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


SHARD_INDEX = int(os.environ.get("ANDROID_SHARD_INDEX", "0"))
SHARD_COUNT = int(os.environ.get("ANDROID_SHARD_COUNT", "1"))


@pytest.mark.parametrize("food", APPIUM_FOODS[SHARD_INDEX::SHARD_COUNT], ids=lambda food: food["id"])
def test_catalogue_search_detail_and_nutrition_value(authenticated_mobile_driver, food):
    driver = authenticated_mobile_driver
    page = NutryzaMobilePage(driver)
    if not driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "Search foods"):
        page.select_tab("Foods")
    page.search_food(food)
    detail = page.food_details(food)
    assert detail is not None
    expected = f"{number_text(food['nutrients']['energy'])} kcal"
    energy_text = WebDriverWait(driver, 10).until(
        EC.presence_of_element_located((AppiumBy.ACCESSIBILITY_ID, "nutrient-energy"))
    ).text
    assert expected in energy_text
    page.close_food()


def test_authentication_gate_hides_personal_tabs(mobile_driver):
    driver = mobile_driver
    page = NutryzaMobilePage(driver)
    if driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods"):
        select_tab(driver, "Account")
        page.find_accessible("Sign out").click()
        WebDriverWait(driver, 20).until(lambda current: not current.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods"))
    assert not driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "tab-foods")
    assert "Sign in to Nutryza" in driver.page_source or "Supabase required" in driver.page_source


def test_native_navigation_and_cloud_data_source(authenticated_mobile_driver):
    driver = authenticated_mobile_driver
    for tab in ("Today", "Foods", "Planner", "Profile", "Account"):
        select_tab(driver, tab)
    assert WebDriverWait(driver, 30).until(lambda current: "Data source: Supabase" in current.page_source)


def test_profile_estimate_validation_and_persistence(authenticated_mobile_driver):
    driver = authenticated_mobile_driver
    page = NutryzaMobilePage(driver)
    select_tab(driver, "Profile")
    age = page.find_accessible("Age (19–78 years)")
    age.clear()
    age.send_keys("30")
    height = page.find_accessible("Height (cm)")
    height.clear()
    height.send_keys("170")
    weight = page.find_accessible("Weight (kg)")
    weight.clear()
    weight.send_keys("70")
    page.hide_keyboard()
    assert WebDriverWait(driver, 10).until(
        lambda current: current.find_elements(AppiumBy.XPATH, "//*[contains(@text, 'Estimated maintenance')]")
    )
    select_tab(driver, "Foods")
    select_tab(driver, "Profile")
    assert WebDriverWait(driver, 10).until(
        lambda current: current.find_elements(AppiumBy.XPATH, "//*[contains(@text, 'Estimated maintenance')]")
    )


def test_planner_pauses_for_allergy_information(authenticated_mobile_driver):
    driver = authenticated_mobile_driver
    page = NutryzaMobilePage(driver)
    select_tab(driver, "Profile")
    allergy = page.find_accessible("Allergies (comma-separated)")
    allergy.clear()
    allergy.send_keys("peanuts")
    page.hide_keyboard()
    select_tab(driver, "Planner")
    page.find_accessible("planner-generate-day").click()
    assert WebDriverWait(driver, 10).until(
        lambda current: current.find_elements(AppiumBy.XPATH, "//*[contains(@text, 'Automated plans are paused')]")
    )
