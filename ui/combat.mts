import type { Cut } from "./reel.mts";
import type { Chapter, Reading } from "./series.mts";

export type DeathEvent = {
  t: number;
  side: "left" | "right";
  slot: number;
  traded: boolean;
  tradeT?: number;
};

export type PlayerCombat = {
  slot: number;
  deaths: number;
  traded: number;
  untraded: number;
};

export type CombatAnalytics = {
  deathsL: number;
  deathsR: number;
  tradedL: number;
  tradedR: number;
  untradedL: number;
  untradedR: number;
  playersL: PlayerCombat[];
  playersR: PlayerCombat[];
  wipesL: number[];
  wipesR: number[];
  events: DeathEvent[];
  sampledFrames: number;
};

export const DEFAULT_TRADE_WINDOW = 5;

export function analyzeCombat(
  chapter: Chapter,
  ranges: Cut[],
  replays: Set<Cut>,
  tradeWindow = DEFAULT_TRADE_WINDOW,
): CombatAnalytics {
  const sampleMap = new Map<number, Reading>();
  for (const c of ranges) {
    if (
      c.b <= chapter.start ||
      c.a >= chapter.end ||
      replays.has(c) ||
      c.label === "Broadcast" ||
      c.label === "Uncertain"
    )
      continue;
    for (const r of c.readings ?? []) {
      if (
        r.t >= c.a &&
        r.t < c.b &&
        r.map === chapter.map &&
        r.alive_l !== undefined &&
        r.alive_r !== undefined
      ) {
        sampleMap.set(r.t, r);
      }
    }
  }
  const reads = [...sampleMap.values()].sort((a, b) => a.t - b.t);
  if (reads.length < 2) {
    return {
      deathsL: 0,
      deathsR: 0,
      tradedL: 0,
      tradedR: 0,
      untradedL: 0,
      untradedR: 0,
      playersL: [],
      playersR: [],
      wipesL: [],
      wipesR: [],
      events: [],
      sampledFrames: reads.length,
    };
  }

  const rawDeaths: { t: number; side: "left" | "right"; slot: number }[] = [];
  const wipesL: number[] = [];
  const wipesR: number[] = [];

  for (let i = 1; i < reads.length; i++) {
    const prev = reads[i - 1];
    const cur = reads[i];
    if (cur.alive_l === 0 && prev.alive_l !== 0) {
      if (!wipesL.length || cur.t - wipesL.at(-1)! >= 6) wipesL.push(cur.t);
    }
    if (cur.alive_r === 0 && prev.alive_r !== 0) {
      if (!wipesR.length || cur.t - wipesR.at(-1)! >= 6) wipesR.push(cur.t);
    }
    if (cur.t - prev.t > 3) continue;
    for (let slot = 0; slot < 4; slot++) {
      const bit = 1 << slot;
      if ((prev.alive_l! & bit) !== 0 && (cur.alive_l! & bit) === 0) {
        rawDeaths.push({ t: cur.t, side: "left", slot: slot + 1 });
      }
      if ((prev.alive_r! & bit) !== 0 && (cur.alive_r! & bit) === 0) {
        rawDeaths.push({ t: cur.t, side: "right", slot: slot + 1 });
      }
    }
  }

  const events: DeathEvent[] = rawDeaths.map((d) => {
    const opp = rawDeaths.find(
      (o) =>
        o.side !== d.side && o.t >= d.t - 1 && o.t <= d.t + tradeWindow,
    );
    return {
      ...d,
      traded: !!opp,
      tradeT: opp?.t,
    };
  });

  const deathsL = events.filter((e) => e.side === "left");
  const deathsR = events.filter((e) => e.side === "right");
  const tradedL = deathsL.filter((e) => e.traded).length;
  const tradedR = deathsR.filter((e) => e.traded).length;
  const bySlot = (list: DeathEvent[]): PlayerCombat[] =>
    [1, 2, 3, 4].map((slot) => {
      const sub = list.filter((e) => e.slot === slot);
      const tr = sub.filter((e) => e.traded).length;
      return { slot, deaths: sub.length, traded: tr, untraded: sub.length - tr };
    });

  return {
    deathsL: deathsL.length,
    deathsR: deathsR.length,
    tradedL,
    tradedR,
    untradedL: deathsL.length - tradedL,
    untradedR: deathsR.length - tradedR,
    playersL: bySlot(deathsL),
    playersR: bySlot(deathsR),
    wipesL,
    wipesR,
    events,
    sampledFrames: reads.length,
  };
}
