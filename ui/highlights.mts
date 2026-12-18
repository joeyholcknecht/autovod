import type { Cut } from "./reel.mts";
import type { Chapter, Reading } from "./series.mts";
import { analyzeHardpoint } from "./hardpoint.mts";
import { analyzeSnD } from "./modes.mts";
import { analyzeCombat } from "./combat.mts";
import { detectSpawnFlips } from "./minimap.mts";

export type Highlight = Cut & { event: number; kind: string };
type Side = "left" | "right";
const mask = (r: Reading | undefined, s: Side) => s === "left" ? r?.alive_l : r?.alive_r;
const count = (n?: number) => n == null ? -1 : n.toString(2).split("1").length-1;

export function highlights(ch: Chapter, ranges: Cut[], replays: Set<Cut>, duration: number, fast=false, roster=true) {
  const picks: Highlight[] = [];
  if (fast) return picks;
  const valid = ranges.filter(c => !replays.has(c) && !["Broadcast","Uncertain"].includes(c.label)
    && c.b > ch.start && c.a < ch.end);
  const samples = new Map<number,Reading>();
  for (const c of valid) for (const r of c.readings ?? [])
    if (r.map===ch.map && r.t>=Math.max(c.a,ch.start) && r.t<Math.min(c.b,ch.end)) samples.set(r.t,r);
  const rows = [...samples.values()].sort((a,b)=>a.t-b.t);
  const team = (s:Side) => ch.teams?.[s==="left"?0:1] || (s==="left"?"Left":"Right");
  function suggest(kind:string, t:number, title:string, lead=8, tail=5) {
    if (!samples.has(t)) return;
    const cut = valid.find(c=>c.a<=t && c.b>t);
    if (!cut) return;
    const a = Math.max(0,ch.start,cut.a,t-lead);
    const b = Math.min(duration,ch.end,cut.b,t+tail);
    if (b-a<3 || b<=t || picks.some(p=>Math.abs(p.event-t)<5)) return;
    picks.push({kind,event:t,a,b,label:"M"+ch.map+" · "+title,evidence:"Suggested · "+kind});
  }
  if (ch.mode==="Hardpoint") {
    for (const h of analyzeHardpoint(ch,ranges,replays).hills) {
      if (h.breakTime!=null && h.brokenBy)
        suggest("Break",h.breakTime,h.label+" break · "+team(h.brokenBy));
      if (h.holdStreak && h.firstCaptureTime!=null && h.firstCapture)
        suggest("Hold",h.firstCaptureTime,h.label+" hold · "+team(h.firstCapture),4,12);
    }
  }
  if (roster && ch.mode==="Search & Destroy") {
    for (const round of analyzeSnD(ch,ranges,replays).rounds) {
      if (!round.winner || round.winTime==null) continue;
      const side=round.winner, other=side==="left"?"right":"left";
      const end=round.winTime;
      const one=rows.find(r=>r.t>=Math.max(round.start,end-20) && r.t<end-1 &&
        count(mask(r,side))===1 && count(mask(r,other))>=2 &&
        mask(r,side)===mask(samples.get(r.t+1),side) && count(mask(samples.get(r.t+1),other))>=2);
      if (!one) continue;
      let t=one.t;
      while(t<end && mask(samples.get(t),side)===mask(one,side)) t++;
      if (t===end) suggest("Clutch",end,"R"+round.round+" possible clutch · "+team(side),end-one.t+3,3);
    }
  }
  const combat=roster ? analyzeCombat(ch,ranges,replays) : {events:[],wipesL:[],wipesR:[]};
  for (const side of ["left","right"] as const) {
    for (const t of side==="left"?combat.wipesL:combat.wipesR) {
      if (count(mask(samples.get(t-1),side))>0 && mask(samples.get(t+1),side)===0)
        suggest("Wipe",t,team(side)+" wiped");
    }
  }
  for (const flip of detectSpawnFlips(rows,ch)) {
    const key = flip.side==="left"?"pos_l":"pos_r";
    if ([0,1,2].every(dt=>(samples.get(flip.t+dt)?.[key]?.length??0)>=2))
      suggest("Flip",flip.t,team(flip.side)+" lane flip · "+flip.from+" → "+flip.to);
  }
  for (const e of combat.events) {
    const bit=1<<(e.slot-1);
    if (e.traded || ![1,2,3,4,5].every(dt=>{const r=samples.get(e.t+dt);return r?.alive_l!=null && r.alive_r!=null;})) continue;
    const after=mask(samples.get(e.t+1),e.side);
    if (after!=null && !(after & bit) && [1,2].every(dt=>((mask(samples.get(e.t-dt),e.side)??0)&bit)!==0))
      suggest("Untraded",e.t,team(e.side)+" #"+(e.slot+(e.side==="right"?4:0))+" untraded",6,6);
  }
  return picks.sort((a,b)=>a.event-b.event);
}
