import { hillLabel } from "./hills.mts";
import type { Cut } from "./reel.mts";
import type { Chapter, Reading } from "./series.mts";

export type UnknownInterval = {
  a: number;
  b: number;
  reason: "Broadcast gap" | "Replay" | "Unreadable score";
};

export type HillOutcome =
  | "left-hold"
  | "right-hold"
  | "split"
  | "neutral"
  | "unknown";

export type HillSummary = {
  index: number;
  label: string;
  point?: number;
  rotation?: number;
  start: number;
  end: number;
  duration: number;
  leftPoints: number;
  rightPoints: number;
  uncertainLeft: number;
  uncertainRight: number;
  firstCapture?: "left" | "right";
  firstCaptureTime?: number;
  timeToCapture?: number;
  brokenBy?: "left" | "right";
  breakTime?: number;
  timeToBreak?: number;
  holdStreak?: number;
  rejectedScores: number[];
  outcome: HillOutcome;
  heldLeftSeconds: number;
  heldRightSeconds: number;
  neutralSeconds: number;
  contestedSeconds: number;
  contestedStart?: number;
  sampledSeconds: number;
  coverage: number;
  status: "complete" | "partial" | "incomplete";
  unknownIntervals: UnknownInterval[];
  firstReading?: { t: number; left: number; right: number };
  lastReading?: { t: number; left: number; right: number };
};

export type BoundaryChange = {
  fromHillIndex: number;
  toHillIndex: number;
  prevT: number;
  t: number;
  left: number;
  right: number;
  uncertain: boolean;
};

export type RotationSummary = {
  rotation: number;
  hills: number;
  start: number;
  leftPoints: number;
  rightPoints: number;
  uncertainLeft: number;
  uncertainRight: number;
  contestedSeconds: number;
  coverage: number;
};

export type PointComparison = {
  point: number;
  rotations: {
    rotation: number;
    start: number;
    leftPoints: number;
    rightPoints: number;
    status: HillSummary["status"];
  }[];
};

export type HardpointAnalytics = {
  map: number;
  name?: string;
  fast: boolean;
  hills: HillSummary[];
  rotations: RotationSummary[];
  pointComparisons: PointComparison[];
  boundaryChanges: BoundaryChange[];
  totalLeft: number;
  totalRight: number;
  boundaryLeft: number;
  boundaryRight: number;
  uncertainLeft: number;
  uncertainRight: number;
  observedStart?: { t: number; left: number; right: number };
  observedEnd?: { t: number; left: number; right: number };
  totalContestedSeconds: number;
  totalNeutralSeconds: number;
  coverage: number;
  efficiency: {
    leftFirsts: number;
    rightFirsts: number;
    leftHolds: number;
    rightHolds: number;
    leftBreaks: number;
    rightBreaks: number;
    avgBreakLeft?: number;
    avgBreakRight?: number;
    avgCaptureLeft?: number;
    avgCaptureRight?: number;
  };
};

// Ignore a single impossible score excursion only when both neighbors
// support continuous scoring. Preserve raw HUD evidence and manual edits.
function isolatedError(reads: Reading[], i: number) {
  const a = reads[i - 1], b = reads[i], c = reads[i + 1];
  if (!a || !c || b.original || c.t - a.t > 3) return false;
  if (c.left < a.left || c.right < a.right ||
      c.left + c.right - a.left - a.right > c.t - a.t + 1) return false;
  return b.left < a.left || b.right < a.right ||
    b.left > c.left || b.right > c.right;
}

const MAX_ATTRIBUTABLE_GAP = 15;

function findGapReason(
  a: number,
  b: number,
  ranges: Cut[],
  replays: Set<Cut>,
): UnknownInterval["reason"] {
  for (const c of ranges) {
    if (c.b <= a || c.a >= b) continue;
    if (replays.has(c)) return "Replay";
    if (c.label === "Broadcast" || c.label === "Uncertain")
      return "Broadcast gap";
  }
  return "Unreadable score";
}

function hasNonGameplayGap(
  a: number,
  b: number,
  ranges: Cut[],
  replays: Set<Cut>,
): boolean {
  return ranges.some(
    (c) =>
      c.b > a &&
      c.a < b &&
      (replays.has(c) || c.label === "Broadcast" || c.label === "Uncertain"),
  );
}

function effectiveChapterEnd(
  chapter: Chapter,
  lastHillStart: number,
  ranges: Cut[],
  replays: Set<Cut>,
): number {
  let end = chapter.end;
  const chapterRanges = ranges.filter(
    (c) =>
      c.b > lastHillStart &&
      c.a < chapter.end &&
      !replays.has(c) &&
      c.label !== "Broadcast" &&
      c.label !== "Uncertain",
  );
  for (let i = 0; i < chapterRanges.length - 1; i++) {
    const cur = chapterRanges[i];
    const next = chapterRanges[i + 1];
    const gap = next.a - cur.b;
    const curLast = cur.readings?.at(-1);
    const nextReads = next.readings ?? [];
    const nextStatic =
      nextReads.length > 0 &&
      nextReads.every(
        (r) =>
          r.left === nextReads[0].left && r.right === nextReads[0].right,
      );
    if (
      gap >= 5 &&
      ((curLast && Math.max(curLast.left, curLast.right) >= 250) ||
        (gap >= 15 && nextStatic && next.label !== chapter.mode))
    ) {
      end = cur.b;
      break;
    }
  }
  return Math.max(lastHillStart, end);
}

export function analyzeHardpoint(
  chapter: Chapter,
  ranges: Cut[],
  replays: Set<Cut>,
  fast = false,
): HardpointAnalytics {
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
      if (r.t >= Math.max(c.a, chapter.start) && r.t < Math.min(c.b, chapter.end) && r.map === chapter.map) {
        sampleMap.set(r.t, r);
      }
    }
  }
  const reads = [...sampleMap.values()].sort((a, b) => a.t - b.t);
  const hills: HillSummary[] = [];
  const boundaryChanges: BoundaryChange[] = [];

  if (!chapter.hills.length) {
    return {
      map: chapter.map,
      name: chapter.name,
      fast,
      hills: [],
      rotations: [],
      pointComparisons: [],
      boundaryChanges: [],
      totalLeft: 0,
      totalRight: 0,
      boundaryLeft: 0,
      boundaryRight: 0,
      uncertainLeft: 0,
      uncertainRight: 0,
      observedStart: reads[0]
        ? { t: reads[0].t, left: reads[0].left, right: reads[0].right }
        : undefined,
      observedEnd: reads.at(-1)
        ? {
            t: reads.at(-1)!.t,
            left: reads.at(-1)!.left,
            right: reads.at(-1)!.right,
          }
        : undefined,
      totalContestedSeconds: 0,
      totalNeutralSeconds: 0,
      coverage: 0,
      efficiency: {
        leftFirsts: 0,
        rightFirsts: 0,
        leftHolds: 0,
        rightHolds: 0,
        leftBreaks: 0,
        rightBreaks: 0,
      },
    };
  }

  let prevHillLast: Reading | undefined;
  const trimmedEnd = effectiveChapterEnd(
    chapter,
    chapter.hills.at(-1)!.t,
    ranges,
    replays,
  );

  for (let i = 0; i < chapter.hills.length; i++) {
    const h = chapter.hills[i];
    const start = h.t;
    const end =
      i + 1 < chapter.hills.length
        ? Math.max(start, chapter.hills[i + 1].t)
        : trimmedEnd;
    const duration = Math.max(1, end - start);
    const raw = reads.filter((r) => r.t >= start && r.t < end);
    const rejectedScores: number[] = [];
    const hr = raw.filter((r, j) => {
      if (fast || !isolatedError(raw, j) ||
          hasNonGameplayGap(raw[j-1].t, raw[j+1].t, ranges, replays)) return true;
      rejectedScores.push(r.t);
      return false;
    });
    let continuous = !fast && !!hr.length && hr[0].t - start <= 1;
    let timeToBreak: number | undefined;

    let leftPoints = 0;
    let rightPoints = 0;
    let uncertainLeft = 0;
    let uncertainRight = 0;
    let heldLeftSeconds = 0;
    let heldRightSeconds = 0;
    let neutralSeconds = 0;
    let contestedSeconds = 0;
    let contestedStart: number | undefined;
    let firstCapture: "left" | "right" | undefined;
    let firstCaptureTime: number | undefined;
    let brokenBy: "left" | "right" | undefined;
    let breakTime: number | undefined;
    const unknownIntervals: UnknownInterval[] = [];

    if (prevHillLast && hr[0]) {
      const first = hr[0];
      const dL = first.left - prevHillLast.left;
      const dR = first.right - prevHillLast.right;
      const dt = first.t - prevHillLast.t;
      if (dL !== 0 || dR !== 0) {
        const uncertain =
          dL < 0 ||
          dR < 0 ||
          dt > MAX_ATTRIBUTABLE_GAP ||
          dL + dR > dt + 2 ||
          hasNonGameplayGap(prevHillLast.t, first.t, ranges, replays);
        boundaryChanges.push({
          fromHillIndex: i - 1,
          toHillIndex: i,
          prevT: prevHillLast.t,
          t: first.t,
          left: dL,
          right: dR,
          uncertain,
        });
      }
    }

    if (hr.length > 0 && hr[0].t - start >= 3) {
      unknownIntervals.push({
        a: start,
        b: hr[0].t,
        reason: findGapReason(start, hr[0].t, ranges, replays),
      });
    } else if (hr.length === 0) {
      unknownIntervals.push({
        a: start,
        b: end,
        reason: findGapReason(start, end, ranges, replays),
      });
    }

    for (let j = 0; j < hr.length; j++) {
      const cur = hr[j];
      if (!fast) {
        if (cur.contested) {
          contestedSeconds++;
          contestedStart ??= cur.t;
        } else if (cur.owner === "left") heldLeftSeconds++;
        else if (cur.owner === "right") heldRightSeconds++;
        else if (cur.owner === "neutral") neutralSeconds++;
      }
      if (j === 0) continue;
      const prev = hr[j - 1];
      const dt = cur.t - prev.t;
      if (dt >= 3) {
        unknownIntervals.push({
          a: prev.t + 1,
          b: cur.t,
          reason: findGapReason(prev.t + 1, cur.t, ranges, replays),
        });
      }
      const dL = cur.left - prev.left;
      const dR = cur.right - prev.right;
      const gapBlocked =
        dt > MAX_ATTRIBUTABLE_GAP ||
        hasNonGameplayGap(prev.t, cur.t, ranges, replays);
      const maxStep = fast ? Math.max(dt + 2, 12) : dt + 2;
      const plausible =
        !gapBlocked &&
        dL >= 0 &&
        dR >= 0 &&
        dL + dR <= maxStep &&
        dL <= 60 &&
        dR <= 60;

      if (!plausible || dt > 2 || dL + dR > dt + 1 || (dL > 0 && dR > 0))
        continuous = false;
      if (!plausible) {
        if (dL > 0) uncertainLeft += dL;
        if (dR > 0) uncertainRight += dR;
        continue;
      }

      leftPoints += dL;
      rightPoints += dR;

      if (!fast && dt === 1 && !cur.owner && !cur.contested) {
        if (dL > 0 && dR === 0) heldLeftSeconds++;
        else if (dR > 0 && dL === 0) heldRightSeconds++;
      }

      // Use the first scoring tick, avoiding one-frame owner color flicker.
      const side = dL > 0 && !dR ? "left" : dR > 0 && !dL ? "right" : undefined;
      if (continuous && side) {
        if (!firstCapture) {
          firstCapture = side;
          firstCaptureTime = cur.t;
        } else if (side !== firstCapture && !brokenBy) {
          brokenBy = side;
          breakTime = cur.t;
          timeToBreak = cur.t - firstCaptureTime!;
        }
      }
    }

    if (hr.length > 0 && end - (hr.at(-1)!.t + 1) >= 3) {
      const tailStart = hr.at(-1)!.t + 1;
      unknownIntervals.push({
        a: tailStart,
        b: end,
        reason: findGapReason(tailStart, end, ranges, replays),
      });
    }

    const sampledSeconds = hr.length;
    const coverage = Math.min(1, sampledSeconds / duration);
    const hasUncertain = uncertainLeft > 0 || uncertainRight > 0;
    const status: HillSummary["status"] =
      coverage >= 0.85 && !hasUncertain
        ? "complete"
        : coverage >= 0.35 && sampledSeconds >= 3
          ? "partial"
          : "incomplete";

    let outcome: HillOutcome = "unknown";
    if (leftPoints > 0 && rightPoints > 0) {
      outcome = "split";
    } else if (continuous && status === "complete" &&
        end - hr.at(-1)!.t <= 2 && duration >= 55 && duration <= 65) {
      if (leftPoints > 0 && rightPoints === 0) outcome = "left-hold";
      else if (rightPoints > 0 && leftPoints === 0) outcome = "right-hold";
      else if (neutralSeconds >= duration * 0.85) outcome = "neutral";
    }

    const prev = hills.at(-1);
    const holdStreak = outcome === "left-hold" || outcome === "right-hold"
      ? 1 + (prev?.outcome === outcome ? prev.holdStreak ?? 0 : 0)
      : undefined;

    hills.push({
      index: i,
      label: hillLabel(h, i),
      point: h.point,
      rotation: h.rotation,
      start,
      end,
      duration,
      leftPoints,
      rightPoints,
      uncertainLeft,
      uncertainRight,
      firstCapture,
      firstCaptureTime,
      timeToCapture:
        firstCaptureTime !== undefined ? firstCaptureTime - start : undefined,
      brokenBy,
      breakTime,
      timeToBreak,
      holdStreak,
      rejectedScores,
      outcome,
      heldLeftSeconds,
      heldRightSeconds,
      neutralSeconds,
      contestedSeconds,
      contestedStart,
      sampledSeconds,
      coverage,
      status,
      unknownIntervals,
      firstReading: hr[0]
        ? { t: hr[0].t, left: hr[0].left, right: hr[0].right }
        : undefined,
      lastReading: hr.at(-1)
        ? {
            t: hr.at(-1)!.t,
            left: hr.at(-1)!.left,
            right: hr.at(-1)!.right,
          }
        : undefined,
    });

    prevHillLast = hr.at(-1);
  }

  const rotMap = new Map<number, HillSummary[]>();
  for (const h of hills) {
    if (h.rotation == null) continue;
    const list = rotMap.get(h.rotation) ?? [];
    list.push(h);
    rotMap.set(h.rotation, list);
  }
  const rotations: RotationSummary[] = [...rotMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rotation, list]) => {
      const dur = list.reduce((s, h) => s + h.duration, 0);
      const sampled = list.reduce((s, h) => s + h.sampledSeconds, 0);
      return {
        rotation,
        hills: list.length,
        start: list[0].start,
        leftPoints: list.reduce((s, h) => s + h.leftPoints, 0),
        rightPoints: list.reduce((s, h) => s + h.rightPoints, 0),
        uncertainLeft: list.reduce((s, h) => s + h.uncertainLeft, 0),
        uncertainRight: list.reduce((s, h) => s + h.uncertainRight, 0),
        contestedSeconds: list.reduce((s, h) => s + h.contestedSeconds, 0),
        coverage: dur > 0 ? Math.min(1, sampled / dur) : 0,
      };
    });

  const pointMap = new Map<number, HillSummary[]>();
  for (const h of hills) {
    if (h.point == null || h.rotation == null) continue;
    const list = pointMap.get(h.point) ?? [];
    list.push(h);
    pointMap.set(h.point, list);
  }
  const pointComparisons: PointComparison[] =
    rotations.length >= 2
      ? [...pointMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([point, list]) => ({
            point,
            rotations: list.map((h) => ({
              rotation: h.rotation!,
              start: h.start,
              leftPoints: h.leftPoints,
              rightPoints: h.rightPoints,
              status: h.status,
            })),
          }))
      : [];

  const totalDur = hills.reduce((s, h) => s + h.duration, 0);
  const totalSampled = hills.reduce((s, h) => s + h.sampledSeconds, 0);

  function meanBreak(side: "left" | "right") {
    const breaks = hills.filter(h => h.brokenBy === side);
    return breaks.length
      ? breaks.reduce((sum, h) => sum + h.timeToBreak!, 0) / breaks.length
      : undefined;
  }
  const decided = hills.filter(h => h.brokenBy || h.holdStreak);
  const leftFirstHills = decided.filter((h) => h.firstCapture === "left");
  const rightFirstHills = decided.filter((h) => h.firstCapture === "right");
  const leftCaps = leftFirstHills
    .map((h) => h.timeToCapture)
    .filter((v): v is number => v !== undefined);
  const rightCaps = rightFirstHills
    .map((h) => h.timeToCapture)
    .filter((v): v is number => v !== undefined);

  return {
    map: chapter.map,
    name: chapter.name,
    fast,
    hills,
    rotations,
    pointComparisons,
    boundaryChanges,
    totalLeft: hills.reduce((s, h) => s + h.leftPoints, 0),
    totalRight: hills.reduce((s, h) => s + h.rightPoints, 0),
    boundaryLeft: boundaryChanges.reduce(
      (s, b) => s + (b.left > 0 ? b.left : 0),
      0,
    ),
    boundaryRight: boundaryChanges.reduce(
      (s, b) => s + (b.right > 0 ? b.right : 0),
      0,
    ),
    uncertainLeft: hills.reduce((s, h) => s + h.uncertainLeft, 0),
    uncertainRight: hills.reduce((s, h) => s + h.uncertainRight, 0),
    observedStart: reads[0]
      ? { t: reads[0].t, left: reads[0].left, right: reads[0].right }
      : undefined,
    observedEnd: reads.at(-1)
      ? {
          t: reads.at(-1)!.t,
          left: reads.at(-1)!.left,
          right: reads.at(-1)!.right,
        }
      : undefined,
    totalContestedSeconds: hills.reduce((s, h) => s + h.contestedSeconds, 0),
    totalNeutralSeconds: hills.reduce((s, h) => s + h.neutralSeconds, 0),
    coverage: totalDur > 0 ? Math.min(1, totalSampled / totalDur) : 0,
    efficiency: {
      leftFirsts: leftFirstHills.length,
      rightFirsts: rightFirstHills.length,
      leftHolds: leftFirstHills.filter((h) => !h.brokenBy).length,
      rightHolds: rightFirstHills.filter((h) => !h.brokenBy).length,
      leftBreaks: rightFirstHills.filter((h) => h.brokenBy === "left").length,
      rightBreaks: leftFirstHills.filter((h) => h.brokenBy === "right").length,
      avgBreakLeft: meanBreak("left"),
      avgBreakRight: meanBreak("right"),
      avgCaptureLeft: leftCaps.length
        ? leftCaps.reduce((a, b) => a + b, 0) / leftCaps.length
        : undefined,
      avgCaptureRight: rightCaps.length
        ? rightCaps.reduce((a, b) => a + b, 0) / rightCaps.length
        : undefined,
    },
  };
}
