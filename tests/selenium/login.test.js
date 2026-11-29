import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { Builder, By, until } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";

test("Web sign-in submits an existing short password and displays the auth rejection", async () => {
  let submissions = 0;
  const auth = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] ?? "*");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (req.method === "POST" && req.url.startsWith("/auth/v1/token")) submissions++;
    res.writeHead(400, {"Content-Type":"application/json"}).end(JSON.stringify({message:"Invalid login credentials"}));
  });
  await new Promise(resolve => auth.listen(0,"127.0.0.1",resolve));
  const port = 4186;
  const vite = spawn(process.execPath, ["../../node_modules/vite/bin/vite.js","--port",String(port),"--strictPort","--host","127.0.0.1"], {
    cwd: fileURLToPath(new URL("../../apps/web/",import.meta.url)), stdio:["ignore","ignore","inherit"],
    env:{...process.env,VITE_SUPABASE_URL:"http://127.0.0.1:"+auth.address().port,VITE_SUPABASE_PUBLISHABLE_KEY:"local-test"}
  });
  let driver;
  try {
    driver = await new Builder().forBrowser("chrome").setChromeOptions(new chrome.Options().addArguments("--headless=new")).build();
    await driver.wait(async () => { try { return (await fetch("http://127.0.0.1:"+port)).ok; } catch { return false; } }, 30000);
    await driver.get("http://127.0.0.1:"+port);
    await driver.wait(until.elementLocated(By.xpath("//nav//button[.='Settings']")),30000).click();
    await driver.wait(until.elementLocated(By.css("input[type=email]")),10000).sendKeys("test@example.invalid");
    await driver.findElement(By.css("input[type=password]")).sendKeys("abc123");
    await driver.findElement(By.css("button[type=submit]")).click();
    await driver.wait(until.elementLocated(By.xpath("//*[@role='status' and contains(.,'Invalid login credentials')]")),10000);
    assert.equal(submissions,1);
  } finally {
    if(driver) await driver.quit();
    vite.kill();
    auth.close();
  }
});
