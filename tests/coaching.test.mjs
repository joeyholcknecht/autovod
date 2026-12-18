import test from "node:test";
import assert from "node:assert/strict";
import {
  coachingMaps,
  drill,
  indexReviews,
  parseReviewDate,
  summarizeCoaching,
} from "../ui/coaching.mts";
import {
  INTEL_STORAGE_KEY,
  LEGACY_CHECKS_KEY,
  buildIntelCsv,
  buildIntelJson,
  buildMapVeto,
  buildMatchupComparisons,
  buildPlayerReportCards,
  buildPracticePriorities,
  findDuplicateReviews,
  formatDateRange,
  getTeamIntel,
  loadIntelStore,
  mergedChecksForTeam,
  resolveOpponentName,
  saveIntelStore,
  updateTeamIntel,
  upsertOpponentAlias,
} from "../ui/intel.mts";

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    dump: () => Object.fromEntries(map),
  };
}

function makeHpReadings(scores, map = 1, arena = "Lotus", colors = [20, 80, 100, 150]) {
  return scores.map(([t, left, right, extra = {}]) => ({
    t,
    left,
    right,
    map,
    arena,
    colors,
    ...extra,
  }));
}

function makeReview({
  id,
  path = "C:\\vods\\match.mp4",
  exists = true,
  fast = false,
  matchType = "match",
  a = "Alpha",
  b = "Beta",
  playersA = ["Ace", "Blaze", "Core", "Dash"],
  playersB = ["Echo", "Frost", "Ghost", "Hex"],
  ranges = [],
  edits = {},
  objectiveVersion = 2,
}) {
  return {
    id,
    path,
    exists,
    data: {
      objectiveVersion,
      fast,
      matchType,
      seriesTeams: { a, b, focus: "a", playersA, playersB },
      edits,
      ranges,
      clips: [],
    },
  };
}

function hpChapter(map, arena, endLeft, endRight, colors, start = 10, extra = {}) {
  const scores = [];
  const count = 12;
  const step = 25; // realistic Hardpoint pacing (~1 pt/sec) so recap guard does not trigger
  for (let i = 0; i < count; i++) {
    const t = start + i * step;
    const frac = i / (count - 1);
    scores.push([
      t,
      Math.round(endLeft * frac),
      Math.round(endRight * frac),
      extra.at?.(i) ?? {},
    ]);
  }
  return {
    a: start,
    b: start + count * step,
    label: "Hardpoint",
    readings: makeHpReadings(scores, map, arena, colors),
  };
}

test("parseReviewDate extracts ISO date from v1 identity and rejects junk", () => {
  const ns = BigInt(Date.UTC(2026, 11, 15, 18, 0, 0)) * 1_000_000n;
  assert.equal(parseReviewDate(`v1:C:\\vods\\a.mp4:12345:${ns}`), "2026-12-15");
  assert.equal(parseReviewDate("bad-id"), undefined);
  assert.equal(parseReviewDate("v1:a.mp4:100:notanumber"), undefined);
  assert.equal(formatDateRange(["2026-12-15", "2026-12-10", undefined]), "2026-12-10 – 2026-12-15");
  assert.equal(formatDateRange([undefined]), "Undated");
});

test("migration from legacy autovod.checks preserves old data and handles corrupt JSON", () => {
  const storage = makeMemoryStorage({
    [LEGACY_CHECKS_KEY]: JSON.stringify({ key1: true, key2: false, bad: "x" }),
  });
  const loaded = loadIntelStore(storage);
  assert.equal(loaded.migrated, true);
  assert.equal(loaded.error, undefined);
  saveIntelStore(loaded.store, storage);
  // Legacy key untouched
  assert.ok(storage.getItem(LEGACY_CHECKS_KEY));
  // Merged checks include migrated keys
  const merged = mergedChecksForTeam(loaded.store, "Alpha");
  assert.deepEqual(merged, { key1: true, key2: false });

  // Corrupt store JSON recovers gracefully
  const badStorage = makeMemoryStorage({ [INTEL_STORAGE_KEY]: "{not-json" });
  const recovered = loadIntelStore(badStorage);
  assert.ok(recovered.error);
  assert.equal(recovered.store.version, 1);
});

test("team isolation keeps associations, aliases, dates and checks separate", () => {
  let store = loadIntelStore(makeMemoryStorage()).store;
  store = updateTeamIntel(store, "Alpha", (prev) => ({
    ...prev,
    associations: { r1: "a" },
    dates: { r1: "2026-12-01" },
    aliases: [{ canonical: "FaZe Vegas", aliases: ["FaZe"] }],
    checks: { k1: true },
  }));
  store = updateTeamIntel(store, "Beta", (prev) => ({
    ...prev,
    associations: { r1: "b" },
    checks: { k1: false },
  }));

  const alpha = getTeamIntel(store, "  alpha ");
  const beta = getTeamIntel(store, "Beta");
  assert.equal(alpha.associations.r1, "a");
  assert.equal(beta.associations.r1, "b");
  assert.equal(alpha.dates.r1, "2026-12-01");
  assert.equal(beta.dates.r1, undefined);
  assert.equal(alpha.aliases.length, 1);
  assert.equal(beta.aliases.length, 0);
  assert.equal(alpha.checks.k1, true);
  assert.equal(beta.checks.k1, false);
});

test("opponent alias resolution merges variants, rejects conflicts and ignores generic names", () => {
  const first = upsertOpponentAlias([], "FaZe Vegas", "FaZe, ATL FaZe, faze");
  assert.equal(first.error, undefined);
  assert.deepEqual(first.list, [
    { canonical: "FaZe Vegas", aliases: ["FaZe", "ATL FaZe"] },
  ]);

  const conflict = upsertOpponentAlias(first.list, "OpTic Texas", "ATL FaZe");
  assert.ok(conflict.error);

  assert.equal(resolveOpponentName("faze", first.list), "FaZe Vegas");
  assert.equal(resolveOpponentName("Team B", first.list), "Unknown opponent");
  assert.equal(resolveOpponentName("left", first.list), "Unknown opponent");
  assert.equal(resolveOpponentName("M80", first.list), "M80");
});

test("duplicate imports are detected and excluded while preferring edited entry", () => {
  const ns1 = BigInt(Date.UTC(2026, 11, 10)) * 1_000_000n;
  const ns2 = BigInt(Date.UTC(2026, 11, 11)) * 1_000_000n;
  const range = [hpChapter(1, "Lotus", 250, 180, [20, 80, 100, 150])];
  const r1 = makeReview({
    id: `v1:C:\\vods\\dup1.mp4:99999:${ns1}`,
    path: "C:\\vods\\dup1.mp4",
    ranges: range,
    edits: {},
  });
  const r2 = makeReview({
    id: `v1:C:\\vods\\dup2.mp4:99999:${ns2}`,
    path: "C:\\vods\\dup2.mp4",
    ranges: range,
    edits: { 1: { name: "Lotus" } },
  });
  const sessions = indexReviews([r1, r2]);
  const dups = findDuplicateReviews(sessions);
  assert.equal(dups.groups.length, 1);
  assert.equal(dups.groups[0].primaryId, r2.id);
  assert.ok(dups.duplicateIds.has(r1.id));

  const maps = coachingMaps(sessions, "Alpha", {}, { excludeIds: dups.duplicateIds });
  assert.equal(maps.length, 1);
  assert.equal(maps[0].session.entry.id, r2.id);
});

test("matchups, scrim/match separation, team-side swaps and contradictory scores", () => {
  const ns1 = BigInt(Date.UTC(2026, 11, 12)) * 1_000_000n;
  const ns2 = BigInt(Date.UTC(2026, 11, 14)) * 1_000_000n;
  // Map 1: Alpha left wins 250-150; Map 2: sides swap (colors flip), Alpha right wins 250-200
  const m1 = makeReview({
    id: `v1:C:\\vods\\m1.mp4:1001:${ns1}`,
    path: "C:\\vods\\m1.mp4",
    matchType: "match",
    a: "Alpha",
    b: "FaZe",
    ranges: [
      hpChapter(1, "Lotus", 250, 150, [20, 80, 100, 150], 10),
      // Swapped logo colors -> ch.swapped === true; left=200 (FaZe), right=250 (Alpha)
      hpChapter(2, "Munition", 200, 250, [100, 150, 20, 80], 400),
    ],
  });
  // Scrim review must stay separated when filtering matches
  const s1 = makeReview({
    id: `v1:C:\\vods\\s1.mp4:1002:${ns2}`,
    path: "C:\\vods\\s1.mp4",
    matchType: "scrim",
    a: "Alpha",
    b: "FaZe Vegas",
    ranges: [hpChapter(1, "Lotus", 100, 250, [20, 80, 100, 150], 10)],
  });
  // Contradictory score drop inside a chapter
  const c1 = makeReview({
    id: `v1:C:\\vods\\c1.mp4:1003:${ns2}`,
    path: "C:\\vods\\c1.mp4",
    matchType: "match",
    a: "Alpha",
    b: "FaZe Vegas",
    ranges: [
      {
        a: 10,
        b: 30,
        label: "Hardpoint",
        readings: makeHpReadings([
          [10, 50, 20],
          [12, 51, 20],
          [14, 10, 20], // OCR rollback!
          [16, 52, 20],
          [18, 53, 21],
          [20, 54, 21],
          [22, 55, 22],
          [24, 56, 22],
        ]),
      },
    ],
  });

  const sessions = indexReviews([m1, s1, c1]);
  const aliases = [{ canonical: "FaZe Vegas", aliases: ["FaZe"] }];
  const matchMaps = coachingMaps(
    sessions.filter((s) => s.type === "match"),
    "Alpha",
    {},
    { resolveOpponent: (raw) => resolveOpponentName(raw, aliases) },
  );
  const matchups = buildMatchupComparisons(matchMaps);
  assert.equal(matchups.length, 1);
  assert.equal(matchups[0].opponent, "FaZe Vegas");
  assert.equal(matchups[0].wins, 2);
  assert.equal(matchups[0].losses, 0);
  assert.equal(matchups[0].swappedMaps, 1);
  assert.equal(matchups[0].contradictoryMaps, 1);
  assert.equal(matchups[0].dateRange, "2026-12-12 – 2026-12-14");
});

test("player report cards separate ours vs opponent and flag uncertain identities", () => {
  const ns = BigInt(Date.UTC(2026, 11, 16)) * 1_000_000n;
  const readings = [];
  // 10-second clean window with 1 death for Alpha slot 1 (Ace, traded) and 1 for Alpha slot 2 (P2, untraded)
  // plus 1 death for Beta slot 1 (Echo, untraded)
  for (let t = 10; t <= 25; t++) {
    let alive_l = 0b1111;
    let alive_r = 0b1111;
    if (t >= 12 && t <= 14) alive_l &= ~0b0001; // slot 1 dies at t=12
    if (t >= 14 && t <= 16) alive_r &= ~0b0001; // opponent slot 1 dies at t=14 -> trades Ace!
    if (t >= 20 && t <= 22) alive_l &= ~0b0010; // slot 2 dies at t=20 -> untraded
    readings.push({
      t,
      left: t - 10,
      right: 0,
      map: 1,
      arena: "Lotus",
      alive_l,
      alive_r,
    });
  }
  const r = makeReview({
    id: `v1:C:\\vods\\p1.mp4:5555:${ns}`,
    path: "C:\\vods\\p1.mp4",
    playersA: ["Ace", "P2", "Core", "Dash"],
    playersB: ["Echo", "Frost", "Ghost", "Hex"],
    ranges: [{ a: 10, b: 26, label: "Gameplay", readings }],
  });
  const maps = coachingMaps(indexReviews([r]), "Alpha");
  const ours = buildPlayerReportCards(maps, "ours");
  const opp = buildPlayerReportCards(maps, "opponent");

  const ace = ours.find((p) => p.label === "Ace");
  const slot2 = ours.find((p) => p.uncertainIdentity);
  assert.ok(ace);
  assert.equal(ace.traded, 1);
  assert.equal(ace.deaths, 1);
  assert.equal(ace.status, "Low sample"); // < 5 deaths abstains
  assert.ok(slot2);
  assert.equal(slot2.label, "Unassigned slot #2");
  assert.equal(slot2.status, "Uncertain identity");
  assert.equal(slot2.untraded, 1);

  assert.equal(opp.length, 1);
  assert.equal(opp[0].label, "Echo");
  assert.equal(opp[0].perspective, "opponent");
});

test("map veto abstains on low sample / low confidence and recommends Pick/Ban/Neutral", () => {
  const mk = (arena, won, readable = 10, expected = 10, map = 1) => ({
    session: { entry: { id: `${arena}-${won}-${Math.random()}` }, filename: "v.mp4", chapters: [], replays: new Set(), type: "match", a: "A", b: "B" },
    opponent: "Opp",
    arena,
    mode: "Hardpoint",
    map,
    events: [],
    won,
    coverage: { readable, expected },
    date: "2026-12-16",
  });
  const veto = buildMapVeto([
    mk("Lotus", true),
    mk("Lotus", true),
    mk("Munition", false),
    mk("Munition", false),
    mk("Coal", true),
    mk("Coal", false),
    mk("Sentry", true),
    mk("Lithium", true, 2, 10),
    mk("Lithium", true, 2, 10),
  ]);
  const byArena = Object.fromEntries(veto.map((v) => [v.arena, v.decision]));
  assert.equal(byArena.Lotus, "Pick");
  assert.equal(byArena.Munition, "Ban");
  assert.equal(byArena.Coal, "Neutral");
  assert.equal(byArena.Sentry, "Abstain (Low sample)");
  assert.equal(byArena.Lithium, "Abstain (Low confidence)");
});

test("practice priorities abstain on single VOD and rank repeat weaknesses across 2+ VODs", () => {
  const m1 = {
    session: { entry: { id: "v1" }, filename: "v1.mp4", chapters: [], replays: new Set(), type: "match", a: "A", b: "B" },
    opponent: "Opp",
    arena: "Lotus",
    mode: "Hardpoint",
    map: 1,
    date: "2026-12-10",
    events: [
      { label: "Holds", t: 10, success: 0, total: 1, detail: "P1 Broken", readable: 10, expected: 10 },
      { label: "Holds", t: 70, success: 0, total: 1, detail: "P2 Broken", readable: 10, expected: 10 },
    ],
  };
  const single = buildPracticePriorities([m1], summarizeCoaching([m1]), drill);
  assert.equal(single.priorities.length, 0);
  assert.ok(single.abstainedReason);

  const m2 = {
    ...m1,
    session: { ...m1.session, entry: { id: "v2" }, filename: "v2.mp4" },
    date: "2026-12-12",
    events: [
      { label: "Holds", t: 15, success: 0, total: 1, detail: "P1 Broken", readable: 10, expected: 10 },
    ],
  };
  const both = buildPracticePriorities([m1, m2], summarizeCoaching([m1, m2]), drill);
  assert.equal(both.priorities.length, 1);
  assert.equal(both.priorities[0].rank, 1);
  assert.equal(both.priorities[0].label, "Holds");
  assert.equal(both.priorities[0].weakVods, 2);
});

test("JSON and CSV exports serialize cleanly and escape formula characters", () => {
  const payload = {
    exportedAt: "2026-12-18T00:00:00.000Z",
    team: "=SUM(A1)",
    sessionType: "match",
    filters: { mode: "", arena: "", opponent: "" },
    dateRange: "2026-12-12",
    vodCount: 1,
    mapCount: 1,
    duplicatesExcluded: 0,
    aliases: [],
    metrics: [{ label: "Holds", rate: 0.5, success: 1, total: 2, coverage: "90%", vods: 1 }],
    matchups: [],
    playersOurs: [],
    playersOpponent: [],
    veto: [],
    priorities: [],
  };
  const json = buildIntelJson(payload);
  assert.equal(JSON.parse(json).team, "=SUM(A1)");
  const csv = buildIntelCsv(payload);
  assert.ok(csv.includes("\"'=SUM(A1)\""));
  assert.ok(csv.includes("\"Metric\""));
});
