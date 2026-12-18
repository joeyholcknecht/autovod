import { series } from "./series.mts";
import type { SavedReviewEntry } from "./library.mts";
import { analyzeHardpoint } from "./hardpoint.mts";
import { analyzeRotations } from "./rotations.mts";
import { analyzeCombat } from "./combat.mts";
import { analyzeSnD, analyzeHijack } from "./modes.mts";

export const norm = (s?:string) => (s??"").trim().replace(/\s+/g," ").toLowerCase();
export const named = (s?:string) => !["","left","right","team a","team b"].includes(norm(s));
export type Assignment = "a"|"b"|"skip";
export function indexReviews(entries:SavedReviewEntry[]) {
  const seen = new Set<string>();
  return entries.flatMap(entry=>{
    if (seen.has(entry.id)) return [];
    seen.add(entry.id);
    const {data,path}=entry;
    const {chapters,replays}=series(data.ranges??[],data.edits,data.seriesTeams);
    if (!chapters.length) return [];
    return [{entry,chapters,replays,filename:path.split(/[\\/]/).pop() || path,
      type:data.matchType ?? "match", a:data.seriesTeams?.a.trim() || "Team A",
      b:data.seriesTeams?.b.trim() || "Team B"}];
  });
}
export type Session=ReturnType<typeof indexReviews>[number];
type Support = { readable:number; expected:number };
export type Evidence=Support & {t:number; label:string; success:number; total:number; detail:string};
export type ReviewMap={
  session:Session; opponent:string; arena:string; mode:string; map:number;
  events:Evidence[];
};
export function coachingMaps(sessions:Session[], team:string, assignments:Record<string,Assignment>={}) {
  const result:ReviewMap[]=[];
  for (const session of sessions) {
    const {entry,chapters,replays}=session;
    const {data,id}=entry;
    const manual=assignments[id];
    if (manual==="skip" || data.fast || !entry.exists) continue;
    for (const ch of chapters) {
      const names=ch.teams??["",""];
      const left=named(team) && norm(team)===norm(names[0]);
      const right=named(team) && norm(team)===norm(names[1]);
      if (!manual && left===right) continue;
      const side=(manual ? (manual==="a")!==!!ch.swapped : left) ? "left":"right";
      const idx=side==="left"?0:1;
      const opponent=names[1-idx];
      const events:Evidence[]=[];
      const arena=ch.name || "Unknown map";
      const samples=new Map(data.ranges.filter(c=>!replays.has(c) && !["Broadcast","Uncertain"].includes(c.label))
        .flatMap(c=>(c.readings??[]).filter(r=>r.map===ch.map && r.t>=c.a && r.t<c.b && r.t>=ch.start && r.t<ch.end)
          .map(r=>[r.t,r] as const)));
      const rejected=new Set<number>();
      function add(label:string,t:number,success:number,total:number,detail:string,
        start:number,end:number,signal:"score"|"markers"|"roster"="score") {
        let readable=0, expected=0;
        for(let s=Math.ceil(start);s<end;s++) {
          expected++;
          const r=samples.get(s);
          if(!r || rejected.has(s)) continue;
          if(signal==="markers") {
            if((idx?r.pos_r:r.pos_l)?.length) readable++;
          } else if(signal==="roster") {
            if(r.alive_l!=null && r.alive_r!=null) readable++;
          } else {
            const prev=samples.get(s-1);
            if(r.original || !Number.isFinite(r.left+r.right)) continue;
            if(prev && (prev.left>r.left || prev.right>r.right ||
               r.left+r.right-prev.left-prev.right>(ch.mode==="Search & Destroy"?1:3))) continue;
            readable++;
          }
        }
        events.push({label,t,success,total,detail,readable,expected});
      }
      if(ch.mode==="Hardpoint") {
        const hp=analyzeHardpoint(ch,data.ranges,replays);
        for (const h of hp.hills) {
          for(const t of h.rejectedScores) rejected.add(t);
          const point=(h.rotation?"R"+h.rotation+" ":"")+h.label;
          if(h.firstCapture && (h.brokenBy || h.holdStreak)) {
            const defending=h.firstCapture===side;
            const won=defending?!h.brokenBy:h.brokenBy===side;
            add(defending?"Holds":"Breaks",h.breakTime??h.firstCaptureTime??h.start,+won,1,
              point+" · "+(defending?(won?"Held":"Broken by opponent"):(won?"Broke hill":"Opponent held")),h.start,h.end);
          }
          if (ch.name && h.point && h.status==="complete" && h.duration>=55 && h.duration<=65 &&
              !h.unknownIntervals.length && h.leftPoints+h.rightPoints>0) {
            const ours=idx?h.rightPoints:h.leftPoints, theirs=idx?h.leftPoints:h.rightPoints;
            add("Points · "+arena+" P"+h.point,h.start,ours,ours+theirs,point+" · "+ours+"–"+theirs+" observed",h.start,h.end);
          }
        }
        for(const h of analyzeRotations(ch,data.ranges,replays)) {
          const setup=h[side];
          if(setup) add("Early setups",setup.t??h.start-15,+setup.early,1,
            h.label+" · "+(setup.t==null?"No setup seen":(h.start-setup.t)+"s before activation"),h.start-15,h.start,"markers");
          for(const e of h.events) if(e.side===side)
            add("Near spawns",e.t,+e.near,1,h.label+(e.near?" · Near estimate":" · Far estimate"),e.t-2,e.t+3,"markers");
        }
      } else if(ch.mode==="Search & Destroy") {
        for(const r of analyzeSnD(ch,data.ranges,replays).rounds)
          if(r.winner) add("S&D rounds",r.start,+(r.winner===side),1,"R"+r.round+(r.winner===side?" won":" lost"),r.start,r.end+1);
      } else if(ch.mode==="Hijack") {
        for(const r of analyzeHijack(ch,data.ranges,replays).runs)
          add("Hijack run points",r.start,r.side===side?r.points:0,r.points,(r.side===side?"Our":"Opponent")+" run · +"+r.points,r.start,r.end+1);
      }
      if(data.objectiveVersion===2) {

        for(const e of analyzeCombat(ch,data.ranges,replays).events) {
          if(e.side!==side) continue;
          const bit=1<<(e.slot-1);
          const alive=(t:number)=>idx?samples.get(t)?.alive_r:samples.get(t)?.alive_l;
          if(!((alive(e.t-1)??0)&bit) || ((alive(e.t+1)??15)&bit)) continue;
          if(!Array.from({length:7},(_,i)=>samples.get(e.t-1+i)).every(r=>r?.alive_l!=null && r.alive_r!=null)) continue;
          const player=ch.players?.[idx]?.[e.slot-1]?.trim();
          const detail=(player||"#"+(e.slot+idx*4))+(e.traded?" · Traded":" · Untraded");
          add("Traded deaths",e.t,+e.traded,1,detail,e.t-1,e.t+6,"roster");
          if(player && !/^(player|p|#)\s*\d+$/i.test(player))
            add("Trades · "+player.toUpperCase(),e.t,+e.traded,1,detail,e.t-1,e.t+6,"roster");
        }
      }
      result.push({session,events,arena,mode:ch.mode,map:ch.map,opponent:named(opponent)?opponent:"Unknown opponent"});
    }
  }
  return result;
}

export function summarizeCoaching(maps:ReviewMap[]) {
  const groups=new Map<string,Array<Evidence & {source:ReviewMap}>>();
  for(const source of maps) for(const e of source.events) {
    const list=groups.get(e.label)??[];
    list.push({...e,source});
    groups.set(e.label,list);
  }
  return [...groups].map(([label,events])=>{
    const bySession=new Map<string,number>();
    let total=0, success=0;
    for(const e of events) {
      total+=e.total;
      success+=e.success;
      const id=e.source.session.entry.id;
      bySession.set(id,(bySession.get(id)??0)+2*e.success-e.total);
    }
    const weak=[...bySession.values()].filter(n=>n<0).length;
    const expected=events.reduce((s,e)=>s+e.expected,0);
    const readable=events.reduce((s,e)=>s+e.readable,0);
    return {label,events,success,total,readable,expected,rate:success/total,sessions:bySession.size,weak};
  }).sort((a,b)=>b.weak-a.weak || a.rate-b.rate || a.label.localeCompare(b.label));
}
export type Metric=ReturnType<typeof summarizeCoaching>[number];
export const scoreText=(m:Metric)=>Math.round(m.rate*100)+"% · "+m.success+"/"+m.total;
export function drill(label:string) {
  if(label.startsWith("Points ·")) return "Compare the opening setup and first break on this hill.";
  if(label==="Holds") return "Review how the first setup broke down after taking control.";
  if(label==="Breaks") return "Compare entry timing on successful and failed breaks.";
  if(label==="Early setups") return "Review the final 15 seconds before each rotation.";
  if(label==="Near spawns") return "Check the minimap before each estimated far spawn.";
  if(label==="S&D rounds") return "Compare the opening routes in lost and won rounds.";
  if(label==="Hijack run points") return "Review the start of the opponent’s longest scoring runs.";
  return "Check teammate spacing before each untraded death.";
}

export function confidence(s:Support) {
  return s.expected ? Math.round(100*s.readable/s.expected)+"%" : "—";
}
type Observation=Metric["events"][number];
export function checkKey(e:Observation) {
  return JSON.stringify([e.source.session.entry.id,e.source.map,e.label,e.t,e.detail,e.success,e.total]);
}
export function agreement(m:Metric,checks:Record<string,boolean>) {
  const rated=m.events.map(e=>checks[checkKey(e)]).filter(v=>typeof v==="boolean");
  const correct=rated.filter(Boolean).length;
  return rated.length ? Math.round(correct*100/rated.length)+"% ("+correct+"/"+rated.length+")" : "No checks yet";
}
