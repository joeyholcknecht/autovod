import { analyzeCombat } from "./combat.mts";
import type { Cut } from "./reel.mts";
import type { Chapter, Reading } from "./series.mts";

export const GRID_X = 12;
export const GRID_Y = 8;

export type HeatCell = {
  gx: number;
  gy: number;
  leftCount: number;
  rightCount: number;
  seekT?: number;
};

export type SpawnFlip = {
  side: "left" | "right";
  t: number;
  from: "West" | "East" | "North" | "South";
  to: "West" | "East" | "North" | "South";
  hillLabel?: string;
};

export type SideProfile = {
  westPct: number;
  eastPct: number;
  topPct: number;
  midPct: number;
  botPct: number;
  avgSpread: number;
  style: "Stacked" | "Balanced" | "Split";
};

export type DeathSpot = {
  t: number;
  side: "left" | "right";
  traded: boolean;
  x: number;
  y: number;
};

export type HeatmapData = {
  cells: HeatCell[];
  maxCount: number;
  leftFrames: number;
  rightFrames: number;
  leftMarkers: number;
  rightMarkers: number;
  leftWestPct?: number;
  rightWestPct?: number;
  leftProfile?: SideProfile;
  rightProfile?: SideProfile;
  flips: SpawnFlip[];
  deaths: DeathSpot[];
  live?: { t: number; left: [number, number][]; right: [number, number][] };
};

function zoneX(cx: number): "West" | "East" | undefined {
  if (cx <= 42) return "West";
  if (cx >= 58) return "East";
  return undefined;
}

function zoneY(cy: number): "North" | "South" | undefined {
  if (cy <= 42) return "North";
  if (cy >= 58) return "South";
  return undefined;
}

export function detectSpawnFlips(
  reads: Reading[],
  chapter: Chapter,
): SpawnFlip[] {
  const flips: SpawnFlip[] = [];
  for (const side of ["left", "right"] as const) {
    const centroids: { t: number; cx: number; cy: number }[] = [];
    for (const r of reads) {
      const pts = side === "left" ? r.pos_l : r.pos_r;
      if (!pts || pts.length < 2) continue;
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      centroids.push({ t: r.t, cx, cy });
    }
    if (centroids.length < 6) continue;

    // Require 3 consecutive samples in a clear zone before establishing or flipping anchor.
    let anchorX: "West" | "East" | undefined;
    let pendingX: { zone: "West" | "East"; count: number; startT: number } | undefined;
    let anchorY: "North" | "South" | undefined;
    let pendingY: { zone: "North" | "South"; count: number; startT: number } | undefined;
    let lastFlipT = -999;

    const hillAt = (t: number) => {
      const idx = chapter.hills.findIndex(
        (h, i) => t >= h.t && t < (chapter.hills[i + 1]?.t ?? chapter.end),
      );
      if (idx < 0) return undefined;
      const h = chapter.hills[idx];
      return h.point ? "P" + h.point : "Hill " + (idx + 1);
    };

    for (const c of centroids) {
      const zx = zoneX(c.cx);
      if (zx) {
        if (!pendingX || pendingX.zone !== zx) {
          pendingX = { zone: zx, count: 1, startT: c.t };
        } else {
          pendingX.count++;
        }
        if (pendingX.count >= 3) {
          if (anchorX && anchorX !== zx && pendingX.startT - lastFlipT >= 8) {
            flips.push({
              side,
              t: pendingX.startT,
              from: anchorX,
              to: zx,
              hillLabel: hillAt(pendingX.startT),
            });
            lastFlipT = pendingX.startT;
          }
          anchorX = zx;
        }
      } else {
        pendingX = undefined;
      }

      const zy = zoneY(c.cy);
      if (zy) {
        if (!pendingY || pendingY.zone !== zy) {
          pendingY = { zone: zy, count: 1, startT: c.t };
        } else {
          pendingY.count++;
        }
        if (pendingY.count >= 3) {
          if (anchorY && anchorY !== zy && pendingY.startT - lastFlipT >= 8) {
            flips.push({
              side,
              t: pendingY.startT,
              from: anchorY,
              to: zy,
              hillLabel: hillAt(pendingY.startT),
            });
            lastFlipT = pendingY.startT;
          }
          anchorY = zy;
        }
      } else {
        pendingY = undefined;
      }
    }
  }
  return flips.sort((a, b) => a.t - b.t);
}

export type HeatmapFilter = {
  window?: [number, number];
  phase?: "all" | "early15" | "holding" | "breaking";
  side?: "both" | "left" | "right";
};

export function buildHeatmap(
  chapter: Chapter,
  ranges: Cut[],
  replays: Set<Cut>,
  position = 0,
  windowOrFilter?: [number, number] | HeatmapFilter,
): HeatmapData {
  const filter: HeatmapFilter = Array.isArray(windowOrFilter)
    ? { window: windowOrFilter }
    : (windowOrFilter ?? {});
  const window = filter.window;
  const phase = filter.phase ?? "all";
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
      if (r.t >= c.a && r.t < c.b && r.map === chapter.map) {
        sampleMap.set(r.t, r);
      }
    }
  }
  const a = window ? window[0] : chapter.start;
  const b = window ? window[1] : chapter.end;
  const rawReads = [...sampleMap.values()]
    .filter((r) => r.t >= a && r.t < b)
    .sort((x, y) => x.t - y.t);

  const hillStartAt = (t: number) => {
    const idx = chapter.hills.findIndex(
      (h, i) => t >= h.t && t < (chapter.hills[i + 1]?.t ?? chapter.end),
    );
    return idx >= 0 ? chapter.hills[idx].t : undefined;
  };

  const reads =
    phase === "all"
      ? rawReads
      : rawReads.filter((r) => {
          if (phase === "early15") {
            const hs = hillStartAt(r.t);
            return hs !== undefined && r.t - hs < 15;
          }
          const targetSide =
            filter.side === "right" ? "right" : filter.side === "left" ? "left" : chapter.focus ?? "left";
          if (phase === "holding") return r.owner === targetSide;
          if (phase === "breaking")
            return !!r.owner && r.owner !== "neutral" && r.owner !== targetSide;
          return true;
        });

  const cells: HeatCell[] = Array.from({ length: GRID_X * GRID_Y }, (_, i) => ({
    gx: i % GRID_X,
    gy: Math.floor(i / GRID_X),
    leftCount: 0,
    rightCount: 0,
  }));

  let leftFrames = 0;
  let rightFrames = 0;
  let leftMarkers = 0;
  let rightMarkers = 0;
  let leftWest = 0;
  let rightWest = 0;
  let lTop = 0,
    lMid = 0,
    lBot = 0;
  let rTop = 0,
    rMid = 0,
    rBot = 0;
  let lSpreadSum = 0,
    lSpreadN = 0;
  let rSpreadSum = 0,
    rSpreadN = 0;

  const avgDist = (pts: [number, number][]) => {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    return (
      pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length
    );
  };

  for (const r of reads) {
    const pl = r.pos_l ?? [];
    const pr = r.pos_r ?? [];
    if (pl.length) leftFrames++;
    if (pr.length) rightFrames++;
    if (pl.length >= 2) {
      lSpreadSum += avgDist(pl);
      lSpreadN++;
    }
    if (pr.length >= 2) {
      rSpreadSum += avgDist(pr);
      rSpreadN++;
    }
    for (const [x, y] of pl) {
      leftMarkers++;
      if (x < 50) leftWest++;
      if (y < 33) lTop++;
      else if (y < 67) lMid++;
      else lBot++;
      const gx = Math.min(GRID_X - 1, Math.floor((x / 100) * GRID_X));
      const gy = Math.min(GRID_Y - 1, Math.floor((y / 100) * GRID_Y));
      const cell = cells[gy * GRID_X + gx];
      cell.leftCount++;
      if (cell.seekT === undefined) cell.seekT = r.t;
    }
    for (const [x, y] of pr) {
      rightMarkers++;
      if (x < 50) rightWest++;
      if (y < 33) rTop++;
      else if (y < 67) rMid++;
      else rBot++;
      const gx = Math.min(GRID_X - 1, Math.floor((x / 100) * GRID_X));
      const gy = Math.min(GRID_Y - 1, Math.floor((y / 100) * GRID_Y));
      const cell = cells[gy * GRID_X + gx];
      cell.rightCount++;
      if (cell.seekT === undefined) cell.seekT = r.t;
    }
  }

  const makeProfile = (
    markers: number,
    west: number,
    top: number,
    mid: number,
    bot: number,
    spreadSum: number,
    spreadN: number,
  ): SideProfile | undefined => {
    if (!markers) return undefined;
    const avgSpread = spreadN ? spreadSum / spreadN : 0;
    const style =
      avgSpread < 16 ? "Stacked" : avgSpread < 26 ? "Balanced" : "Split";
    const westPct = Math.round((west / markers) * 100);
    return {
      westPct,
      eastPct: 100 - westPct,
      topPct: Math.round((top / markers) * 100),
      midPct: Math.round((mid / markers) * 100),
      botPct: Math.round((bot / markers) * 100),
      avgSpread,
      style,
    };
  };

  let maxCount = 1;
  for (const c of cells) {
    maxCount = Math.max(maxCount, c.leftCount + c.rightCount);
  }

  const combat = analyzeCombat(chapter, ranges, replays);
  const deaths: DeathSpot[] = [];
  for (const ev of combat.events) {
    if (ev.t < a || ev.t >= b) continue;
    const prevR = sampleMap.get(ev.t - 1);
    const curR = sampleMap.get(ev.t);
    if (!prevR || !curR) continue;
    const prevPts = (ev.side === "left" ? prevR.pos_l : prevR.pos_r) ?? [];
    const curPts = (ev.side === "left" ? curR.pos_l : curR.pos_r) ?? [];
    const missing = prevPts.filter(
      ([px, py]) =>
        !curPts.some(([cx, cy]) => Math.hypot(px - cx, py - cy) <= 8),
    );
    if (missing.length === 1) {
      deaths.push({
        t: ev.t,
        side: ev.side,
        traded: ev.traded,
        x: missing[0][0],
        y: missing[0][1],
      });
    }
  }

  const liveSample = sampleMap.get(Math.floor(position));
  return {
    cells,
    maxCount,
    leftFrames,
    rightFrames,
    leftMarkers,
    rightMarkers,
    leftWestPct: leftMarkers
      ? Math.round((leftWest / leftMarkers) * 100)
      : undefined,
    rightWestPct: rightMarkers
      ? Math.round((rightWest / rightMarkers) * 100)
      : undefined,
    leftProfile: makeProfile(
      leftMarkers,
      leftWest,
      lTop,
      lMid,
      lBot,
      lSpreadSum,
      lSpreadN,
    ),
    rightProfile: makeProfile(
      rightMarkers,
      rightWest,
      rTop,
      rMid,
      rBot,
      rSpreadSum,
      rSpreadN,
    ),
    flips: detectSpawnFlips(reads, chapter),
    deaths,
    live: liveSample
      ? {
          t: liveSample.t,
          left: liveSample.pos_l ?? [],
          right: liveSample.pos_r ?? [],
        }
      : undefined,
  };
}
