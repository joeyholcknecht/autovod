import { useMemo, useState } from "react";
import type { Chapter } from "./series.mts";
import type { Cut } from "./reel.mts";
import { highlights } from "./highlights.mts";

export function Highlights({chapter,ranges,replays,duration,fast,roster,busy,clips,seek,openClip}:{
  chapter:Chapter; ranges:Cut[]; replays:Set<Cut>; duration:number; fast:boolean;
  roster:boolean; busy:boolean; clips:Cut[]; seek:(t:number)=>void; openClip:(cut:Cut)=>void;
}) {
  const [filter,setFilter]=useState("");
  const picks=useMemo(()=>highlights(chapter,ranges,replays,duration,fast,roster),
    [chapter,ranges,replays,duration,fast,roster]);
  const kinds=[...new Set(picks.map(p=>p.kind))];
  const selected=kinds.includes(filter)?filter:"";
  return <details className="hp-details">
    <summary>Suggested highlights · {fast?"Standard scan needed":picks.length}</summary>
    <p className="hp-note">{fast?"Quick scans cannot reliably time highlights.":
      "Review these estimates before saving. Select the time to jump or Trim to preview and export."}
      {!fast && !roster && " A new standard scan enables roster events and replaces saved score corrections."}
    </p>
    {picks.length>0 && <div className="mm-controls">
      <select className="mm-phase" aria-label="Highlight type" value={selected}
        onChange={e=>setFilter(e.target.value)}>
        <option value="">All highlights</option>
        {kinds.map(k=><option key={k}>{k}</option>)}
      </select>
    </div>}
    <div style={{maxHeight:260,overflowY:"auto"}}>
      {picks.filter(p=>!selected||p.kind===selected).map(p=>{
        const saved=clips.some(c=>c.a===p.a && c.b===p.b);
        return <div className="row" key={p.event}>
          <button className="grow" onClick={()=>seek(p.event)}>
            <b>{p.label}</b>
            <code>{Math.floor(p.event/60)}:{String(p.event%60).padStart(2,"0")} · {Math.round(p.b-p.a)}s{saved?" · In reel":""}</code>
          </button>
          <button disabled={busy} onClick={()=>openClip({a:p.a,b:p.b,label:p.label,evidence:p.evidence})}>Trim</button>
        </div>;
      })}
    </div>
  </details>;
}
