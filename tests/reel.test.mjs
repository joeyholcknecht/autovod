import { test } from "node:test";
import assert from "node:assert/strict";
import { parseClips, toReel } from "../ui/reel.mts";
test("session and reel round trip, repeated import", () => {
  const original = {
    a: 2.25,
    b: 5,
    name: "Test",
    notes: "A note",
    map: "Map",
    mode: "Mode",
    type: "Type",
    result: "",
    source: "Local",
  };
  const clips = parseClips(JSON.stringify({ clips: [original] }), 9, []);
  assert.deepEqual(toReel(clips), [original]);
  assert.deepEqual(parseClips(JSON.stringify([original]), 9, clips), clips);
});
test("invalid cut aborts import", () =>
  assert.throws(() => parseClips('[{"a":1,"b":5},{"a":5,"b":10}]', 9, [])));

import { series } from "../ui/series.mts";
function period(a, map, left, right, label = "Hardpoint") {
  return {
    a,
    b: a + 12,
    label,
    readings: Array.from({ length: 12 }, (_, i) => ({
      t: a + i,
      left,
      right,
      map,
    })),
  };
}
test("map votes, earlier scores and map resets", () => {
  const earlier = period(30, 1, 8, 10);
  const r = series([
    period(0, 1, 30, 32),
    earlier,
    period(50, 2, 0, 0, "Search & Destroy"),
    period(70, 2, 0, 0, "Search & Destroy"),
    period(100, 2, 1, 0, "Search & Destroy"),
  ]);
  assert.deepEqual(
    r.chapters.map((c) => c.map),
    [1, 2],
  );
  assert.deepEqual(
    r.chapters[1].rounds.map((r) => r.t),
    [50, 100],
  );
  assert.ok(r.replays.has(earlier));
  assert.equal(r.samples.get(30).left, 8);
  assert.equal(r.samples.get(43), undefined);
});
test("ignore brief or conflicting map markers and keep legacy timelines usable", () => {
  const c = period(0, 1, 0, 0);
  c.readings[1].map = 2;
  assert.equal(series([c]).chapters[0].map, 1);
  c.readings.slice(0, 6).forEach((r) => (r.map = 2));
  assert.equal(series([c]).chapters.length, 0);
  assert.equal(series([{ a: 0, b: 20, label: "Gameplay" }]).chapters.length, 0);
});

import { detectHills, identify } from "../ui/hills.mts";
function ticks(count = 7) {
  return Array.from({ length: count * 60 }, (_, t) => ({
    t: t + 12,
    clock: 59 - (t % 60),
    arena: "Lotus",
    map: 1,
    left: Math.floor(t / 3),
    right: 0,
  }));
}
test("hill resets, point cycles and partial recordings", () => {
  const reads = ticks();
  const lotus = detectHills(reads, "Lotus");
  assert.equal(lotus.length, 7);
  assert.deepEqual(
    lotus.map((h) => h.point),
    [1, 2, 3, 4, 5, 6, 1],
  );
  assert.equal(lotus[6].rotation, 2);
  assert.equal(lotus[2].t, 132);
  assert.equal(detectHills(reads, "Sentry")[5].point, 1);
  assert.equal(detectHills(reads.slice(121), "Lotus")[0].point, undefined);
  assert.equal(detectHills(reads)[0].point, undefined);
});
test("occlusion, duplicate keyframes and replays do not invent hills", () => {
  const data = ticks(3);
  for (const r of data) if (r.t >= 72 && r.t < 132) delete r.clock;
  assert.deepEqual(
    detectHills(data, "Lotus").map((h) => h.point),
    [1, 3],
  );
  assert.deepEqual(detectHills(ticks(1).map((r) => ({ ...r, clock: 10 }))), []);
  const replay = ticks(1).map((r) => ({ ...r, t: r.t + 200 }));
  assert.equal(detectHills([...data, ...replay], "Lotus").length, 2);
});
test("map confidence, manual corrections and score obscured clocks", () => {
  const data = ticks(2);
  assert.equal(identify(data), "Lotus");
  assert.equal(
    identify(data.map((r, i) => ({ ...r, arena: i % 2 ? "Coal" : "Lotus" }))),
    undefined,
  );
  const clip = {
    label: "Hardpoint",
    a: 12,
    b: 132,
    readings: data.slice(0, 60),
    clocks: data.slice(60).map((r) => [r.t, r.clock]),
  };
  assert.equal(series([clip]).chapters[0].hills.length, 2);
  assert.equal(
    series([{ ...clip, label: "Hijack" }]).chapters[0].hills.length,
    0,
  );
  const ch = series([clip], {
    1: { name: "Custom", hills: [{ t: 14, point: 1, votes: 0 }] },
  }).chapters[0];
  assert.equal(ch.name, "Custom");
  assert.equal(ch.hills[0].t, 14);
});
test("a brief jump ahead in an intermission cannot hide the next map", () => {
  const ranges = [
    period(0, 3, 0, 0, "Hijack"),
    period(200, 5, 5, 5, "Search & Destroy"),
    period(400, 4, 0, 0),
  ];
  assert.deepEqual(
    series(ranges).chapters.map((c) => c.map),
    [3, 4],
  );
});

import { analyzeHardpoint } from "../ui/hardpoint.mts";
test("hardpoint points per hill, holds, breaks, contested, neutral and comparisons", () => {
  const readings = [];
  let left = 0;
  let right = 0;
  // Build 7 hills (420s) on Lotus:
  // Hill 1 (0..60): Left holds 0..30s (+30 L), 30..40s contested, 40..60s neutral
  // Hill 2 (60..120): Right holds 60..80s (+20 R), Left breaks at 80..120s (+40 L)
  // Hill 3..6 (120..360): Left holds +10 each
  // Hill 7 (P1 R2, 360..420): Right holds +15
  for (let t = 0; t < 420; t++) {
    const hill = Math.floor(t / 60);
    const s = t % 60;
    let contested = false;
    let clock = 59 - s;
    if (t > 0) {
      if (hill === 0) {
        if (s <= 30) left++;
        else if (s <= 40) {
          contested = true;
          clock = undefined;
        }
      } else if (hill === 1) {
        if (s >= 1 && s <= 20) right++;
        else if (s >= 21) left++;
      } else if (hill >= 2 && hill <= 5) {
        if (s >= 1 && s <= 10) left++;
      } else if (hill === 6) {
        if (s >= 1 && s <= 15) right++;
      }
    }
    const owner = hill === 0 && s >= 42 ? "neutral" : undefined;
    readings.push({ t, left, right, map: 1, arena: "Lotus", clock, contested, owner });
  }
  const ranges = [{ a: 0, b: 420, label: "Hardpoint", evidence: "Test", readings }];
  const { chapters, replays } = series(ranges);
  const hp = analyzeHardpoint(chapters[0], ranges, replays, false);
  assert.equal(hp.hills.length, 7);
  assert.equal(hp.hills[0].leftPoints, 30);
  assert.equal(hp.hills[0].rightPoints, 0);
  assert.equal(hp.hills[0].outcome, "left-hold");
  assert.equal(hp.hills[0].contestedSeconds, 10);
  assert.equal(hp.hills[0].contestedStart, 31);
  assert.equal(hp.hills[0].neutralSeconds, 18);

  assert.equal(hp.hills[1].leftPoints, 39);
  assert.equal(hp.hills[1].rightPoints, 20);
  assert.equal(hp.hills[1].outcome, "split");
  assert.equal(hp.hills[1].firstCapture, "right");
  assert.equal(hp.hills[1].brokenBy, "left");
  assert.equal(hp.hills[1].breakTime, 81);
  assert.equal(hp.hills[1].timeToBreak, 20);
  assert.equal(hp.efficiency.avgBreakLeft, 20);
  assert.equal(hp.hills[5].holdStreak, 4);
  assert.equal(hp.hills[6].holdStreak, 1);
  assert.match(buildHardpointCsv(chapters, ranges, replays), /right,1,left,81,20,,standard/);
  assert.match(buildCoachingBrief(chapters, ranges, replays), /broke after 20s/);

  assert.equal(hp.rotations.length, 2);
  assert.equal(hp.rotations[0].leftPoints, 109);
  assert.equal(hp.rotations[0].rightPoints, 20);
  assert.equal(hp.rotations[1].leftPoints, 0);
  assert.equal(hp.rotations[1].rightPoints, 15);
  assert.equal(hp.pointComparisons[0].rotations.length, 2);
  assert.equal(hp.totalLeft + hp.boundaryLeft + hp.uncertainLeft, 109);
  assert.equal(hp.totalRight + hp.boundaryRight + hp.uncertainRight, 35);
  assert.equal(hp.efficiency.leftFirsts, 5);
  assert.equal(hp.efficiency.rightFirsts, 2);
  assert.equal(hp.efficiency.leftHolds, 5);
  assert.equal(hp.efficiency.leftBreaks, 1);
  assert.equal(hp.efficiency.avgCaptureLeft, 1);
});

import { buildHeatmap } from "../ui/minimap.mts";
test("minimap heatmap bins positions and detects sustained spawn flips", () => {
  const readings = [];
  for (let t = 0; t < 20; t++) {
    // Left starts West (x=20..25) for t=0..9, then flips East (x=75..80) for t=10..19.
    // Right stays mid (x=48..52) -> should NOT trigger noisy flips.
    const lx = t < 10 ? 22 : 78;
    readings.push({
      t,
      left: t,
      right: 0,
      map: 1,
      arena: "Lotus",
      clock: 59 - t,
      pos_l: [
        [lx, 50],
        [lx + 2, 52],
      ],
      pos_r: [
        [49, 50],
        [51, 51],
      ],
    });
  }
  const ranges = [{ a: 0, b: 20, label: "Hardpoint", evidence: "Test", readings }];
  const { chapters, replays } = series(ranges);
  const hm = buildHeatmap(chapters[0], ranges, replays, 5);
  assert.equal(hm.leftFrames, 20);
  assert.equal(hm.leftWestPct, 50);
  assert.equal(hm.leftProfile.midPct, 100);
  assert.equal(hm.leftProfile.style, "Stacked");
  assert.equal(hm.flips.length, 1);
  assert.equal(hm.flips[0].side, "left");
  assert.equal(hm.flips[0].from, "West");
  assert.equal(hm.flips[0].to, "East");
  assert.equal(hm.flips[0].t, 10);
  assert.equal(hm.live.left.length, 2);
});

import { analyzeHijack, analyzeSnD } from "../ui/modes.mts";
test("S&D round breakdown and Hijack scoring runs", () => {
  const sndReads = [
    ...Array.from({ length: 10 }, (_, i) => ({ t: i, left: 0, right: 0, map: 2 })),
    ...Array.from({ length: 10 }, (_, i) => ({ t: 10 + i, left: 1, right: 0, map: 2 })),
    ...Array.from({ length: 10 }, (_, i) => ({ t: 20 + i, left: 1, right: 1, map: 2 })),
  ];
  const sndRanges = [{ a: 0, b: 30, label: "Search & Destroy", evidence: "Test", readings: sndReads }];
  const sndSeries = series(sndRanges);
  const snd = analyzeSnD(sndSeries.chapters[0], sndRanges, sndSeries.replays);
  assert.equal(snd.rounds.length, 3);
  assert.equal(snd.rounds[0].winner, "left");
  assert.equal(snd.rounds[1].winner, "right");
  assert.equal(snd.rounds[2].winner, undefined);

  const hijReads = [
    { t: 0, left: 0, right: 0, map: 3 },
    { t: 1, left: 0, right: 0, map: 3 },
    { t: 2, left: 3, right: 0, map: 3 },
    { t: 3, left: 3, right: 0, map: 3 },
    { t: 4, left: 3, right: 0, map: 3 },
    { t: 5, left: 6, right: 0, map: 3 },
    { t: 8, left: 6, right: 0, map: 3 },
    { t: 10, left: 6, right: 4, map: 3 },
  ];
  const hijRanges = [{ a: 0, b: 12, label: "Hijack", evidence: "Test", readings: hijReads }];
  const hijSeries = series(hijRanges);
  const hij = analyzeHijack(hijSeries.chapters[0], hijRanges, hijSeries.replays);
  assert.equal(hij.totalLeft, 6);
  assert.equal(hij.totalRight, 4);
  assert.equal(hij.runs.length, 2);
});

import { seriesScore } from "../ui/series.mts";
test("cross-map color swap detection and series score tally", () => {
  const m1 = {
    a: 0,
    b: 12,
    label: "Hardpoint",
    readings: Array.from({ length: 10 }, (_, i) => ({
      t: i,
      left: i === 9 ? 250 : i,
      right: 100,
      map: 1,
      colors: [170, 176, 80, 150],
    })),
  };
  // Map 2 swaps Left/Right colors and Right (Team A!) wins 6-2
  const m2 = {
    a: 20,
    b: 32,
    label: "Search & Destroy",
    readings: Array.from({ length: 10 }, (_, i) => ({
      t: 20 + i,
      left: 2,
      right: i === 9 ? 6 : 2,
      map: 2,
      colors: [80, 150, 170, 176],
    })),
  };
  const { chapters } = series([m1, m2], {}, { a: "FaZe", b: "C9", focus: "a" });
  assert.equal(chapters[0].swapped, undefined);
  assert.deepEqual(chapters[0].teams, ["FaZe", "C9"]);
  assert.equal(chapters[0].focus, "left");
  assert.equal(chapters[1].swapped, true);
  assert.deepEqual(chapters[1].teams, ["C9", "FaZe"]);
  assert.equal(chapters[1].focus, "right");
  assert.deepEqual(seriesScore(chapters), { winsA: 2, winsB: 0 });
});

import { summarizeLibrary } from "../ui/library.mts";
test("cross-session library filters scrims/matches and computes veto recommendations", () => {
  const makeEntry = (id, matchType, focus, leftScore, rightScore, arena) => ({
    id,
    path: `C:\\vods\\${id}.mp4`,
    exists: true,
    data: {
      matchType,
      seriesTeams: { a: "FaZe", b: "OpTic", focus },
      ranges: [
        {
          a: 0,
          b: 20,
          label: "Hardpoint",
          evidence: "Test",
          readings: Array.from({ length: 10 }, (_, i) => ({
            t: i,
            left: i === 9 ? leftScore : i,
            right: i === 9 ? rightScore : i,
            map: 1,
            arena,
          })),
        },
      ],
      clips: [],
    },
  });
  const entries = [
    makeEntry("m1", "match", "a", 250, 180, "Lotus"),
    makeEntry("m2", "match", "a", 250, 210, "Lotus"),
    makeEntry("s1", "scrim", "a", 140, 250, "Munition"),
  ];
  const all = summarizeLibrary(entries);
  assert.equal(all.sessions.length, 3);
  assert.equal(all.aggregates[0].name, "Lotus");
  assert.equal(all.aggregates[0].focusWins, 2);
  assert.equal(all.aggregates[0].recommendation, "Pick");
  assert.equal(all.aggregates[1].recommendation, "Low sample");

  const scrimsOnly = summarizeLibrary(entries, { matchType: "scrim" });
  assert.equal(scrimsOnly.sessions.length, 1);
  assert.equal(scrimsOnly.sessions[0].id, "s1");
});

import { analyzeCombat } from "../ui/combat.mts";
test("combat analytics detects traded/untraded deaths and team wipes", () => {
  const reads = [
    { t: 0, left: 0, right: 0, map: 1, alive_l: 0b1111, alive_r: 0b1111 },
    // Left P1 dies at t=1, Right P2 dies at t=3 -> traded!
    { t: 1, left: 0, right: 0, map: 1, alive_l: 0b1110, alive_r: 0b1111 },
    { t: 3, left: 0, right: 0, map: 1, alive_l: 0b1110, alive_r: 0b1101 },
    { t: 9, left: 0, right: 0, map: 1, alive_l: 0b1110, alive_r: 0b1111 },
    // Left P2 dies at t=10 with no opposing death within 5s -> untraded!
    { t: 10, left: 0, right: 0, map: 1, alive_l: 0b1100, alive_r: 0b1111 },
    // Right gets wiped at t=18
    { t: 16, left: 0, right: 0, map: 1, alive_l: 0b1100, alive_r: 0b1111 },
    { t: 18, left: 0, right: 0, map: 1, alive_l: 0b1100, alive_r: 0b0000 },
  ];
  const ranges = Array.from({ length: 1 }, () => ({
    a: 0,
    b: 25,
    label: "Hardpoint",
    evidence: "Test",
    readings: [
      ...reads,
      ...Array.from({ length: 5 }, (_, i) => ({
        t: 19 + i,
        left: 0,
        right: 0,
        map: 1,
        alive_l: 0b1111,
        alive_r: 0b1111,
      })),
    ],
  }));
  const { chapters, replays } = series(ranges);
  const c = analyzeCombat(chapters[0], ranges, replays);
  assert.equal(c.deathsL, 2);
  assert.equal(c.tradedL, 1);
  assert.equal(c.untradedL, 1);
  assert.equal(c.playersL[0].traded, 1);
  assert.equal(c.playersL[1].untraded, 1);
  assert.deepEqual(c.wipesR, [18]);
});

test("minimap death spots correlate disappeared marker with death event", () => {
  const reads = Array.from({ length: 10 }, (_, t) => ({
    t,
    left: 0,
    right: 0,
    map: 1,
    arena: "Lotus",
    alive_l: t >= 5 ? 0b1110 : 0b1111,
    alive_r: 0b1111,
    pos_l: t >= 5 ? [[20, 30]] : [[20, 30], [72, 64]],
    pos_r: [[80, 50]],
  }));
  const ranges = [{ a: 0, b: 10, label: "Hardpoint", evidence: "Test", readings: reads }];
  const { chapters, replays } = series(ranges);
  const hm = buildHeatmap(chapters[0], ranges, replays);
  assert.equal(hm.deaths.length, 1);
  assert.equal(hm.deaths[0].t, 5);
  assert.equal(hm.deaths[0].x, 72);
  assert.equal(hm.deaths[0].y, 64);
  assert.equal(hm.deaths[0].traded, false);
});

import { buildCoachingBrief } from "../ui/brief.mts";
test("coaching brief formats observed series, Hardpoint, and trade metrics", () => {
  const reads = Array.from({ length: 60 }, (_, t) => ({
    t,
    left: Math.min(25, t),
    right: 0,
    map: 1,
    arena: "Lotus",
    clock: 59 - t,
    alive_l: 0b1111,
    alive_r: t === 10 ? 0b1110 : 0b1111,
  }));
  const ranges = [{ a: 0, b: 60, label: "Hardpoint", evidence: "Test", readings: reads }];
  const { chapters, replays } = series(ranges, {}, { a: "FaZe", b: "OpTic" });
  const text = buildCoachingBrief(chapters, ranges, replays, { a: "FaZe", b: "OpTic" }, "scrim");
  assert.match(text, /autovod COACHING BRIEF \(Scrim\)/);
  assert.match(text, /Map 1: Lotus \(Hardpoint\)/);
  assert.match(text, /Score attributed \(FaZe – OpTic\): 25 – 0/);
  assert.match(text, /Trades: FaZe 0\/0, OpTic 0\/1 \(0%\)/);
});

import { buildHardpointCsv } from "../ui/brief.mts";
import { searchLibraryClips } from "../ui/library.mts";
test("cross-session clip search and Hardpoint CSV export", () => {
  const reads = Array.from({ length: 60 }, (_, t) => ({
    t,
    left: Math.min(18, t),
    right: 0,
    map: 1,
    arena: "Lotus",
    clock: 59 - t,
  }));
  const ranges = [{ a: 0, b: 60, label: "Hardpoint", evidence: "Test", readings: reads }];
  const { chapters, replays } = series(ranges, {}, { a: "FaZe", b: "OpTic" });
  const csv = buildHardpointCsv(chapters, ranges, replays);
  assert.match(csv, /^Map,Arena,LeftTeam,RightTeam,Hill/);
  assert.match(csv, /1,Lotus,FaZe,OpTic,P1,1,0,60,18,0,left-hold/);

  const hits = searchLibraryClips(
    [
      {
        id: "v1:a",
        path: "C:\\vods\\a.mp4",
        exists: true,
        data: {
          matchType: "scrim",
          seriesTeams: { a: "FaZe", b: "OpTic" },
          ranges: [],
          clips: [
            { a: 10, b: 16, label: "P2 break", evidence: "Manual", note: "Simp 2-piece" },
            { a: 30, b: 36, label: "Spawn flip", evidence: "Analytics" },
          ],
        },
      },
    ],
    { query: "simp", matchType: "scrim" },
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].clip.label, "P2 break");
});

import { decodeSignal, encodeSignal, parseSyncMessage } from "../ui/sync.mts";
test("P2P sync signal encoding and message validation", () => {
  const code = encodeSignal({ type: "offer", sdp: "v=0\r\no=- 123 2 IN IP4 127.0.0.1" });
  const dec = decodeSignal(code);
  assert.equal(dec.type, "offer");
  assert.throws(() => decodeSignal("not-base64"));
  assert.deepEqual(parseSyncMessage('{"type":"state","playing":true,"t":42.5}'), {
    type: "state",
    playing: true,
    t: 42.5,
  });
  assert.equal(parseSyncMessage('{"type":"state","playing":"yes"}'), undefined);
  assert.equal(
    parseSyncMessage('{"type":"comment","comment":{"t":12,"text":"@simp rotate"}}').comment.text,
    "@simp rotate",
  );
});

test("minimap heatmap filters by First 15s, Holding, and Breaking", () => {
  const reads = Array.from({ length: 25 }, (_, t) => ({
    t,
    left: t,
    right: 0,
    map: 1,
    arena: "Lotus",
    clock: 59 - t,
    owner: t < 15 ? "left" : "right",
    pos_l: [[20, 50]],
    pos_r: [[80, 50]],
  }));
  const ranges = [{ a: 0, b: 25, label: "Hardpoint", evidence: "Test", readings: reads }];
  const { chapters, replays } = series(ranges);
  assert.equal(
    buildHeatmap(chapters[0], ranges, replays, 0, { phase: "early15" }).leftFrames,
    15,
  );
  assert.equal(
    buildHeatmap(chapters[0], ranges, replays, 0, { phase: "holding", side: "left" }).leftFrames,
    15,
  );
  assert.equal(
    buildHeatmap(chapters[0], ranges, replays, 0, { phase: "breaking", side: "left" }).leftFrames,
    10,
  );
});

test("hardpoint guards against gaps, rollbacks, replays and boundary ticks", () => {
  const r1 = Array.from({ length: 60 }, (_, t) => ({
    t,
    left: Math.min(20, t),
    right: 0,
    map: 1,
    arena: "Lotus",
    clock: 59 - t,
  }));
  // Boundary +1 left at t=60, then 20s broadcast gap (70..90) with +15 right, then replay at 130..150
  const r2a = Array.from({ length: 10 }, (_, i) => ({
    t: 60 + i,
    left: 21,
    right: 0,
    map: 1,
    arena: "Lotus",
    clock: 59 - i,
  }));
  const r2b = Array.from({ length: 30 }, (_, i) => ({
    t: 90 + i,
    left: 21,
    right: 15,
    map: 1,
    arena: "Lotus",
    clock: 29 - i,
  }));
  const replayReads = Array.from({ length: 20 }, (_, i) => ({
    t: 130 + i,
    left: 5,
    right: 0,
    map: 1,
    arena: "Lotus",
    clock: 50 - i,
  }));
  const ranges = [
    { a: 0, b: 70, label: "Hardpoint", evidence: "Test", readings: [...r1, ...r2a] },
    { a: 70, b: 90, label: "Broadcast", evidence: "Gap" },
    { a: 90, b: 120, label: "Hardpoint", evidence: "Test", readings: r2b },
    { a: 130, b: 150, label: "Hardpoint", evidence: "Replay", readings: replayReads },
  ];
  const { chapters, replays } = series(ranges);
  assert.equal(replays.size, 1);
  const hp = analyzeHardpoint(chapters[0], ranges, replays, false);
  assert.equal(hp.boundaryChanges.length, 1);
  assert.equal(hp.boundaryChanges[0].left, 1);
  assert.equal(hp.hills[1].rightPoints, 0);
  assert.equal(hp.hills[1].uncertainRight, 15);
  assert.equal(hp.hills[1].outcome, "unknown");
  assert.equal(hp.hills[1].unknownIntervals[0].reason, "Broadcast gap");
});

function scoringRun() {
  return Array.from({length: 60}, (_, t) => ({
    t, map: 1, arena: "Lotus", clock: 59 - t, left: t, right: 0,
  }));
}

function reviewRun(readings, fast = false) {
  const ranges = [{a: 0, b: 60, label: "Hardpoint", readings}];
  const {chapters, replays} = series(ranges);
  return analyzeHardpoint(chapters[0], ranges, replays, fast);
}

test("isolated OCR errors are seekable and manual corrections are preserved", () => {
  const reads = scoringRun();
  reads[12].right = 2;
  reads[30].left = 4;
  const hp = reviewRun(reads);
  assert.deepEqual(hp.hills[0].rejectedScores, [12, 30]);
  assert.equal(hp.totalLeft, 59);
  assert.equal(hp.totalRight, 0);
  assert.equal(reads[12].right, 2);
  reads[12].original = [12, 0];
  assert.deepEqual(reviewRun(reads).hills[0].rejectedScores, [30]);
});

test("missing footage cannot earn a hold or time a break across the gap", () => {
  const reads = scoringRun().filter(r => r.t < 15 || r.t >= 22);
  assert.equal(reviewRun(reads).efficiency.leftHolds, 0);
  for (const r of reads.slice(15)) { r.left = 14; r.right = r.t - 14; }
  const hp = reviewRun(reads);
  assert.equal(hp.hills[0].outcome, "split");
  assert.equal(hp.hills[0].timeToBreak, undefined);
  assert.equal(hp.efficiency.rightBreaks, 0);
});

test("quick mode suppresses precise metrics in review, coaching and CSV", () => {
  const reads = scoringRun();
  reads[1].contested = true;
  const hp = reviewRun(reads, true);
  assert.equal(hp.hills[0].firstCapture, undefined);
  assert.equal(hp.totalContestedSeconds, 0);
  assert.equal(hp.efficiency.leftHolds, 0);
  const ranges = [{a: 0, b: 60, label: "Hardpoint", readings: reads}];
  const {chapters, replays} = series(ranges);
  assert.match(buildHardpointCsv(chapters, ranges, replays, true), /unknown,,,100,,,,,,,quick/);
  assert.match(buildCoachingBrief(chapters, ranges, replays, undefined, undefined, true), /quick estimate/);
});

test("flat scores and noisy owner colors cannot establish neutral or a break", () => {
  const reads = scoringRun();
  reads[0].owner = "right";
  assert.equal(reviewRun(reads).hills[0].brokenBy, undefined);
  for (const r of reads) r.left = 0;
  assert.equal(reviewRun(reads).hills[0].outcome, "unknown");
});

test("accelerated recap is excluded even without a preceding gameplay chapter", () => {
  const reads = scoringRun().slice(0, 20);
  const cut = {a: 0, b: 20, label: "Hardpoint", readings: reads};
  for (const r of reads) r.left = Math.floor(r.t / 2) * 8;
  assert.ok(series([cut]).replays.has(cut));
  for (const r of reads) r.left = Math.floor(r.t / 6) * 6;
  assert.equal(series([cut]).replays.size, 0);
});

import { analyzeRotations } from "../ui/rotations.mts";

function transitionFixture() {
  const ch = { map: 1, start: 0, end: 120, mode: "Hardpoint", hills: [{t:0},{t:60}] };
  const readings = Array.from({length:120}, (_,t) => {
    const pos_l = [[t < 60 ? 25 : 70,50]];
    if (t >= 51 && t <= 53) pos_l.push([65+t-51,50]);
    if (t >= 16 && t <= 18 || t >= 63 && t <= 65)
      pos_l.push([90 - (t >= 63 ? t-63 : t-16)*2,50]);
    return {t,map:1,owner:"left",pos_l,pos_r:[[70,50]]};
  });
  return {ch,cut:{a:0,b:120,label:"Hardpoint",readings}};
}

test("early setup requires sustained movement and spawn estimates require recurrence", () => {
  const {ch,cut} = transitionFixture();
  const [h] = analyzeRotations(ch,[cut],new Set());
  assert.deepEqual(h.left,{t:51,early:true});
  assert.equal(h.right.early,false);
  assert.equal(h.right.t,undefined);
  assert.deepEqual(h.events.map(e => [e.side,e.t,e.near]),[["left",63,true]]);
  cut.readings.splice(16,3);
  assert.equal(analyzeRotations(ch,[cut],new Set())[0].events.length,0);
});

test("rotation analysis rejects quick scans, replays, sparse evidence and skipped hills", () => {
  const {ch,cut} = transitionFixture();
  assert.deepEqual(analyzeRotations(ch,[cut],new Set(),true),[]);
  assert.equal(analyzeRotations(ch,[cut],new Set([cut]))[0].center,undefined);
  cut.readings.splice(50,6);
  assert.equal(analyzeRotations(ch,[cut,cut],new Set())[0].left,undefined);
  ch.hills[1].t = 80;
  assert.equal(analyzeRotations(ch,[cut],new Set())[0].center,undefined);
});

import { playerPath, playerGrid } from "../ui/players.mts";
test("player tracks isolate slots, reject isolated jumps and exclude replay time", () => {
  const {ch,cut}=transitionFixture();
  const track={start:0,end:120,frames:[0,1,2,3,4,5].map(i=>[[1,i===2?300:100+i,90],[2,400,100]])};
  const path=playerPath(track,1,ch,[cut],new Set());
  assert.deepEqual(path.map(p=>p.t),[0,.5,1.5,2,2.5]);
  assert.deepEqual(playerGrid(path)[26],{count:5,t:0});
  assert.equal(playerPath(track,2,ch,[cut],new Set()).length,6);
  assert.deepEqual(playerPath(track,1,ch,[cut],new Set([cut])),[]);
  assert.deepEqual(playerPath(track,1,{...ch,end:100},[cut],new Set()),[]);
});

import { highlights } from "../ui/highlights.mts";

test("break suggestions respect source bounds, replay exclusions and scan mode",()=>{
  const readings=scoringRun();
  for(const r of readings) {
    r.left=Math.min(10,r.t);
    r.right=Math.max(0,r.t-10);
  }
  const c={a:0,b:60,label:"Hardpoint",readings};
  const {chapters:[ch]}=series([c]);
  const picks=highlights(ch,[c],new Set(),14);
  assert.deepEqual(picks.map(p=>[p.kind,p.event,p.a,p.b]),[["Break",11,3,14]]);
  assert.deepEqual(highlights(ch,[c],new Set([c]),60),[]);
  assert.deepEqual(highlights(ch,[c],new Set(),60,true),[]);
  assert.equal(highlights(ch,[{...c,readings:scoringRun()}],new Set(),60)[0].kind,"Hold");
});

test("combat suggestions require sustained evidence and corrected roster scans",()=>{
  const readings=scoringRun().map(r=>({...r,alive_l:r.t<12?15:0,alive_r:15}));
  const c={a:0,b:60,label:"Gameplay",readings};
  const ch={map:1,start:0,end:60,mode:"Gameplay",hills:[]};
  const find=()=>highlights(ch,[c],new Set(),60);
  assert.deepEqual(find().map(p=>p.kind),["Wipe"]);
  assert.deepEqual(highlights(ch,[c],new Set(),60,false,false),[]);
  for(const r of readings.slice(12))r.alive_l=14;
  assert.match(find()[0].label,/#1 untraded/);
  readings[13].alive_l=15;
  assert.deepEqual(find(),[]);
});

test("S&D clutch requires sustained 1v2 and a confirmed round win",()=>{
  const readings=scoringRun().map(r=>({...r,left:r.t<20?0:1,alive_l:r.t<10?15:1,alive_r:3}));
  const ch={map:1,start:0,end:60,mode:"Search & Destroy",hills:[]};
  const c={a:0,b:60,label:ch.mode,readings};
  const find=()=>highlights(ch,[c],new Set(),60).filter(p=>p.kind==="Clutch");
  assert.equal(find()[0].event,20);
  readings[17].alive_l=0;
  assert.deepEqual(find(),[]);
});

test("portrait crop survives JSON reel interchange",()=>{
  const clips=parseClips('[{"a":0,"b":2,"name":"Crop","cropX":0}]',3,[]);
  assert.equal(clips[0].cropX,0);
  assert.equal(toReel(clips)[0].cropX,0);
});

import {indexReviews, coachingMaps, summarizeCoaching} from "../ui/coaching.mts";
function coachEntry(id,team="Blue",opponent="Gold") {
  return {id,path:id+".mp4",exists:true,data:{clips:[],seriesTeams:{a:team,b:opponent},
    ranges:[{a:0,b:60,label:"Hardpoint",readings:scoringRun()}]}};
}
test("coaching uses distinct VODs, normalized identity, overrides and observed denominators",()=>{
  const a=coachEntry("a"," BLUE "),b=coachEntry("b","Gold","Blue");
  const c=coachEntry("c","","");
  const quick=coachEntry("quick"),missing=coachEntry("missing");
  quick.data.fast=true; missing.exists=false;
  const sessions=indexReviews([a,a,b,c,quick,missing]);
  const maps=coachingMaps(sessions,"blue");
  assert.deepEqual(maps.map(m=>m.session.entry.id),["a","b"]);
  const get=ms=>summarizeCoaching(ms).find(m=>m.label==="Points · Lotus P1");
  const point=get(maps);
  assert.deepEqual([point.success,point.total,point.sessions,point.weak],[59,118,2,1]);
  const overridden=get(coachingMaps(sessions,"blue",{a:"skip",c:"b"}));
  assert.equal(overridden.weak,2);
  assert.equal(overridden.events[1].source.session.entry.id,"c");
  assert.equal(overridden.events[1].t,0);
  assert.equal(coachingMaps(sessions,"").length,0);
  assert.equal(coachingMaps(indexReviews([coachEntry("x","Blue","Blue")]),"Blue").length,0);
});

test("coaching accounts for side swaps and separates named map overrides",()=>{
  const e=coachEntry("swap");
  for(const r of e.data.ranges[0].readings) r.colors=[170,176,80,150];
  e.data.ranges.push({a:65,b:80,label:"Search & Destroy",readings:Array.from({length:15},(_,i)=>({
    t:65+i,map:2,left:0,right:i<10?0:1,colors:[80,150,170,176]}))});
  const rounds=(manual={})=>summarizeCoaching(coachingMaps(indexReviews([e]),"Blue",manual)).find(m=>m.label==="S&D rounds");
  assert.equal(rounds().success,1);
  assert.equal(rounds({swap:"a"}).success,1);
  assert.equal(rounds({swap:"b"}).success,0);
  e.data.edits={2:{teams:["Blue","Gold"]}};
  assert.equal(rounds().success,0);
});
test("coaching skips unverifiable trades and low coverage points",()=>{
  const e=coachEntry("trade");
  const rows=e.data.ranges[0].readings;
  for(const r of rows){ r.alive_l=r.t<10?15:14;r.alive_r=15; }
  rows.splice(25,18);
  const metrics=()=>summarizeCoaching(coachingMaps(indexReviews([e]),"Blue"));
  assert.ok(!metrics().some(m=>m.label.startsWith("Points")||m.label==="Traded deaths"));
  e.data.objectiveVersion=2;
  assert.equal(metrics().find(m=>m.label==="Traded deaths").success,0);
});

import { confidence, agreement, checkKey } from "../ui/coaching.mts";
import { scanPlayerMaps } from "../ui/players.mts";

test("confidence measures usable evidence separately from outcome and checked agreement",()=>{
  const entry=coachEntry("verified");
  const metric=()=>summarizeCoaching(coachingMaps(indexReviews([entry]),"Blue")).find(m=>m.label==="Holds");
  assert.equal(confidence(metric()),"100%");
  const rows=entry.data.ranges[0].readings;
  rows[10].original=[99,0];
  rows.splice(20,1);
  rows.push(rows[5]);
  const m=metric();
  assert.equal(m.success,1);
  assert.equal(m.readable,58);
  assert.equal(confidence(m),"97%");
  assert.equal(agreement(m,{}),"No checks yet");
  assert.equal(agreement(m,{[checkKey(m.events[0])]:false}),"0% (0/1)");
  assert.equal(confidence({expected:0,readable:0}),"—");
});
test("multi-map tracking batches fresh chapter bounds and saves completed maps only",async()=>{
  const maps=[{map:1,start:2,end:34},{map:3,start:50,end:80}];
  const calls=[],saved=[],steps=[];
  const run=cancel=>scanPlayerMaps(maps,async(t,n)=>{calls.push([t,n]);return [[]];},
    cancel,(_,p)=>steps.push(p),(id,track)=>saved.push([id,track.frames.length]));
  assert.ok(await run(()=>false));
  assert.deepEqual(calls,[[2,30],[32,2],[50,30]]);
  assert.deepEqual(saved,[[1,64],[3,60]]);
  assert.equal(steps.at(-1),100);
  saved.length=0;
  assert.equal(await run(()=>saved.length>0),false);
  assert.deepEqual(saved,[[1,64]]);
});

import { arenaName, arenas, layers } from "../ui/maps.mts";
test("MW4 catalogue handles aliases and omits unavailable objective layers",()=>{
  assert.equal(arenas.length,9);
  assert.equal(arenaName("ReactorU92"),"Reactor U92");
  assert.equal(arenaName("Unknown"),undefined);
  assert.equal(arenas.flatMap(layers).length,126);
  assert.ok(!layers("Lithium").includes("Hijack_2"));
  assert.ok(!layers("Reactor U92").includes("Hijack_2"));
  assert.ok(!layers("Munition").includes("HP_6"));
  assert.ok(layers("Rooftops").includes("HP_6"));
});

import {hillCenters} from "../ui/rotations.mts";
import {parseQueue} from "../ui/downloads.mts";
test("guest queue sends only canonical IDs without pasted query data",()=>{
  const q=parseQueue(["https://youtu.be/abcdefghijk?token=test","https://www.youtube.com/watch?v=abcdefghijk",
    "https://twitch.tv/videos/1234?t=30","https://user:password@twitch.tv/videos/1234",
    "https://www.youtube.com/playlist?list=xyz"].join("\n"));
  assert.deepEqual(q.jobs.map(j=>j.id),["abcdefghijk","twitch-vod-1234"]);
  assert.equal(q.rejected,2);
  assert.equal(q.duplicates,1);
  assert.doesNotMatch(JSON.stringify(q),/password|token|xyz/);
});
test("tactical hill overlay requires a stable owner cluster in non-replay standard scans",()=>{
  const ch={map:1,start:0,end:120,mode:"Hardpoint",hills:[{t:0},{t:60}]};
  const cut={a:0,b:120,label:"Gameplay",readings:Array.from({length:12},(_,t)=>({t,map:1,owner:"left",pos_l:[[40,70]]}))};
  assert.deepEqual(hillCenters(ch,[cut],new Set()),[[40,70],undefined]);
  assert.deepEqual(hillCenters(ch,[cut],new Set([cut])),[undefined,undefined]);
  assert.deepEqual(hillCenters(ch,[cut],new Set(),true),[]);
});

import {playbackPaths,teamDots} from "../ui/playback.mts";
test("live tactical tracking survives missing score reads and joins adjacent windows without bridging replays",()=>{
  const ch={map:2,start:11,end:14};
  const cut={a:11,b:13,label:"Search & Destroy",readings:[{map:2,t:11,pos_l:[[50,50]]}]};
  const chunks=[{start:12,frames:[[[1,25,20]],[],[[1,30,20]]]}, {start:11,frames:[[],[[1,20,20]]]}];
  assert.deepEqual(playbackPaths(ch,chunks,[cut],new Set())[0].map(p=>p.t),[11.5,12]);
  assert.deepEqual(playbackPaths(ch,chunks,[cut],new Set([cut]))[0],[]);
  assert.deepEqual(teamDots(ch,cut,11.5),[{x:96,y:60,side:0}]);
  assert.deepEqual(teamDots(ch,cut,12),[]);
  assert.deepEqual(teamDots({...ch,map:1},cut,11),[]);
});

import {markerAt,boardChapters} from "../ui/playback.mts";
test("playback smooths a single missing digit without extending stale, dead or disconnected tracks",()=>{
  const ch={map:1,start:0,end:3};
  const path=(middle,mask=15,x=50)=>{
    const track={start:0,frames:[[[1,0,20]],[[1,10,20]],middle,[[1,x,20]],[[1,x+10,20]]]};
    return playbackPaths(ch,[track],[{a:0,b:3,readings:[{map:1,t:1,alive_l:mask}]}],new Set())[0];
  };
  const ok=path([[2,12,22]]);
  assert.equal(markerAt(ok,.25).x,5);
  assert.equal(markerAt(ok,1).x,30);
  assert.equal(markerAt(ok,1).estimated,true);
  assert.equal(markerAt(ok,2.5),undefined);
  assert.equal(markerAt(path([]),1),undefined);
  assert.equal(markerAt(path([[2,12,22]],14),1),undefined);
  assert.equal(markerAt(path([[2,12,22]],15,200),1),undefined);
});
test("a repeated map counter needs a fresh score, mode change and second matching cut, preserving edits",()=>{
  const cut=(a,arena,label,left)=>({a,b:a+40,label,readings:Array.from({length:40},(_,i)=>({map:2,arena,t:a+i,left:left+i,right:0}))});
  const ranges=[cut(0,"Coal","Search & Destroy",0),cut(50,"Lotus","Hijack",0),cut(100,"Lotus","Hijack",39)];
  const chapters=[{map:2,name:"Coal",mode:"Search & Destroy",start:0,end:140,events:[],hills:[]}];
  const flags=new Set([ranges[1]]);
  const out=boardChapters(chapters,ranges,flags);
  assert.deepEqual(out.views.map(c=>[c.name,c.start,c.end]),[["Coal",0,50],["Lotus",50,140]]);
  assert.equal(out.blocked.size,0);
  assert.equal(flags.size,1);
  assert.equal(chapters[0].end,140);
  assert.equal(boardChapters(chapters,ranges,flags,{2:{name:"Coal"}}).views.length,1);
  assert.equal(boardChapters(chapters,ranges.slice(0,2),flags).views.length,1);
  ranges[2].readings[0].left=4;
  assert.equal(boardChapters(chapters,ranges,flags).views.length,1);
});
test("playback keeps the recap blocked and restores sustained live gameplay at the prior score",()=>{
  const early={a:0,b:30,label:"Hijack",readings:[{map:3,t:29,left:40,right:20}]};
  const mixed={a:40,b:95,label:"Hijack",readings:Array.from({length:55},(_,i)=>({map:3,t:40+i,left:i<10?10:40+Math.max(0,i-20),right:20}))};
  const flags=new Set([mixed]);
  const ch={map:3,start:0,end:30,mode:"Hijack"};
  const board=boardChapters([ch],[early,mixed],flags);
  assert.deepEqual(board.cuts.map(c=>[c.a,c.b,board.blocked.has(c)]),[[0,30,false],[40,52,true],[52,95,false]]);
  assert.equal(board.views[0].end,95);
  assert.equal(ch.end,30);
  assert.ok(flags.has(mixed));
  for(const r of mixed.readings)r.left=Math.min(r.left,40);
  assert.equal(boardChapters([ch],[early,mixed],flags).cuts.length,2);
});
test("bomb carrier indication follows the measured slot and ends with the badge",()=>{
  const ch={map:2,start:0,end:3};
  const path=playbackPaths(ch,[{start:0,frames:[[[1,30,40,1]],[[1,30,45]],[[1,30,50]]]}],[],new Set())[0];
  assert.equal(markerAt(path,.25).carrier,true);
  assert.equal(markerAt(path,.5).carrier,undefined);
});

test("objective windows preserve saved evidence and never duplicate a HUD slot",()=>{
  const ch={map:1,start:0,end:3,mode:"Hijack"};
  const saved={start:0,frames:[[[1,90,90]],[[1,91,90]],[[1,92,90]]]};
  const live={start:0,frames:[[],[[1,91,90,1]],[]]};
  const paths=playbackPaths(ch,[saved,live],[],new Set());
  assert.deepEqual(paths[0].map(p=>p.t),[0,.5,1]);
  assert.equal(paths[0][1].carrier,true);
  assert.equal(saved.frames[1][0].length,3);
});

test("two missed digits need independent team positions, live slot and visible HUD",()=>{
  const ch={map:1,start:0,end:3,mode:"Search & Destroy"};
  const frames=[[[1,280,180]],[[1,285,180]],[[2,120,70]],[[2,120,70]],[[1,292,180]],[[1,300,180]]];
  const r={map:1,t:1,alive_l:15,pos_l:[[50,50]]};
  const path=()=>playbackPaths(ch,[{start:0,frames}],[{a:0,b:3,readings:[r]}],new Set())[0];
  assert.equal(markerAt(path(),1.5).estimated,true);
  r.alive_l=14;
  assert.equal(markerAt(path(),1.5),undefined);
  r.alive_l=15;r.pos_l=[[80,40]];
  assert.equal(markerAt(path(),1),undefined);
  r.pos_l=[[50,50]];frames[2]=[[2,286,180]];
  assert.equal(markerAt(path(),1),undefined);
  frames[2]=[];
  assert.equal(markerAt(path(),1.5),undefined);
});

import { readProfile, withTeam } from "../ui/room.mts";
import { roster } from "../ui/sync.mts";
test("team workspaces survive reload and editing one preserves the others",()=>{
 const empty=readProfile({getItem:()=>"{bad"});
 const one={name:"North",id:crypto.randomUUID(),roster:roster("Alex, Sam\nAlex")};
 const two={...one,id:crypto.randomUUID(),name:"South"};
 const updated=withTeam(withTeam(withTeam(empty,one),two),{...one,name:"East"});
 assert.deepEqual(readProfile({getItem:()=>JSON.stringify(updated)}).teams.map(t=>t.name),["East","South"]);
 assert.deepEqual(one.roster,["Alex","Sam"]);
 assert.throws(()=>roster("x".repeat(41)));
 assert.throws(()=>withTeam(empty,{...one,name:" "}));
});
test("room protocol bounds untrusted media, participants, notes and drawing coordinates",()=>{
 const parse=m=>parseSyncMessage(JSON.stringify(m));
 for(const value of [{type:"state",playing:true,t:-2},{type:"hello",name:"  "},{type:"comment",comment:{t:0,text:"x".repeat(161)}},{type:"room",team:null,online:[]},{type:"draw",t:1,strokes:[{color:"#ff0000",pts:[[0,9]]}]}])assert.equal(parse(value),undefined);
 const draw={type:"draw",t:2,saved:true,strokes:[{color:"#bbff00",pts:[[0.2,0.3],[0.9,0.6]]}]};
 assert.deepEqual(parse(draw).strokes,draw.strokes);
});
