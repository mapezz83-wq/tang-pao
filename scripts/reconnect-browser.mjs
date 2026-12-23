import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT = "/opt/cursor/artifacts";
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
  headless: true,
});

const hostCtx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const guestCtx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

const host = await hostCtx.newPage();
let guest = await guestCtx.newPage();
await host.goto(BASE, { waitUntil: "networkidle" });
await guest.goto(BASE, { waitUntil: "networkidle" });
await host.fill("#name-input", "苹果");
await guest.fill("#name-input", "安卓");
await host.click("#btn-create");
await host.waitForSelector("#lobby:not([hidden])");
const code = (await host.textContent("#room-code")).trim();
await guest.fill("#room-input", code);
await guest.click("#join-form button");
await host.waitForFunction(() => document.querySelectorAll("#player-list li").length >= 2);
await host.uncheck("#fill-bots");
await host.click("#btn-start");
await host.waitForSelector("#match:not([hidden])");
await guest.waitForSelector("#match:not([hidden])");
await host.waitForTimeout(3200);

const guestId = await guest.evaluate(() => localStorage.getItem("tangpao-id"));
const guestToken = await guest.evaluate(() => localStorage.getItem("tangpao-token"));
if (!guestId || !guestToken) throw new Error("guest identity was not stored");

// Hide the guest page without closing the socket, then restore it.
await guest.evaluate(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  document.dispatchEvent(new Event("visibilitychange"));
});
await host.waitForTimeout(1200);
const hostSawReconnectWhileHidden = await host.evaluate(() =>
  (document.getElementById("link-status")?.textContent || "").includes("正在重连")
);
if (hostSawReconnectWhileHidden) {
  throw new Error("hiding the page closed the connection");
}
await guest.evaluate(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("pageshow"));
});
await guest.waitForTimeout(500);
const guestStillInMatch = await guest.isVisible("#match");
const guestCode = (await guest.textContent("#match-code")).trim();
const guestAlive = await guest.evaluate(() => document.getElementById("alive-label")?.textContent || "");
if (!guestStillInMatch || guestCode !== code || !guestAlive.includes("剩余")) {
  throw new Error("hide/restore lost the match");
}
await guest.screenshot({ path: `${OUT}/reconnect_after_hide.png` });

// Drop the guest page and reopen it in the same browser context.
await guest.close();
await host.waitForFunction(() => (document.getElementById("link-status")?.textContent || "").includes("正在重连"), null, {
  timeout: 5000,
});
await host.screenshot({ path: `${OUT}/reconnect_waiting.png` });

guest = await guestCtx.newPage();
await guest.goto(BASE, { waitUntil: "networkidle" });
await guest.waitForSelector("#match:not([hidden])", { timeout: 8000 });
const resumedId = await guest.evaluate(() => localStorage.getItem("tangpao-id"));
const resumedCode = (await guest.textContent("#match-code")).trim();
if (resumedId !== guestId || resumedCode !== code) {
  throw new Error(`resume mismatch id=${resumedId} code=${resumedCode}`);
}
await host.waitForFunction(() => {
  const text = document.getElementById("link-status")?.textContent || "";
  return text.includes("已重新连上") || text === "";
}, null, { timeout: 5000 });
await guest.screenshot({ path: `${OUT}/reconnect_resumed.png` });
await host.screenshot({ path: `${OUT}/reconnect_host_after_resume.png` });

console.log(JSON.stringify({ code, guestId, hiddenRestored: true, resumed: true }, null, 2));
await browser.close();
