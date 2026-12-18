import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHUNK,
  Hub,
  RateLimit,
  Transfers,
  chunkCount,
  frameHeader,
  parseCaps,
  parseXfer,
  sanitizeName,
  describe as describeItem,
} from "../ui/transfer.mts";
import { parseSyncMessage } from "../ui/sync.mts";
import { inviteDuration } from "../ui/room.mts";
import {
  addPoint,
  clockGuess,
  driftProbes,
  fromLegacy,
  legacyOffset,
  nudge,
  povTime,
  readAlign,
  resetDrift,
  target,
} from "../ui/align.mts";
import { memoryStore, pattern, sha256 } from "./memoryStore.mjs";

const tick = () => new Promise((r) => setImmediate(r));
async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw Error("Timed out: " + label);
    await tick();
  }
}

// A star network like a room: p0 organizer relays control and binary frames.
function room(n, opts = {}) {
  const peers = {};
  const up = new Set();
  const capable = new Set();
  const hub = new Hub((id) => capable.has(id));
  const wireJson = (m) => {
    const parsed = parseSyncMessage(JSON.stringify(m));
    assert.ok(parsed, "message must validate: " + JSON.stringify(m));
    return parsed;
  };
  const deliver = (list) => {
    for (const { to, m } of list) {
      if (to !== "p0" && !up.has(to)) continue;
      setImmediate(() => peers[to].t.control(wireJson(m)));
    }
  };
  const tamper = opts.tamper ?? ((_from, _to, b) => b);
  for (let k = 0; k < n; k++) {
    const id = "p" + k;
    const store = memoryStore({ label: id, ...(opts.stores?.[id] ?? {}) });
    const wire = {
      self: () => id,
      name: (x) => "Player " + x,
      send: (m) => {
        if (id === "p0") return deliver(hub.route("p0", wireJson(m)));
        if (!up.has(id)) return;
        setImmediate(() => up.has(id) && deliver(hub.route(id, wireJson(m))));
      },
      frame: async (to, bytes) => {
        if (id === "p0") {
          if (hub.frame("p0", bytes) !== to || !up.has(to))
            throw Error("Transfer route closed");
          const b = tamper(id, to, bytes);
          setImmediate(() => up.has(to) && peers[to].t.binary(b));
          return;
        }
        if (!up.has(id)) throw Error("Transfer channel closed");
        setImmediate(() => {
          if (!up.has(id)) return;
          const dest = hub.frame(id, bytes);
          if (!dest || (dest !== "p0" && !up.has(dest))) return;
          const b = tamper(id, dest, bytes);
          peers[dest].t.binary(b);
        });
      },
    };
    const t = new Transfers(wire, store);
    t.enabled = opts.disabled?.includes(id) ? false : true;
    peers[id] = { t, store };
    if (k) up.add(id);
    if (t.enabled && !opts.v12?.includes(id)) capable.add(id);
  }
  return {
    peers,
    hub,
    up,
    capable,
    drop(id) {
      up.delete(id);
      deliver(hub.drop(id));
      peers.p0.t.dropped(id);
      peers[id].t.dropped();
    },
    rejoin(id) {
      up.add(id);
    },
  };
}
const files = (o) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { files: v }]));
const only = (t, dir) => t.list().find((i) => i.dir === dir);

test("names, frames and messages from peers are validated", async () => {
  assert.equal(sanitizeName("C:\\clips\\My POV.MP4"), "My POV.mp4");
  assert.equal(sanitizeName("../../etc/a?b*.mkv"), "ab.mkv");
  for (const bad of [
    "CON.mp4",
    "lpt1.mov",
    ".x.mp4",
    "notes.exe",
    "folder/",
    "a.mp4.lnk",
  ])
    assert.equal(sanitizeName(bad), undefined, bad);
  const id = "ab".repeat(16);
  const sha = "c".repeat(64);
  const offer = {
    type: "xfer",
    op: "offer",
    id,
    to: "p2",
    name: "pov.mp4",
    size: 10,
    sha256: sha,
  };
  assert.equal(parseXfer(offer).name, "pov.mp4");
  assert.equal(
    parseXfer({ ...offer, name: "C:\\Users\\me\\pov.mp4" }),
    undefined,
    "no local paths",
  );
  assert.equal(parseXfer({ ...offer, name: "../pov.mp4" }), undefined);
  assert.equal(parseXfer({ ...offer, size: 2 ** 40 }), undefined);
  assert.equal(parseXfer({ ...offer, sha256: "x" }), undefined);
  assert.equal(parseXfer({ ...offer, to: "p9" }), undefined);
  assert.equal(
    parseXfer({ type: "xfer", op: "decline", id, reason: "nope" }),
    undefined,
  );
  assert.equal(
    parseXfer({ type: "xfer", op: "read", id, path: "C:/secret" }),
    undefined,
  );
  assert.equal(frameHeader(new Uint8Array(10)), undefined);
  const big = new Uint8Array(CHUNK + 57);
  big.set([0x41, 0x56, 0x46, 0x31]);
  assert.equal(frameHeader(big), undefined, "oversized frame");
});

test("mixed versions keep playback-only rooms working", () => {
  // v0.12 messages are unchanged and still parse.
  const team = {
    id: "00000000-0000-4000-8000-000000000000",
    name: "Team",
    roster: ["A"],
  };
  assert.deepEqual(
    parseSyncMessage(
      JSON.stringify({ type: "room", team, online: ["A", "B"] }),
    ),
    {
      type: "room",
      team,
      online: ["A", "B"],
    },
  );
  assert.deepEqual(parseSyncMessage('{"type":"state","playing":true,"t":5}'), {
    type: "state",
    playing: true,
    t: 5,
  });
  // v0.13 room messages add an optional peer list that v0.12 ignores.
  const peers = [{ id: "p0", name: "A", transfer: true }];
  assert.deepEqual(
    parseSyncMessage(
      JSON.stringify({ type: "room", team, online: ["A"], peers }),
    ).peers,
    peers,
  );
  assert.equal(
    parseSyncMessage(
      JSON.stringify({
        type: "room",
        team,
        online: ["A"],
        peers: [{ id: "x" }],
      }),
    ).peers,
    undefined,
  );
  // Capabilities below v13 are ignored, so a v0.12 peer stays playback-only.
  assert.equal(parseCaps({ type: "caps", v: 12, transfer: true }), undefined);
  assert.deepEqual(
    parseCaps({ type: "caps", v: 14, transfer: false, you: "p3" }),
    { type: "caps", v: 14, transfer: false, you: "p3" },
  );
});

test("three peers: direct and relayed transfers need consent and verify end to end", async () => {
  const a = pattern(CHUNK * 37 + 1234, 7);
  const b = pattern(CHUNK * 5 + 5, 9);
  const r = room(3, {
    stores: files({
      p1: { "/me/Alpha POV.mp4": a },
      p0: { "/org/Org POV.mp4": b },
    }),
  });
  const { p0, p1, p2 } = r.peers;
  // Member to member through the organizer relay.
  await p1.t.offer("p2", await p1.store.prepare("/me/Alpha POV.mp4"));
  // Organizer to member directly, at the same time.
  await p0.t.offer("p1", await p0.store.prepare("/org/Org POV.mp4"));
  await until(
    () =>
      only(p2.t, "in")?.state === "offered" &&
      only(p1.t, "in")?.state === "offered",
    "offers",
  );
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(
    p1.store.reads + p0.store.reads,
    0,
    "nothing is read before consent",
  );
  assert.equal(only(p2.t, "in").name, "Alpha POV.mp4");
  assert.equal(only(p2.t, "in").peerName, "Player p1");
  await p2.t.accept(only(p2.t, "in").id, "D:/received");
  await p1.t.accept(only(p1.t, "in").id, "E:/povs");
  await until(
    () =>
      only(p2.t, "in").state === "done" && only(p1.t, "in").state === "done",
    "both done",
  );
  await until(
    () =>
      only(p1.t, "out").state === "done" && only(p0.t, "out").state === "done",
    "senders confirmed",
  );
  assert.deepEqual(p2.store.folders.get("D:/received").get("Alpha POV.mp4"), a);
  assert.deepEqual(p1.store.folders.get("E:/povs").get("Org POV.mp4"), b);
  assert.equal(only(p2.t, "in").path, "D:/received/Alpha POV.mp4");
  assert.equal(p0.store.folders.size, 0, "relay stores nothing");
  assert.equal(r.hub.routes.size, 0, "routes close when done");
  assert.equal(describeItem(only(p1.t, "out")), "Delivered and verified");
});

test("declines without consent: disabled, unavailable, rate limited, space", async () => {
  const f = pattern(1000, 3);
  const r = room(3, {
    disabled: ["p2"],
    stores: files({ p1: { "/a.mp4": f } }),
  });
  const { p1 } = r.peers;
  const prepared = await p1.store.prepare("/a.mp4");
  await p1.t.offer("p2", prepared);
  await until(() => only(p1.t, "out").state === "declined", "unavailable");
  assert.equal(only(p1.t, "out").reason, "unavailable");
  // Recipient turned transfers off after the organizer saw it as capable.
  r.capable.add("p2");
  const second = await p1.t.offer("p2", prepared);
  await until(() => p1.t.items.get(second).state === "declined", "disabled");
  assert.equal(p1.t.items.get(second).reason, "disabled");
  // Space check before anything is opened.
  const s = room(2, {
    stores: { p1: { files: { "/a.mp4": f } }, p0: { free: 10 } },
  });
  await s.peers.p1.t.offer("p0", await s.peers.p1.store.prepare("/a.mp4"));
  await until(() => only(s.peers.p0.t, "in")?.state === "offered", "offer");
  await s.peers.p0.t.accept(only(s.peers.p0.t, "in").id, "C:/full");
  await until(() => only(s.peers.p1.t, "out").state === "declined", "space");
  assert.equal(only(s.peers.p1.t, "out").reason, "space");
  // Offer spam is limited by the organizer.
  const hub = new Hub(
    () => true,
    () => 1000,
  );
  const offer = (i) => ({
    type: "xfer",
    op: "offer",
    id: i.toString(16).padStart(32, "0"),
    to: "p2",
    name: "a.mp4",
    size: 1,
    sha256: "a".repeat(64),
  });
  const out = [1, 2, 3, 4].map((i) => hub.route("p1", offer(i)));
  assert.equal(out[3][0].m.reason, "rate", "at most three open offers");
  assert.equal(hub.frame("p2", new Uint8Array(60)), undefined);
});

test("corrupted chunks are rejected, resent and the final file verifies", async () => {
  const f = pattern(CHUNK * 12 + 99, 11);
  const r = room(3, {
    stores: { p1: { files: { "/c.mp4": f }, corrupt: new Set([3, 7]) } },
  });
  const { p1, p2 } = r.peers;
  await p1.t.offer("p2", await p1.store.prepare("/c.mp4"));
  await until(() => only(p2.t, "in")?.state === "offered", "offer");
  await p2.t.accept(only(p2.t, "in").id, "F:/x");
  await until(() => only(p2.t, "in").state === "done", "done");
  // Index 7 may be read before the rewind for index 3, in which case its damaged copy is never sent.
  assert.ok(
    p2.store.rejected >= 1 && p2.store.rejected <= 2,
    String(p2.store.rejected),
  );
  assert.deepEqual(p2.store.folders.get("F:/x").get("c.mp4"), f);
  // Corruption introduced on the relay is caught the same way.
  let hits = 0;
  const g = pattern(CHUNK * 6, 12);
  const t = room(3, {
    stores: { p1: { files: { "/d.mp4": g } } },
    tamper: (_from, to, b) => {
      if (to !== "p2" || hits++ !== 2) return b;
      const c = b.slice();
      c[c.length - 1] ^= 1;
      return c;
    },
  });
  await t.peers.p1.t.offer("p2", await t.peers.p1.store.prepare("/d.mp4"));
  await until(() => only(t.peers.p2.t, "in")?.state === "offered", "offer");
  await t.peers.p2.t.accept(only(t.peers.p2.t, "in").id, "G:/y");
  await until(
    () => only(t.peers.p2.t, "in").state === "done",
    "done after tamper",
  );
  assert.equal(t.peers.p2.store.rejected, 1);
  assert.deepEqual(t.peers.p2.store.folders.get("G:/y").get("d.mp4"), g);
});

test("dropped link keeps the partial file and resumes after reconnecting", async () => {
  const f = pattern(CHUNK * 200 + 7, 21);
  const r = room(3, { stores: files({ p1: { "/long.mp4": f } }) });
  const { p1, p2 } = r.peers;
  await p1.t.offer("p2", await p1.store.prepare("/long.mp4"));
  await until(() => only(p2.t, "in")?.state === "offered", "offer");
  await p2.t.accept(only(p2.t, "in").id, "H:/z");
  await until(() => only(p2.t, "in").next >= 60, "partway");
  r.drop("p2");
  await until(() => only(p1.t, "out").state === "failed", "sender sees drop");
  assert.equal(only(p1.t, "out").reason, "link");
  assert.equal(only(p2.t, "in").reason, "link");
  const kept = p2.store.parts.get("H:/z" + (await sha256(f))).length;
  assert.ok(kept >= 60 * CHUNK, "partial kept");
  assert.equal(r.hub.routes.size, 0);
  r.rejoin("p2");
  await p1.t.retry(only(p1.t, "out").id, "p2");
  await until(() => p2.t.list().some((i) => i.state === "offered"), "re-offer");
  await p2.t.accept(p2.t.list().find((i) => i.state === "offered").id, "H:/z");
  await until(
    () => p2.t.list().some((i) => i.state === "done"),
    "resumed done",
  );
  const done = p2.t.list().find((i) => i.state === "done");
  assert.ok(
    done.resumedFrom >= 60 && done.resumedFrom === Math.floor(kept / CHUNK),
  );
  assert.deepEqual(p2.store.folders.get("H:/z").get("long.mp4"), f);
  assert.ok(
    p1.store.reads < chunkCount(f.length) + 140,
    "resume skips verified chunks",
  );
});

test("duplicate names never overwrite and identical media is deduplicated", async () => {
  const f = pattern(CHUNK * 3, 31);
  const other = pattern(500, 32);
  const r = room(2, { stores: files({ p1: { "/x/pov.mp4": f } }) });
  const { p0, p1 } = r.peers;
  p0.store.folders.set("I:/in", new Map([["pov.mp4", other]]));
  await p1.t.offer("p0", await p1.store.prepare("/x/pov.mp4"));
  await until(() => only(p0.t, "in")?.state === "offered", "offer");
  await p0.t.accept(only(p0.t, "in").id, "I:/in");
  await until(() => only(p0.t, "in").state === "done", "done");
  assert.deepEqual(
    p0.store.folders.get("I:/in").get("pov.mp4"),
    other,
    "existing file untouched",
  );
  assert.deepEqual(p0.store.folders.get("I:/in").get("pov (2).mp4"), f);
  const reads = p1.store.reads;
  await p1.t.offer("p0", await p1.store.prepare("/x/pov.mp4"));
  await until(
    () => p0.t.list().some((i) => i.state === "offered"),
    "second offer",
  );
  await p0.t.accept(p0.t.list().find((i) => i.state === "offered").id, "I:/in");
  await until(() => p1.t.list().some((i) => i.state === "have"), "dedupe");
  assert.equal(p1.store.reads, reads, "no chunks sent for an existing copy");
  assert.equal(
    p0.t.list().find((i) => i.state === "have").path,
    "I:/in/pov (2).mp4",
  );
});

test("cancel from the recipient stops the sender and can discard the partial", async () => {
  const f = pattern(CHUNK * 120, 41);
  const r = room(2, { stores: files({ p1: { "/k.mp4": f } }) });
  const { p0, p1 } = r.peers;
  await p1.t.offer("p0", await p1.store.prepare("/k.mp4"));
  await until(() => only(p0.t, "in")?.state === "offered", "offer");
  await p0.t.accept(only(p0.t, "in").id, "J:/k");
  await until(() => only(p0.t, "in").next > 10, "partway");
  await p0.t.cancel(only(p0.t, "in").id, true);
  await until(
    () => only(p1.t, "out").state === "cancelled",
    "sender cancelled",
  );
  assert.equal(p0.store.parts.size, 0, "partial discarded");
  assert.equal(p0.store.folders.size, 0);
});

test("rate cap paces uploads", async () => {
  let now = 0;
  const slept = [];
  const lim = new RateLimit(
    1000,
    () => now,
    async (ms) => {
      slept.push(ms);
      now += ms;
    },
  );
  for (let i = 0; i < 5; i++) await lim.take(500);
  assert.ok(
    Math.abs(slept.reduce((a, b) => a + b, 0) - 2500) < 1,
    slept.join(),
  );
});

test("loopback protocol throughput with SHA-256 checks on both sides", async () => {
  const f = pattern(CHUNK * 512, 51); // 32 MiB
  const r = room(3, { stores: files({ p1: { "/perf.mp4": f } }) });
  const { p1, p2 } = r.peers;
  await p1.t.offer("p2", await p1.store.prepare("/perf.mp4"));
  await until(() => only(p2.t, "in")?.state === "offered", "offer");
  const start = performance.now();
  await p2.t.accept(only(p2.t, "in").id, "K:/p");
  await until(() => only(p2.t, "in").state === "done", "done", 60000);
  const s = (performance.now() - start) / 1000;
  console.log(
    `# relayed 32 MiB in ${s.toFixed(2)} s (${(32 / s).toFixed(1)} MiB/s, in-process, no network)`,
  );
  assert.deepEqual(p2.store.folders.get("K:/p").get("perf.mp4"), f);
});

test("POV alignment: drift, uncertainty, differing lengths and legacy offsets", () => {
  // v0.12 offsets keep their meaning.
  const legacy = readAlign(undefined, 2.5);
  assert.equal(povTime(legacy, 10), 12.5);
  assert.deepEqual(readAlign({ offset: "x" }, 1), fromLegacy(1));
  assert.deepEqual(
    readAlign({ offset: 1, drift: 0.5, ref: 0, method: "audio" }, 3),
    fromLegacy(3),
    "implausible drift rejected",
  );
  // Two audio anchors two minutes apart define drift.
  let a = addPoint(fromLegacy(0), {
    at: 100,
    offset: 4.0,
    method: "audio",
    uncertainty: 0.004,
    confidence: "high",
  });
  assert.equal(a.drift, 0);
  a = addPoint(a, {
    at: 220,
    offset: 4.06,
    method: "audio",
    uncertainty: 0.006,
    confidence: "medium",
  });
  assert.ok(Math.abs(a.drift - 0.0005) < 1e-9);
  assert.equal(a.confidence, "medium");
  assert.equal(a.uncertainty, 0.006);
  assert.ok(Math.abs(povTime(a, 340) - (340 + 4.12)) < 1e-9);
  assert.equal(legacyOffset(a, 220), 4.06);
  // A third anchor replaces the closer one and keeps the widest span.
  const b = addPoint(a, {
    at: 400,
    offset: 4.15,
    method: "audio",
    confidence: "high",
  });
  assert.deepEqual(
    b.points.map((p) => p.at),
    [100, 400],
  );
  // An implausible jump is treated as a new single anchor, not drift.
  const c = addPoint(a, { at: 300, offset: 9, method: "manual" });
  assert.equal(c.drift, 0);
  assert.equal(c.offset, 9);
  assert.equal(resetDrift(a, 220).drift, 0);
  assert.ok(
    Math.abs(nudge(fromLegacy(1), 50, 1 / 60).offset - (1 + 1 / 60)) < 1e-9,
  );
  // Differing recording lengths: the POV has no footage before its start or after its end.
  const late = fromLegacy(-30); // POV started 30 s after Main
  assert.equal(target(late, 10, 100), undefined);
  assert.equal(target(late, 40, 100), 10);
  assert.equal(target(late, 131, 100), undefined);
  assert.equal(
    driftProbes(late, 3000, 90),
    undefined,
    "short overlap cannot measure drift",
  );
  const probes = driftProbes(fromLegacy(0), 3000, 1800);
  assert.ok(probes && probes[1] - probes[0] > 1000 && probes[1] < 1800);
  // Clock evidence prefers creation times and stays wide.
  assert.deepEqual(
    clockGuess(
      { created: 1000, modified: 0, duration: 1 },
      { created: 990, modified: 0, duration: 1 },
    ),
    {
      offset: 10,
      uncertainty: 2,
      source: "creation",
    },
  );
  assert.deepEqual(
    clockGuess(
      { modified: 5000, duration: 3000 },
      { created: 1, modified: 4100, duration: 2000 },
    ),
    {
      offset: -100,
      uncertainty: 5,
      source: "modified",
    },
  );
  assert.equal(
    clockGuess(
      { created: 1, modified: 0, duration: 1 },
      { created: 90000, modified: 0, duration: 1 },
    ),
    undefined,
  );
});

test("joining without the recording: invites, needs, main info and renegotiation", () => {
  assert.equal(inviteDuration("AV12.2541.eyJ0eXBlIjoib2ZmZXIifQ=="), 2541);
  assert.equal(inviteDuration("AV13.10.abc"), 10);
  for (const bad of ["", "AV11.10.abc", "AV12.x.abc", "AV12.10", "AV12.-5.abc"])
    assert.equal(inviteDuration(bad), undefined, bad);
  assert.deepEqual(
    parseSyncMessage(
      '{"type":"caps","v":13,"transfer":true,"need":"download"}',
    ),
    {
      type: "caps",
      v: 13,
      transfer: true,
      you: undefined,
      need: "download",
    },
  );
  assert.equal(
    parseSyncMessage('{"type":"caps","v":13,"transfer":true,"need":"files"}'),
    undefined,
  );
  const sha = "d".repeat(64);
  assert.deepEqual(
    parseSyncMessage(
      JSON.stringify({
        type: "main",
        stream: true,
        download: true,
        name: "Match.mp4",
        size: 5,
        sha256: sha,
      }),
    ),
    {
      type: "main",
      stream: true,
      download: true,
      name: "Match.mp4",
      size: 5,
      sha256: sha,
    },
  );
  assert.deepEqual(
    parseSyncMessage('{"type":"main","stream":false,"download":false}'),
    { type: "main", stream: false, download: false },
  );
  assert.equal(
    parseSyncMessage(
      JSON.stringify({
        type: "main",
        stream: true,
        download: true,
        name: "D:\\vods\\Match.mp4",
        size: 5,
        sha256: sha,
      }),
    ),
    undefined,
    "no paths",
  );
  assert.equal(
    parseSyncMessage(
      JSON.stringify({
        type: "main",
        stream: true,
        download: true,
        name: "Match.mp4",
        size: 5,
      }),
    ),
    undefined,
  );
  assert.equal(
    parseSyncMessage(
      JSON.stringify({ type: "sdp", desc: { type: "offer", sdp: "v=0\r\n" } }),
    ).desc.type,
    "offer",
  );
  assert.equal(
    parseSyncMessage(
      JSON.stringify({ type: "sdp", desc: { type: "rollback", sdp: "v=0" } }),
    ),
    undefined,
  );
  assert.equal(
    parseSyncMessage(
      JSON.stringify({ type: "sdp", desc: { type: "offer", sdp: "x" } }),
    ),
    undefined,
  );
});

import { localSignal, readRoomSignal } from "../ui/sync.mts";
test("LAN fallback is opt-in and preserves existing ICE routes", () => {
  const line="a=candidate:42 1 udp 2122260223 sample.local 54545 typ host generation 0";
  const offer={type:"offer",sdp:"v=0\r\n"+line+"\r\n"};
  assert.deepEqual(readRoomSignal(localSignal(offer),"offer"),offer);
  const lan=readRoomSignal(localSignal(offer,"192.168.1.25"),"offer");
  assert.ok(lan.sdp.includes(line));
  assert.ok(lan.sdp.includes("192.168.1.25 54545 typ host"));
  assert.throws(()=>localSignal(offer,"8.8.8.8"));
  assert.throws(()=>localSignal(offer,"192.168.1.25\r\na=test"));
  assert.throws(()=>readRoomSignal(localSignal(offer),"answer"),/return code/);
  assert.throws(()=>readRoomSignal(localSignal({type:"answer",sdp:"v=0\r\n"}),"answer"),/no connection routes/);
});

import {parseLobby} from "../ui/lobby.mts";
test("short LAN codes validate endpoint, format and recording length",()=>{
  const secret="a".repeat(43)
  const code="AVLAN1:120:1:192.168.1.50:52001:"+secret
  assert.equal(inviteDuration(code),120)
  assert.equal(parseLobby(code).sharing,true)
  for(const bad of ["8.8.8.8","127.0.0.1","169.254.169.254","10.999.0.2","172.32.0.1","localhost"])
    assert.equal(parseLobby(code.replace("192.168.1.50",bad)),undefined)
  for(const bad of ["808","70000","-1","abc"])assert.equal(parseLobby(code.replace("52001",bad)),undefined)
  assert.equal(parseLobby(code.slice(0,-1)),undefined)
})

test("internet invites accept a canonical key and no supplied broker address",()=>{
  const code="AVNET1:120:1:"+"A".repeat(43)
  assert.equal(inviteDuration(code),120)
  assert.equal(parseLobby(code).online,true)
  assert.equal(parseLobby(code.replace(":1:",":0:")).sharing,false)
  for(const bad of [code+":example.org",code.slice(0,-1),code+"=",code.replace("120","0"),code.replace("120","604801"),code.replace(":1:",":2:"),code.slice(0,-1)+"B"])
    assert.equal(parseLobby(bad),undefined)
})
