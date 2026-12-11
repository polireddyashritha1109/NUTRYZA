import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, test } from "node:test";
import { resolve } from "node:path";
import { Builder, By, until } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";
import { fileURLToPath } from "node:url";
import { foodCases, formattedEnergy } from "../e2e/food-cases.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const appUrl = process.env.NUTRYZA_WEB_TEST_URL || "http://127.0.0.1:4177";
const managedServer = !process.env.NUTRYZA_WEB_TEST_URL;
const cases = foodCases("web", 20);
let server;
let driver;

async function waitForServer(url, child) {
  const deadline = Date.now() + 60_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}.`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`Vite returned HTTP ${response.status}.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Vite did not become ready: ${String(lastError)}`);
}

async function openFoodCatalogue() {
  const navigation = await driver.findElement(By.css('nav[aria-label="Main navigation"]'));
  const activeSection = await navigation.findElement(By.css('button[aria-current="page"]')).getText();
  if (activeSection !== "Food catalogue") {
    await navigation.findElement(By.xpath(".//button[normalize-space(.)='Food catalogue']")).click();
  }
  const closeButtons = await driver.findElements(By.css('[aria-label="Food details"] button'));
  if (closeButtons.length) await closeButtons[0].click();
}

after(async () => {
  if (driver) await driver.quit();
  if (server && server.exitCode === null) server.kill();
});

test("Selenium: 300 distinct food searches, details, and calorie calculations", { timeout: 30 * 60_000 }, async t => {
  if (managedServer) {
    server = spawn(process.execPath, [
      resolve(root, "node_modules/vite/bin/vite.js"),
      "--host", "127.0.0.1",
      "--port", "4177",
      "--strictPort",
    ], { cwd: resolve(root, "apps/web"), stdio: "ignore" });
    await waitForServer(appUrl, server);
  }

  const options = new chrome.Options().addArguments(
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--window-size=1280,900",
  );
  driver = await new Builder().forBrowser("chrome").setChromeOptions(options).build();
  await driver.manage().setTimeouts({ implicit: 0 });
  await driver.get(appUrl);
  await driver.wait(until.elementLocated(By.css('nav[aria-label="Main navigation"]')), 60_000);

  for (const [index, food] of cases.entries()) {
    await t.test(`#${index + 1} ${food.name}`, { timeout: 60_000 }, async () => {
      await openFoodCatalogue();
      const input = await driver.findElement(By.css('input[type="search"]'));
      await driver.executeScript((element, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setter.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      }, input, food.name);

      await driver.wait(async current => {
        const rows = await current.findElements(By.css("ul.food-list .food-link"));
        for (const row of rows) {
          if ((await row.getText()).split("\n", 1)[0].trim() === food.name) return true;
        }
        return false;
      }, 30_000, `Food result did not appear: ${food.name}`);

      const rows = await driver.findElements(By.css("ul.food-list .food-link"));
      let target;
      for (const row of rows) {
        if ((await row.getText()).split("\n", 1)[0].trim() === food.name) {
          target = row;
          break;
        }
      }
      assert.ok(target, `Expected a visible search result for ${food.name}`);
      await target.click();

      const details = By.css('[aria-label="Food details"]');
      await driver.wait(until.elementLocated(details), 10_000);
      assert.equal(await driver.findElement(By.css('[aria-label="Food details"] h2')).getText(), food.name);
      const calories = await driver.findElement(By.xpath(
        "//article[@aria-label='Food details']//dt[normalize-space(.)='Calories']/following-sibling::dd[1]",
      )).getText();
      assert.equal(calories, formattedEnergy(food));
      await driver.findElement(By.css('[aria-label="Food details"] button')).click();
    });
  }
});
