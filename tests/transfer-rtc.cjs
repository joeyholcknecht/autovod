// Real WebRTC check for v0.13 transfers: one organizer and up to three members in
// separate browser profiles on this machine, using the shipped Room, PeerSync and
// transfer code with an in-memory store. Run: node tests/transfer-rtc.cjs
// Uses CHROME (path) if set, otherwise Microsoft Edge on Windows or Chrome elsewhere.
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright-core");

const root = path.join(__dirname, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autovod-rtc-"));
const esbuild = path.join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "esbuild.cmd" : "esbuild",
);
execFileSync(
  esbuild,
  [
    path.join(__dirname, "rtc-entry.mts"),
    "--bundle",
    "--format=iife",
    "--target=es2022",
    `--outfile=${path.join(dir, "bundle.js")}`,
  ],
  {
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);
fs.writeFileSync(
  path.join(dir, "index.html"),
  '<!doctype html><meta charset="utf-8"><script src="bundle.js"></script>',
);
const MiB = 1024 * 1024;
const log = (...a) => console.log("#", ...a);

async function main() {
  const server = http
    .createServer((req, res) => {
      const f = req.url.includes("bundle.js") ? "bundle.js" : "index.html";
      res.writeHead(200, {
        "content-type": f.endsWith(".js") ? "text/javascript" : "text/html",
      });
      res.end(fs.readFileSync(path.join(dir, f)));
    })
    .listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const launch = {
    headless: true,
    args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
  };
  if (process.env.CHROME) launch.executablePath = process.env.CHROME;
  else launch.channel = process.platform === "win32" ? "msedge" : "chrome";
  const browser = await chromium.launch(launch);
  const open = async (name) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error(name, e));
    await page.goto(url + "#" + name);
    await page.evaluate((n) => t.name(n), name);
    return page;
  };
  const wait = async (page, fn, arg, label, ms = 30000) => {
    try {
      await page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });
    } catch (e) {
      throw Error(
        `Timed out waiting for ${label}: ${JSON.stringify(await page.evaluate(() => t.items()))}`,
      );
    }
  };
  const O = await open("Org");
  await O.evaluate(() => t.team("Org"));
  async function connect(member) {
    const invite = await O.evaluate(
      async () => (await t.room.offer(), t.room.invite),
    );
    assert.match(invite, /^AV12\./, "invite stays compatible with v0.12");
    const answer = await member.evaluate(
      async (c) => (await t.room.join(c), t.room.answer),
      invite,
    );
    await O.evaluate((a) => t.room.connect(a), answer);
    await wait(
      member,
      () => t.room.peers.size === 1 && t.room.online.length > 1,
      null,
      "member online " + (await member.evaluate(() => t.room.profile.name)),
    );
  }
  const A = await open("Alpha"),
    B = await open("Bravo");
  await connect(A);
  await connect(B);
  for (const p of [O, A, B]) await p.evaluate(() => t.room.setTransfers(true));
  await wait(
    A,
    () => t.room.targets().some((x) => x.name === "Bravo"),
    null,
    "Alpha sees Bravo",
  );
  await wait(
    B,
    () => t.room.targets().length === 2,
    null,
    "Bravo sees two targets",
  );
  assert.deepEqual(
    (await O.evaluate(() => t.room.peerList())).map((p) => [
      p.id,
      p.name,
      p.transfer,
    ]),
    [
      ["p0", "Org", true],
      ["p1", "Alpha", true],
      ["p2", "Bravo", true],
    ],
  );

  // 1. Three peers: relayed member-to-member and direct organizer-to-member at once,
  // while the organizer keeps sending playback state.
  const shaA = await A.evaluate(() =>
    t.file("/a/Alpha POV.mp4", 24 * 1024 * 1024, 3),
  );
  const shaO = await O.evaluate(() =>
    t.file("/o/Org POV.mp4", 8 * 1024 * 1024, 4),
  );
  // Sends a playback message every 100 ms. Returns [latency ms, arrival epoch ms] at Bravo.
  const pulse = async (ms, until = () => Promise.resolve()) => {
    const sent = Date.now();
    await O.evaluate((ms) => {
      let n = 0;
      return new Promise((r) => {
        const id = setInterval(() => {
          t.room.send({
            type: "state",
            playing: false,
            t: (Date.now() % 500000) / 1000,
          });
          if (++n * 100 >= ms) {
            clearInterval(id);
            r();
          }
        }, 100);
      });
    }, ms);
    await until();
    await new Promise((r) => setTimeout(r, 1500));
    return B.evaluate(
      (since) =>
        t.received
          .filter(
            (m) => m.type === "state" && performance.timeOrigin + m.at >= since,
          )
          .map((m) => {
            const now = (performance.timeOrigin + m.at) % 500000;
            return [
              (now - m.t * 1000 + 500000) % 500000,
              performance.timeOrigin + m.at,
            ];
          }),
      sent,
    );
  };
  const idle = (await pulse(1000)).map(([ms]) => ms);
  await A.evaluate(() => t.offerTo("/a/Alpha POV.mp4", "Bravo"));
  await O.evaluate(() => t.offerTo("/o/Org POV.mp4", "Alpha"));
  await wait(
    B,
    () => t.items().some((i) => i.state === "offered"),
    null,
    "Bravo offer",
  );
  await wait(
    A,
    () => t.items().some((i) => i.state === "offered"),
    null,
    "Alpha offer",
  );
  assert.equal(
    await A.evaluate(() => t.store.reads),
    0,
    "no chunk is read before consent",
  );
  const start = Date.now();
  await B.evaluate(() =>
    t.room.transfers.accept(
      t.items().find((i) => i.state === "offered").id,
      "/dl",
    ),
  );
  await A.evaluate(() =>
    t.room.transfers.accept(
      t.items().find((i) => i.state === "offered").id,
      "/dl",
    ),
  );
  // Playback messages every 100 ms for as long as the relayed transfer runs.
  await O.evaluate(() => {
    window.pulse = setInterval(
      () =>
        t.room.send({
          type: "state",
          playing: false,
          t: (Date.now() % 500000) / 1000,
        }),
      100,
    );
  });
  await wait(
    B,
    () => t.items().some((i) => i.state === "done"),
    null,
    "relayed transfer",
    120000,
  );
  const doneAt = await B.evaluate(
    () => t.items().find((i) => i.state === "done").updated,
  );
  await O.evaluate(() => clearInterval(window.pulse));
  await new Promise((r) => setTimeout(r, 1500));
  const busy = await B.evaluate(
    ([from, to]) =>
      t.received
        .filter((m) => m.type === "state")
        .map((m) => [
          (((performance.timeOrigin + m.at) % 500000) - m.t * 1000 + 500000) %
            500000,
          performance.timeOrigin + m.at,
        ])
        .filter(([, at]) => at >= from && at <= to)
        .map(([ms]) => ms),
    [start, doneAt],
  );
  const relayed = (doneAt - start) / 1000;
  await wait(
    A,
    () => t.items().filter((i) => i.state === "done").length === 2,
    null,
    "both sides done",
    60000,
  );
  assert.equal(await B.evaluate(() => t.digest("/dl", "Alpha POV.mp4")), shaA);
  assert.equal(await A.evaluate(() => t.digest("/dl", "Org POV.mp4")), shaO);
  assert.equal(
    await O.evaluate(() => t.store.folders.size),
    0,
    "organizer relay stores nothing",
  );
  const median = (a) =>
    [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? NaN;
  log(
    `relayed 24 MiB in ${relayed.toFixed(2)} s (${(24 / relayed).toFixed(1)} MiB/s) with a concurrent 8 MiB direct send`,
  );
  log(
    `playback message latency median ${median(idle).toFixed(0)} ms idle, ${median(busy).toFixed(0)} ms during transfer (n=${idle.length}/${busy.length})`,
  );
  assert.ok(
    busy.length >= 5 && median(busy) < 500,
    "control messages stay responsive during transfer",
  );

  // 2. Duplicate content is not sent again.
  const reads = await A.evaluate(() => t.store.reads);
  await A.evaluate(() => t.offerTo("/a/Alpha POV.mp4", "Bravo"));
  await wait(
    B,
    () => t.items().some((i) => i.state === "offered"),
    null,
    "dup offer",
  );
  await B.evaluate(() =>
    t.room.transfers.accept(
      t.items().find((i) => i.state === "offered").id,
      "/dl",
    ),
  );
  await wait(
    A,
    () => t.items().some((i) => i.state === "have"),
    null,
    "dedupe",
  );
  assert.equal(await A.evaluate(() => t.store.reads), reads);

  // 3. A damaged chunk is rejected by the recipient and sent again.
  const shaC = await A.evaluate(() =>
    t.file("/a/Corrupt.mp4", 3 * 1024 * 1024, 5),
  );
  await A.evaluate(() => t.store.corrupt.add(6));
  await A.evaluate(() => t.offerTo("/a/Corrupt.mp4", "Bravo"));
  await wait(
    B,
    () => t.items().some((i) => i.state === "offered"),
    null,
    "corrupt offer",
  );
  await B.evaluate(() =>
    t.room.transfers.accept(
      t.items().find((i) => i.state === "offered").id,
      "/dl",
    ),
  );
  await wait(
    B,
    () => t.items().filter((i) => i.state === "done").length === 2,
    null,
    "corrupt done",
  );
  assert.equal(await B.evaluate(() => t.store.rejected), 1);
  assert.equal(await B.evaluate(() => t.digest("/dl", "Corrupt.mp4")), shaC);

  // 4. Dropped link: Bravo leaves mid-transfer, rejoins and resumes from its partial file.
  const shaL = await A.evaluate(() =>
    t.file("/a/Long POV.mp4", 40 * 1024 * 1024, 6),
  );
  await A.evaluate(
    () => (t.room.transfers.limit.bytesPerSecond = 8 * 1024 * 1024),
  );
  await A.evaluate(() => t.offerTo("/a/Long POV.mp4", "Bravo"));
  await wait(
    B,
    () => t.items().some((i) => i.state === "offered"),
    null,
    "long offer",
  );
  await B.evaluate(() =>
    t.room.transfers.accept(
      t.items().find((i) => i.state === "offered").id,
      "/dl",
    ),
  );
  await wait(
    B,
    () =>
      t.items().some((i) => i.state === "receiving" && i.next > i.chunks * 0.3),
    null,
    "30 percent",
  );
  await B.evaluate(() => t.room.close());
  await wait(
    A,
    () => t.items().some((i) => i.state === "failed" && i.reason === "link"),
    null,
    "sender sees drop",
  );
  const kept = await B.evaluate(() => t.partBytes());
  assert.ok(kept > 10 * MiB, "partial kept: " + kept);
  await connect(B);
  await B.evaluate(() => t.room.setTransfers(true));
  await wait(
    A,
    () => t.room.targets().some((x) => x.name === "Bravo"),
    null,
    "Bravo back",
  );
  await A.evaluate(() => (t.room.transfers.limit.bytesPerSecond = 0));
  await A.evaluate(async () => {
    const failed = t.room.transfers.list().find((i) => i.state === "failed");
    const to = t.room.targets().find((x) => x.name === "Bravo").id;
    await t.room.transfers.retry(failed.id, to);
  });
  await wait(
    B,
    () => t.items().some((i) => i.state === "offered"),
    null,
    "resume offer",
  );
  await B.evaluate(() =>
    t.room.transfers.accept(
      t.items().find((i) => i.state === "offered").id,
      "/dl",
    ),
  );
  await wait(
    B,
    () =>
      t.items().some((i) => i.state === "done" && i.name === "Long POV.mp4"),
    null,
    "resumed",
    120000,
  );
  const resumed = await B.evaluate(
    () =>
      t.items().find((i) => i.name === "Long POV.mp4" && i.state === "done")
        .resumedFrom,
  );
  assert.ok(
    resumed * 64 * 1024 >= kept - 64 * 1024,
    `resumed at chunk ${resumed}`,
  );
  assert.equal(await B.evaluate(() => t.digest("/dl", "Long POV.mp4")), shaL);
  log(
    `resume continued at ${((resumed * 64) / 1024).toFixed(1)} MiB of 40 MiB`,
  );

  // 5. A v0.12-style member joins: playback works, transfers do not target it.
  const C = await open("Charlie");
  await C.evaluate(() => t.legacy(true));
  await connect(C);
  await wait(
    O,
    () => t.room.peerList().some((p) => p.name === "Charlie"),
    null,
    "Charlie listed",
  );
  const charlie = (await O.evaluate(() => t.room.peerList())).find(
    (p) => p.name === "Charlie",
  );
  assert.equal(charlie.transfer, false);
  await wait(
    A,
    () => t.room.peerList().some((p) => p.name === "Charlie"),
    null,
    "roster update",
  );
  assert.ok(
    !(await A.evaluate(() => t.room.targets().map((x) => x.name))).includes(
      "Charlie",
    ),
  );
  await O.evaluate(() => t.room.send({ type: "state", playing: false, t: 42 }));
  await wait(
    C,
    () => t.received.some((m) => m.type === "state" && m.t === 42),
    null,
    "legacy playback",
  );

  await browser.close();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("transfer-rtc: all checks passed");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
