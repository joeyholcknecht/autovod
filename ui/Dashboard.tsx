import { useMemo, useState } from "react";
import { confidence, checkKey, agreement, coachingMaps, drill, indexReviews, named, norm, scoreText, summarizeCoaching, type Assignment } from "./coaching.mts";
import type { SavedReviewEntry } from "./library.mts";

const stamp=(t:number)=>Math.floor(t/60)+":"+String(Math.floor(t%60)).padStart(2,"0");
const unique=(names:string[])=>[...new Set(names)].sort();
export function Dashboard({entries,current,myTeam,close,open}:{
  entries:SavedReviewEntry[];current?:string;myTeam:string;close:()=>void;
  open:(entry:SavedReviewEntry,t:number)=>void;
}) {
  const sessions=useMemo(()=>indexReviews(entries),[entries]);
  const active=sessions.find(s=>s.entry.id===current);
  const names=unique(sessions.flatMap(s=>[s.a,s.b,...s.chapters.flatMap(c=>c.teams??[])]).filter(named));
  const preferred=active?.entry.data.seriesTeams?.focus==="b"?active?.b:active?.a;
  const [team,setTeam]=useState(names.find(n=>norm(n)===norm(myTeam)) || (named(preferred)?preferred!:names[0]??""));
  const [type,setType]=useState(active?.type??"match");
  const [manual,setManual]=useState<Record<string,Assignment>>({});
  const [arena,setArena]=useState(""),[mode,setMode]=useState(""),[opponent,setOpponent]=useState("");
  const [metric,setMetric]=useState(""),[compare,setCompare]=useState("");
  const [copied,setCopied]=useState("");
  const [checks,setChecks]=useState<Record<string,boolean>>(()=>{
    try {return JSON.parse(localStorage.getItem("autovod.checks")??"{}")??{};}
    catch {return {};}
  });
  const [warning,setWarning]=useState("");
  function rate(id:string,correct:boolean) {
    const next={...checks};
    if(next[id]===correct) delete next[id];
    else next[id]=correct;
    setChecks(next);
    setCopied("");
    try {localStorage.setItem("autovod.checks",JSON.stringify(next));setWarning("");}
    catch {setWarning("Checks are only available until you close this window.");}
  }
  const pool=useMemo(()=>sessions.filter(s=>s.type===type),[sessions,type]);
  const all=useMemo(()=>coachingMaps(pool,team,manual),[pool,team,manual]);
  const maps=all.filter(m=>(!arena||m.arena===arena)&&(!mode||mode===m.mode)&&(!opponent||opponent===m.opponent));
  const included=pool.filter(s=>maps.some(m=>m.session===s));
  const ref=included.length>1 && included.some(s=>s.entry.id===compare)?compare:"";
  const metrics=summarizeCoaching(ref?maps.filter(m=>m.session.entry.id===ref):maps);
  const baseline=ref?summarizeCoaching(maps.filter(m=>m.session.entry.id!==ref)):[];
  const selected=metrics.find(m=>m.label===metric)??metrics[0];
  const repeat=metrics.filter(m=>m.weak>=2 && m.rate<.5);
  const label=team||"Manual selection";
  const reset=()=>{setArena("");setMode("");setOpponent("");setCompare("");setMetric("");setCopied("");};
  const filter=(name:string,value:string,options:string[],set:(v:string)=>void)=>
    <select aria-label={name} value={value} onChange={e=>{set(e.target.value);setCopied("");}}>
      <option value="">All {name.toLowerCase()}s</option>
      {options.map(v=><option key={v}>{v}</option>)}
    </select>;
  async function copy() {
    const lines=[label+" · "+(type==="match"?"Matches":"Scrims")+" · "+[arena,mode,opponent].filter(Boolean).join(" / "),
      ...included.map(s=>(ref&&s.entry.id!==ref?"Comparison · ":"")+s.filename),
      ...metrics.map(m=>{
        const b=baseline.find(x=>x.label===m.label);
        return m.label+" · "+scoreText(m)+(b?" vs "+scoreText(b):"")+
          " · Detection confidence (sample coverage) "+confidence(m)+" · Manual agreement "+agreement(m,checks);
      }),
      ...repeat.map(m=>m.label+" below half in "+m.weak+"/"+m.sessions+" VODs. "+drill(m.label))];
    if(selected) lines.push("Review · "+selected.label,drill(selected.label),...selected.events.slice(0,10).map(e=>
      e.source.session.filename+" · M"+e.source.map+" "+stamp(e.t)+" · "+e.detail));
    try {await navigator.clipboard.writeText(lines.join("\n"));setCopied("Copied");}
    catch {setCopied("Clipboard unavailable");}
  }
  return <div className="shade">
    <div className="dashboard" role="dialog" aria-label="Coaching dashboard">
      <div className="bar">
        <h2 className="grow">Coaching dashboard</h2>
        <button disabled={!selected} onClick={copy}>{copied||"Copy practice plan"}</button>
        <button onClick={close}>Close</button>
      </div>
      <div className="dash-filters">
        <select value={team} aria-label="Coaching team" onChange={e=>{setTeam(e.target.value);setManual({});reset();}}>
          <option value="">Manual selection</option>
          {names.map(n=><option key={n}>{n}</option>)}
        </select>
        <select value={type} aria-label="Session type" onChange={e=>{setType(e.target.value as typeof type);reset();}}>
          <option value="match">Matches</option><option value="scrim">Scrims</option>
        </select>
        {filter("Mode",mode,unique(all.map(m=>m.mode)),setMode)}
        {filter("Map",arena,unique(all.map(m=>m.arena)),setArena)}
        {filter("Opponent",opponent,unique(all.map(m=>m.opponent)),setOpponent)}
      </div>
      <details className="dash-source">
        <summary>Review team assignments · {included.length} of {pool.length} VODs in view</summary>
        <p>Auto matches saved team names. Choose a series side to correct a name or include an unnamed review. Sides follow detected map swaps. Overrides last until you change teams or close this window.</p>
        {pool.map(s=><label className="bar" key={s.entry.id}>
          <span className="grow">{s.filename}</span>
          {!s.entry.exists?"Missing or changed":s.entry.data.fast?"Needs standard scan":
            <select aria-label={"Team for "+s.filename} value={manual[s.entry.id]??""}
              onChange={e=>{const next={...manual};if(e.target.value)next[s.entry.id]=e.target.value as Assignment;
                else delete next[s.entry.id];setManual(next);reset();}}>
              <option value="">Auto · {all.some(m=>m.session===s)?"included":"unmatched"}</option>
              <option value="a">A · {s.a}</option><option value="b">B · {s.b}</option>
              <option value="skip">Exclude</option>
            </select>}
        </label>)}
      </details>
      {!selected?<p>{!pool.length?"No analyzed reviews in this category. Import and analyze a VOD or switch session type.":
        "No eligible events. Check team assignments above, clear filters or use a standard scan."}</p>:<>
        <div className="bar">
          <b className="grow">{label} · {maps.length} maps in view</b>
          {included.length>1 && <select aria-label="Compare recording" value={ref}
            onChange={e=>{setCompare(e.target.value);setCopied("");}}>
            <option value="">Combined results</option>
            {included.map(s=><option key={s.entry.id} value={s.entry.id}>{s.filename} vs others</option>)}
          </select>}
        </div>
        <div className="dash-tip">
          {ref?"Selected VOD vs the other filtered recordings. Differences are percentage points.":repeat.length?
            repeat.map(m=><button key={m.label} onClick={()=>setMetric(m.label)}>{m.label} below 50% in {m.weak}/{m.sessions} VODs</button>):
            "A review priority appears when a metric is below half overall and in at least two VODs."}
        </div>
        <div className="dash-grid">
          <div className="dash-metrics">
            {metrics.map(m=>{
              const b=baseline.find(x=>x.label===m.label);
              const diff=b?Math.round(100*(m.rate-b.rate)):0;
              return <button key={m.label} aria-pressed={selected===m} onClick={()=>{setMetric(m.label);setCopied("");}}>
                <b>{m.label}</b> {scoreText(m)}
                <div className="dash-meter"><i style={{width:(100*m.rate)+"%"}}/></div>
                <span className="confidence">Detection confidence · {confidence(m)}{b?" vs "+confidence(b):""}</span>
                <span>{ref?(b?"vs "+scoreText(b)+" · "+(diff>0?"+":"")+diff+" pp":"No comparison sample"):
                  m.sessions===1?"Single VOD":m.sessions+" VODs"}</span>
              </button>;
            })}
          </div>
          <div className="dash-evidence" key={selected.label+ref}>
            <b>{selected.label} · {selected.events.length} observations</b>
            <div className="quality">
              <b>Detection confidence · {confidence(selected)}</b>
              <span>{selected.readable}/{selected.expected} readable samples across event windows</span>
              <span>Manual agreement · {agreement(selected,checks)}</span>
              {warning && <span>{warning}</span>}
            </div>
            <p>{drill(selected.label)}</p>
            {[selected,...baseline.filter(m=>m.label===selected.label)].map((group,i)=>
              <div key={i}>
                {ref && <small>{i?"Other VODs":"Selected VOD"}</small>}
                {group.events.map((e,j)=><div className="check-row" key={j}>
                  <button title={e.source.session.filename}
                  onClick={()=>open(e.source.session.entry,e.t)}>
                  <code>{stamp(e.t)}</code> {e.detail}
                  <span>M{e.source.map} {e.source.arena} · {e.source.session.filename}</span>
                </button>
                <div className="check-actions">
                  <span>{confidence(e)} coverage</span>
                  {[true,false].map(v=><button key={String(v)} aria-pressed={checks[checkKey(e)]===v}
                    onClick={()=>rate(checkKey(e),v)}>{v?"Correct":"Incorrect"}</button>)}
                </div></div>)}
              </div>)}
          </div>
        </div>
        <p>Detection confidence measures readable score, minimap or roster samples in the event windows. Even 100% coverage can include misreads. Check events against the video and mark Correct or Incorrect for agreement on reviewed events only.</p>
      </>}
    </div>
  </div>;
}
