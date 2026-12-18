import type {Hit,Track} from "./players.mts";
import {connected} from "./players.mts";
import {arenaName} from "./maps.mts";
import type {Chapter,Reading} from "./series.mts";
import type {Cut} from "./reel.mts";

// Playback evidence is temporary. Never feed these paths into saved statistics.
export function playbackPaths(ch:Chapter, chunks:Track[], ranges:Cut[], replays:Set<Cut>){
  const frames=new Map<number,Hit[]>();
  const blocked=ranges.filter(c=>replays.has(c));
  for(const chunk of chunks)chunk.frames.forEach((frame,i)=>{
    const t=chunk.start+i/2;
    if(t<ch.start || t>=ch.end || blocked.some(c=>t>=c.a&&t<c.b))return;
    const prior=frames.get(t);
    if(!prior){frames.set(t,frame);return;}
    // Overlapping windows may have different context on their edges.
    // Keep each slot once and prefer positive badge evidence.
    const merged=new Map(prior.map(h=>[h[0],h]));
    for(const h of frame)if(!merged.get(h[0])?.[3]||h[3])merged.set(h[0],h);
    frames.set(t,[...merged.values()]);
  });
  const reads=new Map<number,Reading>();
  for(const c of ranges)if(!replays.has(c))for(const r of c.readings??[])
    if(r.map===ch.map&&r.t>=c.a&&r.t<c.b)reads.set(r.t,r);
  const times=[...frames.keys()].sort((a,b)=>a-b);
  return Array.from({length:8},(_,i)=>{
    const points=times.flatMap(t=>{
      const hit=frames.get(t)!.find(h=>h[0]===i+1);
      return hit?[{t,x:hit[1],y:hit[2],...(hit[3]?{carrier:true}:{})}]:[];
    });
    const stable=points.filter((p,j)=>(j>0&&connected(points[j-1],p)) ||
      (j+1<points.length&&connected(p,points[j+1])));
    // Bridge one missed digit only between confirmed runs. No extrapolation
    // across missing footage, kills, suspected replays or large jumps.
    const path:PlaybackPoint[]=[];
    for(const p of stable){
      const prev=path.at(-1);
      if(prev && p.t-prev.t===1 && Math.hypot(p.x-prev.x,p.y-prev.y)<=60){
        const t=prev.t+.5,frame=frames.get(t);
        const alive=[prev.t,t,p.t].every(time=>{
          const row=reads.get(Math.floor(time));
          const mask=i<4?row?.alive_l:row?.alive_r;
          return mask==null || !!(mask & (1<<(i%4)));
        });
        if(alive && frame?.length && !frame.some(hit=>hit[0]===i+1) &&
          !blocked.some(c=>c.a<p.t&&c.b>prev.t)){
          path.push({t,x:(prev.x+p.x)/2,y:(prev.y+p.y)/2,estimated:true,carrier:prev.carrier&&p.carrier});
        }
      }
      // A full second of occlusion needs independent same-team map evidence
      // and affirmative alive readings. Do not project through empty frames.
      if(prev && p.t-prev.t===1.5 && Math.hypot(p.x-prev.x,p.y-prev.y)<=54 &&
         (ch.mode==="Search & Destroy"||ch.mode==="Hijack") &&
         !blocked.some(c=>c.a<p.t&&c.b>prev.t)){
        const bridge=[1,2].map(step=>({
          t:prev.t+step/2,x:prev.x+(p.x-prev.x)*step/3,y:prev.y+(p.y-prev.y)*step/3,
          estimated:true,carrier:prev.carrier&&p.carrier
        }));
        const supported=bridge.every(mid=>{
          const frame=frames.get(mid.t);
          const r=reads.get(Math.floor(mid.t));
          if(!frame?.length||!r||frame.some(h=>h[0]===i+1))return false;
          const mask=i<4?r.alive_l:r.alive_r;
          if(mask==null||!(mask&(1<<(i%4))))return false;
          const team=i<4?r.pos_l:r.pos_r;
          return team?.some(([x,y])=>Math.hypot(x*5.76-mid.x,y*3.6-mid.y)<21 &&
            !frame.some(h=>(h[0]<=4)===(i<4)&&Math.hypot(x*5.76-h[1],y*3.6-h[2])<24));
        });
        if(supported)path.push(...bridge);
      }
      path.push(p);
    }
    return path;
  });
}

type PlaybackPoint={t:number;x:number;y:number;estimated?:boolean;carrier?:boolean};
export function markerAt(points:PlaybackPoint[],pos:number){
  let lo=0,hi=points.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(points[mid].t<=pos)lo=mid+1;else hi=mid;
  }
  const a=points[lo-1],b=points[lo];
  if(!a||pos-a.t>=.5)return;
  if(!b||!connected(a,b)||a.t===pos)return a;
  const f=(pos-a.t)*2;
  return {t:pos,x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f,estimated:a.estimated||b.estimated,carrier:a.carrier};
}

export function teamDots(ch:Chapter,cut:Cut|undefined,pos:number){
  const row=cut?.readings?.find(r=>r.map===ch.map && r.t===Math.floor(pos) && r.t>=cut.a && r.t<cut.b);
  return [row?.pos_l??[],row?.pos_r??[]].flatMap((group,side)=>
    group.map(([x,y])=>({x:x*1.92,y:y*1.2,side})));
}

// Some broadcasts keep the same map counter after a series break. A sustained
// new arena, game mode, fresh score and a second confirming cut are required.
// This is a display-only split. Saved chapters, stats and corrections stay intact.
export function boardChapters(chapters:Chapter[],ranges:Cut[],replays:Set<Cut>,edits?:Record<number,{name?:string}>){
  const blocked=new Set(replays);
  const views=chapters.flatMap(ch=>{
    if(edits?.[ch.map]?.name||!arenaName(ch.name))return [ch];
    const cuts=ranges.filter(c=>c.a<ch.end && c.b>ch.start &&
      ["Hardpoint","Search & Destroy","Hijack"].includes(c.label)).map(c=>({
      c,rows:(c.readings??[]).filter(r=>r.map===ch.map && r.t>=Math.max(c.a,ch.start)&&r.t<Math.min(c.b,ch.end))
    })).filter(v=>v.rows.length>=12);
    for(let i=1;i<cuts.length-1;i++){
      const {c,rows}=cuts[i],next=cuts[i+1],first=rows[0],last=rows.at(-1)!;
      const name=arenaName(first.arena);
      if(!name || name===arenaName(ch.name) || c.label===ch.mode || next.c.label!==c.label ||
        first.left+first.right!==0 || last.t-first.t<30 || last.left+last.right===0 ||
        next.rows[0].left!==last.left || next.rows[0].right!==last.right ||
        !cuts.slice(0,i).some(v=>v.rows.filter(r=>arenaName(r.arena)===arenaName(ch.name)).length>=12) ||
        ![rows,next.rows].every(rs=>rs.filter(r=>arenaName(r.arena)===name).length>=rs.length*.85))continue;
      blocked.delete(c);
      const start=first.t;
      const events=cuts.slice(i).flatMap(v=>v.rows.filter(r=>arenaName(r.arena)===name));
      return [{...ch,end:start,events:ch.events.filter(r=>r.t<start),hills:ch.hills.filter(h=>h.t<start)},
        {...ch,name,start,mode:c.label,events,hills:[],rounds:[]}];
    }
    return [ch];
  });
  // A halftime recap can run directly into the next half without a HUD
  // break. Keep the rollback blocked until the prior score is re-established
  // and the same teams subsequently advance beyond it.
  const cuts:Cut[]=[];
  const last=new Map<number,Reading>();
  for(const c of ranges){
    const rows=(c.readings??[]).filter(r=>r.t>=c.a&&r.t<c.b);
    const first=rows[0];
    if(!first || !blocked.has(c)){
      cuts.push(c);
      if(first && !["Broadcast","Uncertain"].includes(c.label))last.set(first.map,rows.at(-1)!);
      continue;
    }
    const prior=last.get(first.map);
    const same=(r:Reading)=>prior && r.map===prior.map && (!prior.arena||!r.arena||prior.arena===r.arena);
    if(prior && (c.label==="Hijack"||c.label==="Search & Destroy") &&
       (first.left<prior.left||first.right<prior.right)){
      const back=rows.findIndex((r,i)=>i>=3 && r.t-prior.t<150 &&
        rows.slice(i,i+3).length===3 && rows.slice(i,i+3).every(a=>same(a)&&a.left===prior.left&&a.right===prior.right));
      if(back>=0){
        // The recap can still display its closing score before the wipe.
        // Wait until the third matching observation before showing markers.
        const live=rows.slice(back+2), t=live[0].t;
        const valid=live.filter(r=>same(r)&&r.left>=prior.left&&r.right>=prior.right);
        const ahead=valid.filter(r=>r.left>prior.left||r.right>prior.right);
        if(valid.length>=live.length*.95 && valid.length>=15 && valid.at(-1)!.t-t>=20 &&
           ahead.length>=4 && ahead[0].t>=t+3){
          const recap={...c,b:t,readings:rows.slice(0,back+2)};
          blocked.delete(c);blocked.add(recap);
          cuts.push(recap,{...c,a:t,readings:live});
          last.set(first.map,valid.at(-1)!);
          const idx=views.findIndex(ch=>ch.map===first.map&&ch.mode===c.label&&ch.start<t);
          if(idx>=0&&views[idx].end<c.b&&(views[idx+1]?.start??Infinity)>=c.b)
            views[idx]={...views[idx],end:c.b};
          continue;
        }
      }
    }
    cuts.push(c);
  }
  return {views,blocked,cuts};
}
