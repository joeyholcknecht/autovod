import { detectHills, identify, type Correction, type Hill } from "./hills.mts";
import type { Cut } from "./reel.mts";
export type Reading = {
  t: number;
  left: number;
  right: number;
  map: number;
  arena?: string;
  clock?: number;
  contested?: boolean;
  owner?: "left" | "right" | "neutral";
  pos_l?: [number, number][];
  pos_r?: [number, number][];
  colors?: [number, number, number, number];
  alive_l?: number;
  alive_r?: number;
  original?: [number, number];
};
export type SeriesTeams = {
  a: string;
  b: string;
  focus?: "a" | "b";
  playersA?: [string, string, string, string];
  playersB?: [string, string, string, string];
};
export type Chapter = {
  name?: string;
  teams?: [string, string];
  players?: [string[], string[]];
  focus?: "left" | "right";
  swapped?: boolean;
  hills: Hill[];
  map: number;
  mode: string;
  start: number;
  end: number;
  events: Reading[];
  rounds: Reading[];
};
export function score(s: Reading) {
  return s.left + " – " + s.right;
}
function medianColors(
  reads: Reading[],
): [number, number, number, number] | undefined {
  const list = reads
    .map((r) => r.colors)
    .filter((c): c is [number, number, number, number] => !!c);
  if (list.length < 3) return undefined;
  const med = (idx: number) => {
    const vals = list.map((c) => c[idx]).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)];
  };
  return [med(0), med(1), med(2), med(3)];
}
function uvDist(au: number, av: number, bu: number, bv: number) {
  return Math.hypot(au - bu, av - bv);
}
export function seriesScore(chapters: Chapter[]) {
  let winsA = 0;
  let winsB = 0;
  for (const ch of chapters) {
    const last = ch.events.at(-1);
    if (!last || last.left === last.right) continue;
    const finished =
      (ch.mode === "Hardpoint" && Math.max(last.left, last.right) >= 250) ||
      (ch.mode === "Search & Destroy" && Math.max(last.left, last.right) >= 6) ||
      (ch.mode === "Hijack" && ch.events.length >= 10);
    if (!finished) continue;
    const leftWon = last.left > last.right;
    if (ch.swapped ? !leftWon : leftWon) winsA++;
    else winsB++;
  }
  return { winsA, winsB };
}
// Fast recap graphics can show an entire match in seconds, even with
// no earlier score available. Count separate bursts, not single OCR spikes.
function isHardpointRecap(reads: Reading[]) {
  let bursts = 0;
  for (let i = 1; i < reads.length; i++) {
    const a = reads[i - 1], b = reads[i];
    const dt = b.t - a.t;
    if (a.original || b.original || dt <= 0 || dt > 3) continue;
    const gain = b.left + b.right - a.left - a.right;
    if (b.left >= a.left && b.right >= a.right && gain >= dt + 5)
      bursts++;
  }
  const first = reads[0], last = reads.at(-1)!;
  return bursts >= 4 && bursts >= (reads.length - 1) * 0.2 &&
    last.left + last.right - first.left - first.right > last.t - first.t + 12;
}

export function series(
  ranges: Cut[],
  edits: Record<number, Correction> = {},
  seriesTeams?: SeriesTeams,
) {
  const evidence = new Map<number, Reading[]>();
  const chapters: Chapter[] = [];
  const replays = new Set<Cut>();
  const samples = new Map<number, Reading>();
  const modes = new Map<number, Map<string, number>>();
  let previous: Reading | undefined;
  for (const c of ranges) {
    const reads = (c.readings ?? []).filter((r) => r.t >= c.a && r.t < c.b);
    for (const r of reads) samples.set(r.t, r);
    if (reads.length < 3 || ["Uncertain", "Broadcast"].includes(c.label))
      continue;
    const counts = new Map<number, number>();
    for (const r of reads) counts.set(r.map, (counts.get(r.map) ?? 0) + 1);
    const [map, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (count < reads.length * 0.7) continue;
    const stable = reads.filter((r) => r.map === map);
    let ch = chapters.at(-1);
    // A later cut showing earlier series pips or a sustained score drop is suspect.
    const last: Reading | undefined = previous;
    const rollback: boolean =
      !!last &&
      last.map === map &&
      stable
        .slice(0, 3)
        .every((r) => r.left < last.left || r.right < last.right);
    if ((ch && ch.map > map) || rollback ||
        (c.label === "Hardpoint" && isHardpointRecap(stable))) {
      replays.add(c);
      continue;
    }
    if (!ch || ch.map !== map) {
      // A short intermission montage can show an unrelated later map.
      if (count < 8 || (ch && map > ch.map + 1 && count < 30)) continue;
      ch = {
        map,
        mode: c.label,
        start: stable[0].t,
        end: c.b,
        hills: [],
        events: [],
        rounds: [],
      };
      chapters.push(ch);
      evidence.set(map, []);
      modes.set(map, new Map());
      previous = undefined;
    }
    ch.end = c.b;
    const stream = evidence.get(map)!;
    const extra = c.clocks?.filter(([t]) => t >= c.a && t < c.b) ?? [];
    let k = 0;
    for (const [t, clock] of extra) {
      while (k < stable.length && stable[k].t < t) stream.push(stable[k++]);
      if (stable[k]?.t !== t)
        stream.push({ ...stable[Math.max(0, k - 1)], t, clock });
    }
    for (; k < stable.length; k++) stream.push(stable[k]);
    const votes = modes.get(map)!;
    votes.set(c.label, (votes.get(c.label) ?? 0) + count);
    ch.mode = [...votes].sort((a, b) => b[1] - a[1])[0][0];
    const first = stable[0];
    if (
      c.label === "Search & Destroy" &&
      Math.max(first.left, first.right) < 6 &&
      !ch.rounds.some((x) => x.left + x.right === first.left + first.right)
    )
      ch.rounds.push(first);
    for (const r of stable) {
      if (
        !previous ||
        previous.left !== r.left ||
        previous.right !== r.right ||
        r.original
      )
        ch.events.push(r);
      previous = r;
    }
  }
  let baseColors: [number, number, number, number] | undefined;
  for (const ch of chapters) {
    const reads = evidence.get(ch.map)!;
    const edit = edits[ch.map];
    ch.name = edit?.name || identify(reads);
    const chColors = medianColors(reads);
    if (chColors) {
      if (!baseColors) baseColors = chColors;
      else {
        const same =
          uvDist(chColors[0], chColors[1], baseColors[0], baseColors[1]) +
          uvDist(chColors[2], chColors[3], baseColors[2], baseColors[3]);
        const swap =
          uvDist(chColors[0], chColors[1], baseColors[2], baseColors[3]) +
          uvDist(chColors[2], chColors[3], baseColors[0], baseColors[1]);
        if (swap + 18 < same) ch.swapped = true;
      }
    }
    const aName = seriesTeams?.a.trim() || "";
    const bName = seriesTeams?.b.trim() || "";
    ch.teams =
      edit?.teams ??
      (aName || bName
        ? ch.swapped
          ? [bName || "Team B", aName || "Team A"]
          : [aName || "Team A", bName || "Team B"]
        : undefined);
    if (seriesTeams?.playersA || seriesTeams?.playersB) {
      const pA = seriesTeams.playersA ?? ["", "", "", ""];
      const pB = seriesTeams.playersB ?? ["", "", "", ""];
      ch.players = ch.swapped ? [pB, pA] : [pA, pB];
    }
    ch.focus =
      edit?.focus ??
      (seriesTeams?.focus
        ? ch.swapped
          ? seriesTeams.focus === "a"
            ? "right"
            : "left"
          : seriesTeams.focus === "a"
            ? "left"
            : "right"
        : undefined);
    if (ch.mode === "Hardpoint")
      ch.hills = edit?.hills ?? detectHills(reads, ch.name);
  }
  return { chapters, replays, samples };
}
