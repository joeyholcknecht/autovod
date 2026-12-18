import type { Reading } from "./series.mts";
export const rotations: Record<string, number> = {
  Lotus: 6,
  Munition: 6,
  Lithium: 6,
  Rooftops: 6,
  Sentry: 5,
  "Reactor U92": 5,
};
export type Hill = {
  t: number;
  point?: number;
  rotation?: number;
  votes: number;
};
export type Correction = {
  name?: string;
  hills?: Hill[];
  teams?: [string, string];
  focus?: "left" | "right";
};
export function hillLabel(h: Hill, i: number) {
  return h.point ? "P" + h.point : "Hill " + (i + 1);
}
export function identify(reads: Reading[]) {
  const counts = new Map<string, number>();
  for (const r of reads)
    if (r.arena) counts.set(r.arena, (counts.get(r.arena) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 6 && top[1] > reads.length * 0.5
    ? top[0]
    : undefined;
}
export function detectHills(reads: Reading[], arena?: string): Hill[] {
  if (!reads.length) return [];
  // In this HUD the first second is displayed as 0:59, the final second as 0:00.
  // Repeated keyframes must not manufacture independent votes.
  const groups: { starts: number[]; last: Reading; reset: boolean }[] = [];
  let lastClock: number | undefined;
  let prior: Reading | undefined;
  for (const r of reads) {
    if (prior && (r.left + 5 < prior.left || r.right + 5 < prior.right))
      continue;
    prior = r;
    if (r.clock == null || r.clock === lastClock) continue;
    const reset = lastClock != null && lastClock <= 10 && r.clock >= 50;
    lastClock = r.clock;
    const start = r.t + r.clock - 59;
    const group = groups.at(-1);
    if (
      group &&
      Math.abs(start - group.starts[0]) <= 3 &&
      r.clock < group.last.clock!
    ) {
      group.starts.push(start);
      group.last = r;
    } else groups.push({ starts: [start], last: r, reset });
  }
  const peaks = groups
    .filter((g) => g.starts.length >= 2 || g.reset)
    .map((g) => {
      const sorted = g.starts.sort((a, b) => a - b);
      return {
        start: sorted[Math.floor(sorted.length / 2)],
        votes: sorted.length,
      };
    })
    .sort((a, b) => b.votes - a.votes);
  // Retain competing reset hypotheses only if they are separated in time.
  const chosen: typeof peaks = [];
  for (const p of peaks) {
    if (chosen.some((q) => Math.abs(p.start - q.start) < 42)) continue;
    if (
      p.votes < 3 &&
      !peaks.some(
        (q) => q.votes >= 3 && Math.abs(Math.abs(q.start - p.start) - 60) <= 5,
      )
    )
      continue;
    chosen.push(p);
  }
  chosen.sort((a, b) => a.start - b.start);
  const first = reads[0];
  const cycle = arena ? rotations[arena] : undefined;
  let anchored = !!cycle && first.left + first.right <= 12;
  let ordinal = 0;
  return chosen.map(({ start, votes }, i) => {
    const previous = chosen[i - 1];
    if (previous) {
      const gap = start - previous.start;
      const steps = Math.round(gap / 60);
      if (Math.abs(gap - steps * 60) > 8) anchored = false;
      ordinal += steps;
    } else if (Math.abs(first.t - start) > 20) anchored = false;
    const t = Math.max(start, first.t);
    return anchored && cycle
      ? {
          t,
          votes,
          point: (ordinal % cycle) + 1,
          rotation: Math.floor(ordinal / cycle) + 1,
        }
      : { t, votes };
  });
}
