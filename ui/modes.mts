import type { Cut } from "./reel.mts";
import type { Chapter, Reading } from "./series.mts";

export type SnDRound = {
  round: number;
  start: number;
  end: number;
  duration: number;
  score: [number, number];
  winner?: "left" | "right";
  winTime?: number;
};

export type SnDAnalytics = {
  map: number;
  name?: string;
  rounds: SnDRound[];
  missingRounds: number[];
  finalScore?: [number, number];
  coverage: number;
};

export type HijackRun = {
  side: "left" | "right";
  start: number;
  end: number;
  points: number;
};

export type HijackAnalytics = {
  map: number;
  name?: string;
  totalLeft: number;
  totalRight: number;
  uncertainLeft: number;
  uncertainRight: number;
  runs: HijackRun[];
  coverage: number;
};

function chapterReadings(
  chapter: Chapter,
  ranges: Cut[],
  replays: Set<Cut>,
): Reading[] {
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
  return [...sampleMap.values()].sort((a, b) => a.t - b.t);
}

export function analyzeSnD(
  chapter: Chapter,
  ranges: Cut[],
  replays: Set<Cut>,
): SnDAnalytics {
  const reads = chapterReadings(chapter, ranges, replays);
  const dur = Math.max(1, chapter.end - chapter.start);
  const coverage = Math.min(1, reads.length / dur);
  if (!reads.length) {
    return {
      map: chapter.map,
      name: chapter.name,
      rounds: [],
      missingRounds: [],
      coverage: 0,
    };
  }

  const rounds: SnDRound[] = [];
  const missingRounds: number[] = [];
  let prevTotal = -1;
  let prevScore: [number, number] | undefined;

  for (const r of reads) {
    const total = r.left + r.right;
    if (Math.max(r.left, r.right) > 6 || total > 11) continue;
    if (prevTotal >= 0 && total < prevTotal) continue;

    if (total > prevTotal) {
      if (prevTotal >= 0 && prevScore && rounds.length > 0) {
        const prevRound = rounds[rounds.length - 1];
        prevRound.end = r.t;
        prevRound.duration = Math.max(1, prevRound.end - prevRound.start);
        if (total === prevTotal + 1) {
          if (r.left === prevScore[0] + 1 && r.right === prevScore[1]) {
            prevRound.winner = "left";
            prevRound.winTime = r.t;
          } else if (r.right === prevScore[1] + 1 && r.left === prevScore[0]) {
            prevRound.winner = "right";
            prevRound.winTime = r.t;
          }
        } else {
          for (let m = prevTotal + 2; m <= total; m++) {
            missingRounds.push(m);
          }
        }
      } else if (prevTotal < 0 && total > 0) {
        for (let m = 1; m <= total; m++) {
          missingRounds.push(m);
        }
      }
      if (Math.max(r.left, r.right) < 6) {
        rounds.push({
          round: total + 1,
          start: r.t,
          end: r.t + 1,
          duration: 1,
          score: [r.left, r.right],
        });
      }
      prevTotal = total;
      prevScore = [r.left, r.right];
    } else if (rounds.length > 0) {
      const cur = rounds[rounds.length - 1];
      cur.end = r.t + 1;
      cur.duration = Math.max(1, cur.end - cur.start);
    }
  }

  const last = reads.at(-1)!;
  return {
    map: chapter.map,
    name: chapter.name,
    rounds,
    missingRounds,
    finalScore: [last.left, last.right],
    coverage,
  };
}

export function analyzeHijack(
  chapter: Chapter,
  ranges: Cut[],
  replays: Set<Cut>,
): HijackAnalytics {
  const reads = chapterReadings(chapter, ranges, replays);
  const dur = Math.max(1, chapter.end - chapter.start);
  const coverage = Math.min(1, reads.length / dur);
  let totalLeft = 0;
  let totalRight = 0;
  let uncertainLeft = 0;
  let uncertainRight = 0;
  const runs: HijackRun[] = [];

  for (let i = 1; i < reads.length; i++) {
    const prev = reads[i - 1];
    const cur = reads[i];
    const dt = cur.t - prev.t;
    const dL = cur.left - prev.left;
    const dR = cur.right - prev.right;
    const plausible =
      dt <= 15 && dL >= 0 && dR >= 0 && dL + dR <= Math.max(dt + 2, 12);
    if (!plausible) {
      if (dL > 0) uncertainLeft += dL;
      if (dR > 0) uncertainRight += dR;
      continue;
    }
    totalLeft += dL;
    totalRight += dR;
    if (dL > 0 && dR === 0) {
      const last = runs.at(-1);
      if (last && last.side === "left" && cur.t - last.end <= 5) {
        last.end = cur.t;
        last.points += dL;
      } else {
        runs.push({ side: "left", start: prev.t, end: cur.t, points: dL });
      }
    } else if (dR > 0 && dL === 0) {
      const last = runs.at(-1);
      if (last && last.side === "right" && cur.t - last.end <= 5) {
        last.end = cur.t;
        last.points += dR;
      } else {
        runs.push({ side: "right", start: prev.t, end: cur.t, points: dR });
      }
    }
  }

  return {
    map: chapter.map,
    name: chapter.name,
    totalLeft,
    totalRight,
    uncertainLeft,
    uncertainRight,
    runs,
    coverage,
  };
}
