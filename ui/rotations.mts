import type { Reading, Chapter } from "./series.mts";
import type { Cut } from "./reel.mts";
import { hillLabel } from "./hills.mts";

type Point = [number, number];
type Side = "left" | "right";
const sides = ["left", "right"] as const;
const points = (r: Reading | undefined, side: Side) =>
  (side === "left" ? r?.pos_l : r?.pos_r) ?? [];
// The normalized minimap is sampled at 192 x 120. Distances use % of width.
const distance = (a: Point, b: Point) =>
  Math.hypot(a[0] - b[0], (a[1] - b[1]) * 120 / 192);

function target(rows: Reading[]): Point | undefined {
  const frames = rows.flatMap(r =>
    !r.contested && (r.owner === "left" || r.owner === "right")
      ? [points(r, r.owner)] : []).filter(ps => ps.length);
  // A stationary objective follows the owning color. Each second votes once.
  const candidates = frames.flat().map(p => ({
    p, votes: frames.filter(ps => ps.some(q => distance(p, q) <= 4)).length,
  })).sort((a,b) => b.votes - a.votes);
  const top = candidates[0];
  if (!top || top.votes < 8 || top.votes < frames.length * .45 ||
      candidates.some(c => c.votes >= top.votes * .9 && distance(c.p, top.p) > 9))
    return undefined;
  return top.p;
}

export function hillCenters(ch:Chapter,ranges:Cut[],replays:Set<Cut>,fast=false){
  if(fast || ch.mode!=="Hardpoint")return [];
  const samples=new Map<number,Reading>();
  for(const c of ranges){
    if(replays.has(c)||["Broadcast","Uncertain"].includes(c.label)) continue;
    for(const r of c.readings??[]) if(r.map===ch.map && r.t>=Math.max(c.a,ch.start) && r.t<Math.min(c.b,ch.end)) samples.set(r.t,r);
  }
  return findCenters(ch,[...samples.values()]);
}

function findCenters(ch:Chapter,rows:Reading[]){
  return ch.hills.map((h,i) => target(rows.filter(r =>
    r.t >= h.t && r.t < Math.min(h.t + 55, ch.hills[i+1]?.t ?? ch.end))));
}

type Spawn = { t: number; side: Side; p: Point };
export function analyzeRotations(ch: Chapter, ranges: Cut[], replays: Set<Cut>, fast = false) {
  if (fast || ch.mode !== "Hardpoint" || ch.hills.length < 2) return [];
  const samples = new Map<number, Reading>();
  for (const c of ranges) {
    if (replays.has(c) || c.label === "Broadcast" || c.label === "Uncertain") continue;
    for (const r of c.readings ?? []) {
      if (r.map === ch.map && r.t >= Math.max(c.a,ch.start) && r.t < Math.min(c.b,ch.end))
        samples.set(r.t, r);
    }
  }
  const rows = [...samples.values()].sort((a,b) => a.t - b.t);
  const centers=findCenters(ch,rows);
  const candidates: Spawn[] = [];
  for (const {t} of rows) {
    for (const side of sides) {
      const [a,b,now,next] = [-2,-1,0,1].map(dt => points(samples.get(t+dt),side));
      if (!a.length || !b.length || !next.length) continue;
      const fresh = now.filter(p =>
        [...a,...b].every(q => distance(p,q) > 14) &&
        next.some(q => distance(p,q) < 9));
      if (fresh.length !== 1) continue;
      const p = fresh[0];
      if (p[1] < 18 || p[1] > 92) continue;
      if (points(samples.get(t+2),side).some(q =>
          distance(p,q) >= 2 && distance(p,q) <= 14 && next.some(m =>
            distance(m,p) < 9 && distance(m,q) < 9)))
        candidates.push({t,side,p});
    }
  }
  // Require a separate appearance at the same location on this map.
  const spawns = candidates.filter(e => candidates.some(f =>
    e.side === f.side && Math.abs(e.t-f.t) >= 7 && distance(e.p,f.p) <= 5));

  return ch.hills.slice(1).map((h,i) => {
    const start = h.t, gap = start - ch.hills[i].t;
    const old = centers[i], center = centers[i+1];
    const usable = center && old && gap >= 55 && gap <= 65 && distance(center,old) >= 15;
    const before = rows.filter(r => r.t >= start-15 && r.t < start);
    function setup(side: Side) {
      if (!usable || !center || !old) return undefined;
      const seen = before.filter(r => points(r,side).length);
      if (seen.length < 12) return undefined;
      const near = seen.filter(r => points(r,side).some(p =>
        distance(p,center) <= 10 && distance(p,old) > 7));
      const first = near.find((r,j) => near[j+2]?.t === r.t + 2 &&
        points(r,side).some(p => distance(p,center) <= 10 && distance(p,old) > 7 &&
          points(near[j+2],side).some(q => distance(q,center) <= 10 && distance(q,old) > 7 &&
            distance(p,q) >= 2 && distance(p,q) <= 14 &&
            points(near[j+1],side).some(m => distance(m,center) <= 10 &&
              distance(m,old) > 7 && distance(p,m) <= 8 && distance(m,q) <= 8))));
      if (!first && seen.length < 15) return undefined;
      return { t: first?.t, early: !!first && start-first.t >= 5 };
    }
    const events = usable && center && old ? spawns.flatMap(e => {
      if (e.t < start-15 || e.t >= start+15) return [];
      const d = distance(e.p,center);
      if (d <= 7 || distance(e.p,old) <= 7) return [];
      return [{...e, near: d <= 30}];
    }) : [];
    return { start, label: hillLabel(h,i+1), rotation: h.rotation,
      center: usable ? center : undefined, left: setup("left"), right: setup("right"), events };
  });
}
