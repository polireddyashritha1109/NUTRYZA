import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Builder, By, until } from "selenium-webdriver";
import { foodCases, formattedEnergy, xpathLiteral } from "../e2e/food-cases.js";

const serverUrl = process.env.NUTRYZA_APPIUM_URL || "http://127.0.0.1:4723";
const cases = foodCases("mobile", 8);
let driver;

after(async () => {
  if (driver) await driver.quit();
});

async function startSession() {
  if (driver) {
    try { await driver.quit(); } catch {}
    driver = undefined;
  }
  driver = await new Builder().usingServer(serverUrl).withCapabilities({
    browserName: "",
    platformName: "Android",
    "appium:automationName": "UiAutomator2",
    "appium:deviceName": process.env.ANDROID_SERIAL || "emulator-5554",
    "appium:udid": process.env.ANDROID_SERIAL || "emulator-5554",
    "appium:appPackage": "com.nutryza.app",
    "appium:appActivity": "com.nutryza.app.MainActivity",
    "appium:noReset": true,
    "appium:autoGrantPermissions": true,
    "appium:newCommandTimeout": 120,
  }).build();
  await driver.manage().setTimeouts({ implicit: 0 });
  const foodsTab = await driver.wait(until.elementLocated(By.xpath(`//*[@text=${xpathLiteral("Foods")}]`)), 60_000);
  await foodsTab.click();
}

async function runFoodCase(food) {
  const search = await driver.wait(until.elementLocated(By.xpath("//*[@content-desc='Search foods']")), 10_000);
  await search.clear();
  await search.sendKeys(food.name);
  await driver.executeScript("mobile: hideKeyboard");

  const foodResult = By.xpath(`//android.widget.TextView[@text=${xpathLiteral(food.name)}]`);
  await driver.wait(until.elementLocated(foodResult), 20_000, `Food result did not appear: ${food.name}`);
  await driver.findElement(foodResult).click();

  await driver.wait(until.elementLocated(By.xpath(`//*[@text=${xpathLiteral("Back to results")}]`)), 10_000);
  await driver.wait(until.elementLocated(By.xpath(`//*[@text=${xpathLiteral(formattedEnergy(food))}]`)), 10_000);
  const selectedFood = await driver.findElements(By.xpath(`//*[@text=${xpathLiteral(food.name)}]`));
  assert.ok(selectedFood.length, `Expected food details for ${food.name}`);
  await driver.findElement(By.xpath(`//*[@text=${xpathLiteral("Back to results")}]`)).click();
}

test("Appium: 300 distinct native food searches, details, and calorie calculations", { timeout: 60 * 60_000 }, async t => {
  await startSession();

  for (const [index, food] of cases.entries()) {
    await t.test(`#${index + 1} ${food.name}`, { timeout: 120_000 }, async () => {
      if (index > 0 && index % 75 === 0) await startSession();
      try {
        await runFoodCase(food);
      } catch (error) {
        const message = String(error);
        if (!/ECONNRESET|instrumentation process is not running/i.test(message)) throw error;
        await startSession();
        await runFoodCase(food);
      }
    });
  }
});
