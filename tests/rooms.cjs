// Windows integration test with three separate WebView2 profiles and SQLite review IDs.
const { spawn, execFileSync } = require("node:child_process");
const { chromium } = require("playwright-core");
const { resolve, join } = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
fs.mkdirSync("work", { recursive: true });
const root = fs.mkdtempSync(resolve("work/rooms-")),
  apps = [],
  browsers = [];
const fixture = join(root, "review.mp4");
const click = (p, s) => p.getByText(s, { exact: true }).first().click();
const openRoom = (p) =>
  p
    .getByRole("button", { name: /Teams · Live sync|Live · [0-9]/ })
    .first()
    .click();
const closeRoom = (p) => click(p.locator(".sync-modal"), "Close");
async function launch(i) {
  const path = join(root, "review-" + i + ".mp4");
  fs.copyFileSync(fixture, path);
  const port = 22000 + Math.floor(Math.random() * 20000);
  const app = spawn("src-tauri/target/debug/autovod.exe", [path], {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: join(root, "profile" + i),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-port=" +
        port +
        " --disable-background-timer-throttling --disable-renderer-backgrounding",
    },
  });
  apps.push(app);
  let b;
  for (let n = 0; n < 60 && !b; n++) {
    await new Promise((r) => setTimeout(r, 500));
    b = await chromium
      .connectOverCDP("http://127.0.0.1:" + port)
      .catch(() => null);
  }
  assert.ok(b, "WebView2 unavailable");
  browsers.push(b);
  const p = b.contexts()[0].pages()[0];
  p.setDefaultTimeout(12000);
  await p
    .locator("video")
    .first()
    .evaluate((v) => {
      v.muted = true;
    });
  await openRoom(p);
  await p.getByPlaceholder("Gamertag").fill(["Coach", "Alex", "Jordan"][i]);
  return p;
}
async function pair(a, b, n) {
  await click(a, "Create invite code");
  await click(b, "Join a review");
  const inv = await a.getByLabel("invite code", { exact: true }).inputValue();
  await b.getByPlaceholder(/Paste organizer/).fill(inv);
  await click(b, "Generate join code");
  await a
    .getByPlaceholder(/Paste teammate/)
    .fill(await b.getByLabel("join code", { exact: true }).inputValue());
  await click(a, "Connect teammate");
  for (const p of [a, b])
    await p.getByText(n + " online", { exact: true }).waitFor();
}
async function main() {
  execFileSync("src-tauri/bin/ffmpeg.exe", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=640x360:d=45",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    fixture,
  ]);
  const a = await launch(0),
    b = await launch(1),
    c = await launch(2);
  await click(a, "Create a review");
  await a.getByPlaceholder("Team name").fill("Northside");
  await a.getByPlaceholder("Player names").fill("Alex\nJordan\nSam\nTaylor");
  await click(a, "Save workspace");
  await pair(a, b, 2);
  await pair(a, c, 3);
  for (const p of [a, b, c]) {
    await p.getByText("3 online").waitFor();
    await p.getByText("Alex · Jordan · Sam · Taylor").waitFor();
  }
  await a.screenshot({ path: join(root, "team.png") });
  for (const p of [a, b, c]) await closeRoom(p);
  const video = (p) => p.locator("video").first();
  await video(b).evaluate((v) => (v.currentTime = 8));
  for (const p of [a, c])
    await p.waitForFunction(
      () => Math.abs(document.querySelector("video").currentTime - 8) < 0.1,
    );
  await video(c).evaluate((v) => v.play());
  for (const p of [a, b])
    await p.waitForFunction(
      () => document.querySelector("video").currentTime > 8.4,
    );
  await video(a).evaluate((v) => v.pause());
  for (const p of [b, c])
    await p.waitForFunction(() => document.querySelector("video").paused);
  await click(b, "Notes · 0");
  await b.getByPlaceholder(/^Note @/).fill("Watch the cross");
  await b.getByPlaceholder(/^Note @/).press("Enter");
  for (const p of [a, b, c])
    await p.getByText("Notes · 1", { exact: true }).waitFor();
  await click(c, "D · Draw");
  const canvas = c.locator(".telestrator canvas");
  const box = await canvas.boundingBox();
  await c.mouse.move(box.x + 150, box.y + 100);
  await c.mouse.down();
  await c.mouse.move(box.x + 255, box.y + 175, { steps: 6 });
  await c.mouse.up();
  for (const p of [a, b]) await p.locator(".telestrator canvas").waitFor();
  await click(c, "Save drawing");
  for (const p of [a, b, c]) await p.locator(".draw-chip").waitFor();
  await openRoom(c);
  await click(c, "Leave room");
  await a.getByText("Live · 2").waitFor();
  await video(b).evaluate((v) => (v.currentTime = 16));
  await a.waitForFunction(
    () => Math.abs(document.querySelector("video").currentTime - 16) < 0.1,
  );
  await c.reload();
  await c.getByText("Notes · 1").waitFor();
  await c.locator(".draw-chip").waitFor();
  await openRoom(c);
  await click(c, "Create a review");
  assert.equal(await c.getByPlaceholder("Team name").inputValue(), "Northside");
  assert.match(await c.getByPlaceholder("Player names").inputValue(), /Taylor/);
  console.log(
    "Three-party playback, notes, live ink, saving, roster reload and disconnect passed",
    root,
  );
}
main()
  .catch((e) => {
    console.error(
      e.message.slice(0, 450),
      e.stack
        .split("\n")
        .filter((x) => x.includes("rooms.cjs"))
        .join(" "),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const b of browsers) await b.close();
    for (const a of apps) a.kill();
  });
