import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT = "/opt/cursor/artifacts";
fs.mkdirSync(OUT, { recursive: true });

const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };

function phoneContext(browser, viewport) {
  return browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      viewport.width < viewport.height
        ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
        : "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  });
}

async function shot(page, name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
  headless: true,
});

const hostCtx = await phoneContext(browser, portrait);
const guestCtx = await phoneContext(browser, portrait);
const host = await hostCtx.newPage();
const guest = await guestCtx.newPage();

host.on("pageerror", (err) => console.error("host pageerror", err));
guest.on("pageerror", (err) => console.error("guest pageerror", err));

await host.goto(BASE, { waitUntil: "networkidle" });
await guest.goto(BASE, { waitUntil: "networkidle" });
await host.fill("#name-input", "苹果");
await guest.fill("#name-input", "安卓");
await host.click("#btn-create");
await host.waitForSelector("#lobby:not([hidden])");
const code = (await host.textContent("#room-code")).trim();
if (!/^[A-Z0-9]{4}$/.test(code)) throw new Error(`bad room code ${code}`);

await guest.fill("#room-input", code);
await guest.click("#join-form button");
await guest.waitForSelector("#lobby:not([hidden])");
await host.waitForFunction(() => document.querySelectorAll("#player-list li").length >= 2);
await host.uncheck("#fill-bots");

await shot(host, "lobby_portrait.png");
await host.setViewportSize(landscape);
await host.waitForTimeout(250);
await shot(host, "lobby_landscape.png");
await host.setViewportSize(portrait);
await guest.setViewportSize(landscape);
await guest.waitForTimeout(200);
await shot(guest, "lobby_landscape_guest.png");
await guest.setViewportSize(portrait);

await host.click("#btn-start");
await host.waitForSelector("#match:not([hidden])");
await guest.waitForSelector("#match:not([hidden])");
await host.waitForTimeout(3400);

await shot(host, "match_portrait.png");
await host.setViewportSize(landscape);
await host.waitForTimeout(250);
await shot(host, "match_landscape.png");
await host.setViewportSize(portrait);
await host.waitForTimeout(300);
await shot(host, "match_portrait_after_rotate.png");

// Touch-style move: drag the joystick right, then tap the bubble button.
const stick = await host.locator("#stick").boundingBox();
await host.mouse.move(stick.x + stick.width * 0.5, stick.y + stick.height * 0.5);
await host.mouse.down();
await host.mouse.move(stick.x + stick.width * 0.86, stick.y + stick.height * 0.5, { steps: 6 });
await host.waitForTimeout(260);
await host.mouse.up();
await host.locator("#btn-bomb").tap();
await host.waitForTimeout(2500);
await shot(host, "match_explosion_portrait.png");
await shot(host, "match_trapped_portrait.png");

if (await guest.isVisible("#btn-bomb")) {
  await guest.locator("#btn-bomb").tap();
}

const finished = await host
  .waitForSelector("#result:not([hidden])", { timeout: 20000 })
  .then(() => true)
  .catch(() => false);

if (!finished) {
  // If the first bubble did not finish the match, keep placing until someone is out.
  for (let i = 0; i < 8 && !(await host.isVisible("#result")); i += 1) {
    await host.keyboard.press("Space");
    await guest.keyboard.press("Space");
    await host.waitForTimeout(900);
  }
}

await host.waitForSelector("#result:not([hidden])", { timeout: 25000 });
const title = (await host.textContent("#result-title")).trim();
await shot(host, "match_result_portrait.png");
await guest.screenshot({ path: path.join(OUT, "guest_result_portrait.png") });

console.log(JSON.stringify({ code, title, finished: true }, null, 2));
await browser.close();
