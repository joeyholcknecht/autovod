import {useState,useEffect,useMemo} from "react";
import {Telestrator,type DrawingStroke} from "./Telestrator";
import {hillCenters} from "./rotations.mts";
import {hillLabel} from "./hills.mts";
import {arenas,arenaName,layers} from "./maps.mts";
import {invoke} from "@tauri-apps/api/core";
import {mapImage,useMapBackground,resetMaps} from "./MapBackground";
import {playbackPaths,teamDots,markerAt,boardChapters} from "./playback.mts";
import {usePlaybackTracks} from "./usePlaybackTracks";
import {connected,type Track} from "./players.mts";
import type {Chapter} from "./series.mts";
import type {Cut} from "./reel.mts";

function Layer({arena,layer}:{arena:string;layer:string}){
  const [url,setUrl]=useState("");
  useEffect(()=>{
    let active=true;
    mapImage(arena,layer).then(img=>{if(active)setUrl(img.src);})
      .catch(()=>{if(active)setUrl("missing");});
    return ()=>{active=false;};
  },[arena,layer]);
  if(url==="missing")return <span className="atlas-error">Missing {layer} · Check your local MW4 map folder</span>;
  return url?<img alt={arena+" "+layer} src={url}/>:null;
}
export function MapBoard({ink,saveInk,chapters:original,edits,player,initial,fast,busy,tracks,ranges:raw,replays:flags,path,pos:time,playing,seek,toggle,close}:{
  ink?:Record<string,DrawingStroke[]>; saveInk?:(key:string,strokes:DrawingStroke[])=>Promise<void>;
  player:React.RefObject<HTMLVideoElement|null>;edits?:Record<number,{name?:string}>;
  chapters:Chapter[];initial?:Chapter;fast?:boolean;busy:boolean;tracks?:Record<number,Track>;ranges:Cut[];replays:Set<Cut>;
  path?:string;pos:number;playing:boolean;seek:(t:number)=>void;toggle:()=>void;close:()=>void;
}) {
  const {views:chapters,blocked:replays,cuts:ranges}=useMemo(()=>boardChapters(original,raw,flags,edits),[original,raw,flags,edits]);
  const [clock,setClock]=useState(time);
  useEffect(()=>{
    if(!playing)return;
    const tick=()=>{if(player.current)setClock(player.current.currentTime);};
    tick();
    const timer=window.setInterval(tick,40);
    return ()=>window.clearInterval(timer);
  },[playing,player]);
  const pos=playing&&Math.abs(clock-time)<1?clock:time;
  const active=chapters.find(c=>c.start<=pos && pos<c.end);
  const [follow,setFollow]=useState(!!initial && (!active || active.map===initial.map));
  const [map,setMap]=useState(initial?.start);
  const [selected,setArena]=useState(initial?arenaName(initial.name)??"":arenas[0]);
  const [manual,setLayer]=useState("Base");
  const [names,setNames]=useState(false);
  const [trail,setTrail]=useState(5);
  const [slot,setSlot]=useState(0);
  const ch=chapters.find(c=>c.start===map&&(arenaName(c.name)??"")===selected);
  const [generation,setGeneration]=useState(0);
  const [installing,setInstalling]=useState(false);
  const [notice,setNotice]=useState("");
  async function importMaps(){
    player.current?.pause();setInstalling(true);setNotice("");
    try{
      const result=await invoke<[number,number,number]|null>("import_maps");
      if(!result)return;
      const [added,kept,invalid]=result;
      setNotice(added+kept+invalid?`${added} added · ${kept} already installed · ${invalid} invalid`:"No recognized layers. Select the extracted MW4 folder.");
      resetMaps();setGeneration(n=>n+1);
    }catch(e){setNotice(String(e));}
    finally{setInstalling(false);}
  }
  const {fit:aligned,hud,loaded,refresh,detected}=useMapBackground(path,ch,!!ch,undefined,generation);
  const arena=selected||detected||"";
  const native=!!hud&&!aligned&&(!arena||follow||manual==="Base");
  const fit=native?{x:0,y:0,w:192,h:120}:aligned;
  const inkKey=JSON.stringify([ch?.start,arena,native?"hud":"map"]);
  const [local,setLocal]=useState<Record<string,DrawingStroke[]>>({});
  const [draft,setDraft]=useState<{key:string;strokes:DrawingStroke[]}>();
  const [hidden,setHidden]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const strokes=(ink??local)[inkKey]??[];
  async function finish(){
    if(!draft||saving)return;
    setSaving(true);
    try{
      if(saveInk)await saveInk(draft.key,draft.strokes);
      else setLocal({...local,[draft.key]:draft.strokes});
      setDraft(undefined);setHidden(false);
    }catch(e){setError(String(e));}finally{setSaving(false);}
  }
  const track=ch?tracks?.[ch.map]:undefined;
  const inMap=!!ch&&pos>=ch.start&&pos<ch.end;
  const cut=ranges.find(c=>c.a<=pos&&pos<c.b);
  const replay=!!cut&&replays.has(cut);
  const uncertain=!cut || ["Broadcast","Uncertain"].includes(cut.label);
  const saved=useMemo(()=>ch&&track&&track.start===Math.floor(ch.start)&&track.end===Math.ceil(ch.end)&&track.frames.some(f=>f.length)?track:undefined,[ch,track]);
  const {chunks,loading,failed,retry}=usePlaybackTracks(path,saved,pos,playing,inMap&&!busy&&!replay,ch?.mode);
  const paths=useMemo(()=>ch?playbackPaths(ch,chunks,ranges,replays):[],[ch,chunks,ranges,replays]);
  const current=paths.map(points=>markerAt(points,pos));
  // Static broadcast graphics frequently resemble the digit 1.
  const loneDigit=uncertain && current.filter(Boolean).length===1 && !!current[0];
  const markers=current.map((p,i)=>!loneDigit&&(!slot||slot===i+1)?p:undefined);
  const visible=inMap&&!replay&&markers.some(Boolean);
  const dots=ch&&inMap&&!visible&&!slot&&!replay&&!uncertain?teamDots(ch,cut,pos):[];
  const ready=paths.some(p=>p.length);
  const options=arena?layers(arena):["Base"];
  const centers=useMemo(()=>ch?hillCenters(ch,ranges,replays,fast):[],[ch,ranges,replays,fast]);
  const index=ch?.hills.findIndex((h,i)=>pos>=h.t && pos<Math.min(h.t+65,ch.hills[i+1]?.t??ch.end))??-1;
  const center=follow && fit && inMap && !ranges.some(c=>c.a<=pos&&pos<c.b&&(replays.has(c)||["Broadcast","Uncertain"].includes(c.label)))?centers[index]:undefined;
  const auto=ch?.mode==="Search & Destroy"?"SND_Full":ch?.mode==="Hijack"?"Hijack_Full":
    ch?.mode==="Hardpoint"&&!center?"HP_Full":"Base";
  const layer=follow?(options.includes(auto)?auto:"Base"):manual;
  useEffect(()=>{
    const match=arenaName(active?.name);
    if(follow && active && !draft){
      setArena(match??"");setMap(active.start);
    }
  },[follow,active,!!draft]);
  useEffect(()=>{
    function key(e:KeyboardEvent){if(e.key==="Escape"&&!saving){if(draft)setDraft(undefined);else close();}}
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  },[close,draft,saving]);
  return <div className="shade atlas"><div role="dialog" aria-label="Tactical maps" className="atlas-box">
    <div className="bar">
      <b>MW4 / MAPS</b>
      {draft?<><span className="grow">{error||(saveInk?"Draw on this map · Esc to cancel":"Temporary drawing · closes with the board")}</span>
        <button disabled={saving} onClick={()=>setDraft(undefined)}>Cancel</button>
        <button className="primary" disabled={saving||busy} onClick={()=>void finish()}>{saveInk?"Save map drawing":"Done"}</button>
      </>:<>
      <select aria-label="Arena" value={arena} onChange={e=>{
        setFollow(false);setArena(e.target.value);setLayer("Base");
        setMap((arenaName(active?.name)===e.target.value?active:chapters.find(c=>arenaName(c.name)===e.target.value))?.start);
      }}>{!arena&&<option value="">VOD minimap</option>}{arenas.map(a=><option key={a}>{a}</option>)}</select>
      <select disabled={!arena} aria-label="Objective overlay" value={layer} onChange={e=>{setFollow(false);setLayer(e.target.value);}}>
        {options.filter(l=>l!=="Callouts").map(l=><option key={l} value={l}>
          {l.replace("HP_","Hardpoint · ").replace("SND_","S&D · ").replace("Hijack_","Hijack · ")}
        </option>)}
      </select>
      {initial && <label className="sampling"><input type="checkbox" checked={follow}
        onChange={e=>{setLayer(layer);setFollow(e.target.checked);}}/>Follow VOD</label>}
      <label className="sampling"><input type="checkbox" checked={names} onChange={e=>setNames(e.target.checked)}/>Callouts</label>
      {inMap&&!aligned&&loaded&&<button onClick={()=>refresh(pos)}>Retry alignment</button>}
      {inMap&&failed&&<button onClick={retry}>Retry tracking</button>}
      <div className="grow"/>
      {!!strokes.length&&<button onClick={()=>setHidden(!hidden)}>{hidden?"Show ink":"Hide ink"}</button>}
      <button disabled={installing} title="Select a folder of authorized WebP map layers" onClick={()=>void importMaps()}>{installing?"Installing…":"Import maps"}</button>
      <button disabled={installing||busy||!!ch&&!loaded||!arena&&!native} onClick={()=>{
        player.current?.pause();setError("");setDraft({key:inkKey,strokes});
      }}>Draw</button>
      <button onClick={close}>Close</button></>}
    </div>
    {notice&&<div role="status" className="bar"><span className="grow">{notice}</span><button onClick={()=>setNotice("")}>Dismiss</button></div>}
    <div className="atlas-field">
      {native?<img alt="VOD minimap" style={{objectFit:"contain"}} src={hud}/>:!arena?<span className="atlas-error">{loaded?"Minimap unavailable · retry on a gameplay frame":"Matching VOD minimap…"}</span>:["Base",...(layer==="Base"?[]:[layer]),...(names?["Callouts"]:[])].map(l=>
        <Layer key={generation+arena+l} arena={arena} layer={l}/>)}
      {fit && center && ch && <svg aria-label="Estimated current hill" viewBox={[fit.x,fit.y,fit.w,fit.h].join(" ")}>
        <g transform={"translate("+center[0]*1.92+" "+center[1]*1.2+")"}>
          <circle r="7" stroke="#ffca65" fill="#ffca6540" strokeWidth=".9" strokeDasharray="2 1"/>
          <text y="-9" fill="#ffca65" stroke="#161c24" strokeWidth="1" paintOrder="stroke" textAnchor="middle" fontWeight="bold" fontSize="4.5">{hillLabel(ch.hills[index],index)}</text>
        </g>
      </svg>}
      {fit && dots.length>0 && <svg aria-label="Team minimap positions" viewBox={[fit.x,fit.y,fit.w,fit.h].join(" ")}>
        {dots.map((d,i)=><circle key={i} cx={d.x} cy={d.y} r="2" stroke="#101318" strokeWidth=".7" fill={d.side?"#68caff":"#bcfa57"}/>)}
      </svg>}
      {fit && ready && inMap && !replay && !loneDigit && <svg viewBox={[fit.x,fit.y,fit.w,fit.h].join(" ")} aria-label="Tracked player positions">
        {paths.map((points,i)=>{
          if(slot&&slot!==i+1)return null;
          const now=markers[i];
          if(!now)return null;
          const recent=trail?points.filter(p=>p.t<=pos && pos-p.t<=trail):[];
          for(let k=recent.length-1;k>0;k--){
            if(!connected(recent[k-1],recent[k])){recent.splice(0,k);break;}
          }
          const color=i<4?"#bcfa57":"#68caff";
          return <g key={i}>
            {!!trail && recent.map((p,j)=>j>0 && connected(recent[j-1],p) &&
              <line key={p.t} x1={recent[j-1].x/3} y1={recent[j-1].y/3} x2={p.x/3} y2={p.y/3}
                stroke={color} strokeWidth={1.1} strokeLinecap="round" opacity={1-.85*(pos-p.t)/trail}/>)}
            {now && !!trail && recent.length>0 && recent.at(-1)!.t<now.t &&
              <line x1={recent.at(-1)!.x/3} y1={recent.at(-1)!.y/3} x2={now.x/3} y2={now.y/3} stroke={color} strokeWidth="1.1"/>}
            {now && <g transform={"translate("+now.x/3+" "+now.y/3+")"}>
              {now.carrier&&<circle aria-label={"Bomb carrier "+(i+1)} r="4.1" fill="none" stroke="#ffbe47" strokeWidth=".85"/>}
              <circle r="3" stroke={now.estimated?"#fff":"#101318"} strokeDasharray={now.estimated?"1 1":undefined} strokeWidth=".55" fill={color}/>
              <text textAnchor="middle" y="1.2" fontSize="3.5" fontWeight="800">{i+1}</text>
            </g>}
          </g>;
        })}
      </svg>}
      {(draft||(!hidden&&strokes.length>0))&&<Telestrator active={!!draft&&!saving} strokes={draft?.strokes??strokes}
        onChange={next=>setDraft(prev=>prev?{...prev,strokes:next}:prev)}/>}
    </div>
    {ch && !draft && <div className="bar">
      <select aria-label="Recording chapter" value={ch.start} onChange={e=>{
        const c=chapters.find(c=>c.start===+e.target.value)!;setMap(c.start);setArena(arenaName(c.name)??"");setLayer("Base");seek(c.start);
      }}>{chapters.map(c=><option key={c.start} value={c.start}>M{c.map} · {c.name||(c===ch&&detected)||"VOD minimap"} · {c.mode}</option>)}</select>
      <button onClick={()=>{if(!inMap)seek(ch.start);if(inMap||!playing)toggle();}}>{!inMap?"Play map":playing?"Pause":"Play"}</button>
      <input type="range" aria-label="Map time" min={ch.start} max={ch.end} step=".1" value={inMap?pos:ch.start} onChange={e=>seek(+e.target.value)}/>
      <code>{Math.floor(pos/60)}:{String(Math.floor(pos%60)).padStart(2,"0")}</code>
      {fit && (ready || slot>0) && <>
        <select aria-label="Show players" value={slot} onChange={e=>setSlot(+e.target.value)}>
          <option value={0}>All players</option>
          {paths.map((_,i)=><option key={i} value={i+1}>#{i+1} {ch.players?.[i<4?0:1]?.[i%4]}</option>)}
        </select>
        <select aria-label="Movement trails" value={trail} onChange={e=>setTrail(+e.target.value)}>
          {[0,5,10,20].map(t=><option key={t} value={t}>{t?t+"s trails":"No trails"}</option>)}
        </select>
      </>}
    </div>}
    <div className="bar"><span className="grow">{!ch?"Reference map":!loaded?"Checking broadcast alignment…":
      !fit?"Alignment uncertain · player positions hidden":!inMap?"Outside this map · select Play map":
      replay?"Replay · live markers hidden":dots.length?"Team positions · individual IDs unavailable":
      !visible?(loading?"Reading minimap…":failed?"Unable to read minimap":slot?"Selected player not visible":"No reliable markers in this frame"):
      (uncertain?"HUD positions · gameplay unconfirmed · ":"Estimated positions · ")+(ch.teams?.[0]||"Left")+" 1–4 / "+(ch.teams?.[1]||"Right")+" 5–8"}</span>
      <span>{visible&&markers.some(p=>p?.carrier)?"Gold ring · bomb carrier / ":""}{visible&&markers.some(p=>p?.estimated)?"Dashed ring · interpolated / ":""}{native?"VOD minimap": "TacMaps"} · {native?"Reference frame":center?"Estimated hill":follow?"Mode overview":"Manual objectives"}</span></div>
  </div></div>;
}
