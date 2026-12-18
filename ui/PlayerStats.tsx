import { useMemo, useState } from "react";
import { useMapBackground } from "./MapBackground";
import { connected, playerPath, playerGrid, type Track } from "./players.mts";
import type { Chapter } from "./series.mts";
import type { Cut } from "./reel.mts";

export function PlayerStats({chapter:ch,ranges,replays,position,path,jump,track,scan,busy,cancel}: {
  chapter:Chapter; ranges:Cut[]; replays:Set<Cut>; position:number; path:string;
  jump:(t:number)=>void; track?:Track; scan:()=>void; busy:string; cancel:()=>void;
}) {
  const [slot,choose] = useState(1);
  const [seconds,setSeconds] = useState(10);
  const [heat,setHeat] = useState(true);
  const [expanded,setExpanded]=useState(false);
  const ready = track?.start === Math.floor(ch.start) && track.end === Math.ceil(ch.end);
  const points = useMemo(() => playerPath(track,slot,ch,ranges,replays),
    [track,slot,ch,ranges,replays]);
  const cells = useMemo(() => playerGrid(points), [points]);
  const max = Math.max(1,...cells.map(c=>c.count));
  const trail = points.filter(p=>p.t<=position && position-p.t<=seconds);
  const current = trail.at(-1);
  const color = slot <= 4 ? "#bcfa57" : "#69c7ff";
  const tracking = busy.startsWith("Tracking M"+ch.map+" ·");
  const bg=useMapBackground(path,ch,ready&&expanded);
  return <details className="hp-details" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>Player tracking · {ready ? "Trails & heatmaps" : "Scan this map"}</summary>
    <div className="mm-controls">
      {tracking ? <button onClick={cancel}>{busy} · Cancel</button> :
        <button disabled={!!busy} onClick={scan}>{ready ? "Track again" : "Track all 8 slots"}</button>}
      {ready && <>
        <select aria-label="Tracked player" className="mm-phase" value={slot}
          onChange={e=>choose(Number(e.target.value))}>
          {[0,1].map(s=><optgroup key={s} label={ch.teams?.[s] || (s ? "Right":"Left")}>
            {[1,2,3,4].map(i=><option key={i} value={s*4+i}>
              #{s*4+i} {ch.players?.[s]?.[i-1] || "Player"}
            </option>)}
          </optgroup>)}
        </select>
        <button className={heat?"mm-active":""} onClick={()=>setHeat(!heat)}>Heat</button>
        <select aria-label="Trail duration" className="mm-phase" value={seconds}
          onChange={e=>setSeconds(Number(e.target.value))}>
          {[5,10,20,30].map(n=><option key={n} value={n}>{n}s trail</option>)}
        </select>
        {bg.toggle}
        <button onClick={()=>bg.refresh(position>=ch.start && position<ch.end ? position:ch.start)}>Map bg</button>
      </>}
    </div>
    {ready && <>
      <div className="mm-canvas" style={bg.style}>
        {cells.map((c,i)=><button key={i} disabled={c.t===undefined}
          title={c.count+" sightings · Jump to first"}
          onClick={()=>c.t!==undefined && jump(c.t)}
          style={{background:c.count && heat ? color:"transparent",opacity:.15+.55*c.count/max}}/>)}
        <svg viewBox="0 0 576 360" style={{position:"absolute",inset:0,width:"100%",height:"100%",pointerEvents:"none"}}>
          {trail.map((p,i)=>i>0 && connected(trail[i-1],p) &&
            <line key={p.t} x1={trail[i-1].x} y1={trail[i-1].y} x2={p.x} y2={p.y}
              stroke={color} strokeWidth={5} strokeLinecap="round" opacity={1-.85*(position-p.t)/seconds}/>)}
          {current && position-current.t<.5 && <circle cx={current.x} cy={current.y} r={8} fill={color} stroke="white" strokeWidth={3}/>}
        </svg>
      </div>
      <div className="mm-controls">
        <b style={{color}}>#{slot} · {points.length} sightings</b>
        <button disabled={!points.length} onClick={()=>jump(points.find(p=>p.t>position+.5)?.t ?? points[0].t)}>Next sighting</button>
      </div>
    </>}
    <p className="hp-note">{ready ? "Select a heat cell to seek. Trails break at missing labels or sudden jumps." :
      "Reads numbered minimap labels twice per second and saves results locally."}
      {" "}Estimated positions only. Overlaps, death icons and HUD changes can cause gaps or misreads.</p>
  </details>;
}
