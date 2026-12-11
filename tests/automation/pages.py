from selenium.common.exceptions import StaleElementReferenceException, WebDriverException
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait
from appium.webdriver.common.appiumby import AppiumBy


class NutryzaWebPage:
    def __init__(self, driver):
        self.driver = driver

    def navigate(self, section):
        nav = self.driver.find_element(By.CSS_SELECTOR, 'nav[aria-label="Main navigation"]')
        nav.find_element(By.XPATH, f".//button[normalize-space(.)='{section}']").click()
        WebDriverWait(self.driver, 10).until(
            EC.text_to_be_present_in_element((By.CSS_SELECTOR, "#main h1"), section)
        )

    def search_food(self, name):
        search = self.driver.find_element(By.CSS_SELECTOR, 'input[type="search"]')
        search.clear()
        search.send_keys(name)
        return WebDriverWait(self.driver, 20).until(lambda current: next(
            (row for row in current.find_elements(By.CSS_SELECTOR, "ul.food-list .food-link")
             if row.text.splitlines()[0].strip() == name),
            False,
        ))

    def open_food(self, name):
        self.search_food(name).click()
        details = (By.CSS_SELECTOR, '[aria-label="Food details"]')
        WebDriverWait(self.driver, 10).until(EC.visibility_of_element_located(details))
        return self.driver.find_element(By.CSS_SELECTOR, '[aria-label="Food details"]')

    def close_food(self):
        self.driver.find_element(By.CSS_SELECTOR, '[aria-label="Food details"] button').click()


class NutryzaMobilePage:
    def __init__(self, driver):
        self.driver = driver
        self.last_note = ""

    def hide_keyboard(self):
        try:
            if self.driver.is_keyboard_shown():
                self.driver.hide_keyboard()
        except WebDriverException as exc:
            self.last_note = str(exc)

    def find_accessible(self, label, timeout=15):
        locator = (AppiumBy.ACCESSIBILITY_ID, label)
        def locate_or_scroll(driver):
            for element in driver.find_elements(*locator):
                if element.is_displayed():
                    return element
            size = driver.get_window_size()
            driver.execute_script("mobile: scrollGesture", {
                "left": int(size["width"] * .15), "top": int(size["height"] * .3),
                "width": int(size["width"] * .7), "height": int(size["height"] * .5),
                "direction": "down", "percent": .7,
            })
            return False
        return WebDriverWait(self.driver, timeout, ignored_exceptions=(StaleElementReferenceException,)).until(locate_or_scroll)

    def select_tab(self, name):
        WebDriverWait(self.driver, 15).until(
            EC.presence_of_element_located((AppiumBy.ACCESSIBILITY_ID, f"tab-{name.lower()}"))
        ).click()

    def search_food(self, food):
        search = WebDriverWait(self.driver, 20).until(
            EC.presence_of_element_located((AppiumBy.ACCESSIBILITY_ID, "Search foods"))
        )
        search.clear()
        search.send_keys(food["name"])
        self.hide_keyboard()
        result = (AppiumBy.ACCESSIBILITY_ID, f"food-result-{food['id']}")
        detail = (AppiumBy.ACCESSIBILITY_ID, f"food-detail-{food['id']}")
        self.find_accessible(result[1], timeout=20)

        def open_result(driver):
            if driver.find_elements(*detail):
                return True
            rows = driver.find_elements(*result)
            if rows and rows[0].is_displayed():
                driver.execute_script("mobile: clickGesture", {"elementId": rows[0].id})
            return False

        WebDriverWait(self.driver, 15, ignored_exceptions=(StaleElementReferenceException,)).until(open_result)

    def food_details(self, food):
        return WebDriverWait(self.driver, 20).until(EC.presence_of_element_located(
            (AppiumBy.ACCESSIBILITY_ID, f"food-detail-{food['id']}")
        ))

    def close_food(self):
        back = (AppiumBy.ACCESSIBILITY_ID, "food-back")
        self.driver.find_element(*back).click()
        WebDriverWait(self.driver, 10).until(
            EC.invisibility_of_element_located(back)
        )
