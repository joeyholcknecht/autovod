import type { Chapter } from "./series.mts";
import type { Cut } from "./reel.mts";

export type Hit = [number, number, number, 1?]; // HUD slot, x, y, optional bomb badge
export type Track = { start: number; end: number; frames: Hit[][] };
type Point = { t: number; x: number; y: number };
export function connected(a: Point, b: Point) {
  return b.t - a.t === .5 && Math.hypot(a.x-b.x,a.y-b.y) <= 55;
}

export function playerPath(track: Track | undefined, slot: number, ch: Chapter,
  ranges: Cut[], replays: Set<Cut>) {
  if (!track || track.start !== Math.floor(ch.start) || track.end !== Math.ceil(ch.end)) return [];
  const times = new Set<number>();
  for (const c of ranges) {
    if (replays.has(c) || c.label === "Broadcast" || c.label === "Uncertain") continue;
    for (const r of c.readings ?? [])
      if (r.map === ch.map && r.t >= c.a && r.t < c.b && r.t >= ch.start && r.t < ch.end)
        times.add(r.t);
  }
  const path: Point[] = [];
  track.frames.forEach((frame,i) => {
    const t = track.start + i / 2;
    if (!times.has(Math.floor(t)) || t >= ch.end) return;
    const match = frame.find(p => p[0] === slot);
    if (match) path.push({t,x:match[1],y:match[2]});
  });
  return path.filter((p,i) => (i > 0 && connected(path[i-1],p)) ||
    (i+1 < path.length && connected(p,path[i+1])));
}

export function playerGrid(path: Point[]) {
  const cells = Array.from({length:96}, () => ({count:0, t:undefined as number | undefined}));
  for (const p of path) {
    const cell = cells[Math.floor(p.y/45)*12+Math.floor(p.x/48)];
    cell.t ??= p.t;
    cell.count++;
  }
  return cells;
}

export async function scanPlayerMaps(
  chapters: Chapter[],
  decode: (start:number,seconds:number)=>Promise<Hit[][]>,
  cancelled: ()=>boolean,
  report: (map:number,percent:number)=>void,
  save: (map:number,track:Track)=>Promise<void>,
) {
  const jobs=chapters.map(ch=>({map:ch.map,start:Math.floor(ch.start),end:Math.ceil(ch.end)}))
    .filter(j=>j.end>j.start);
  const total=jobs.reduce((n,j)=>n+j.end-j.start,0);
  let done=0;
  for(const {map,start,end} of jobs) {
    const frames: Hit[][]=[];
    for(let t=start;t<end;t+=30) {
      if(cancelled()) return false;
      report(map,Math.floor(100*done/total));
      const seconds=Math.min(30,end-t);
      const chunk=await decode(t,seconds);
      if(cancelled()) return false;
      frames.push(...chunk.slice(0,seconds*2));
      while(frames.length<(t-start+seconds)*2) frames.push([]);
      done+=seconds;
    }
    await save(map,{start,end,frames});
    report(map,Math.floor(100*done/total));
  }
  return true;
}
