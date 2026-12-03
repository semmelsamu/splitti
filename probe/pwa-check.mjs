// Probelauf: checks in Chromium that the probe app is installable and opens without network.
// Usage: node probe/pwa-check.mjs http://127.0.0.1:3917
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:3917";
const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();

await page.goto(base);
await page.getByText("Server erreichbar.").waitFor();
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload();
await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

const cdp = await context.newCDPSession(page);
const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
const { url: manifestUrl, errors: manifestErrors } = await cdp.send("Page.getAppManifest");

await context.setOffline(true);
await page.goto(`${base}/g/abc/scan`);
await page.getByText("Keine Verbindung zum Server. Bist du im Heimnetz?").waitFor();
const offlineHeading = await page.getByRole("heading").textContent();

await browser.close();

const report = { manifestUrl, manifestErrors, installabilityErrors, offlineHeading };
console.log(JSON.stringify(report, null, 2));
if (installabilityErrors.length > 0 || manifestErrors.length > 0) process.exit(1);
