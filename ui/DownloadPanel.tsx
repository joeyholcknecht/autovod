import { useRef,useState } from "react";
import {Channel,invoke} from "@tauri-apps/api/core";
import {parseQueue} from "./downloads.mts";
import {series} from "./series.mts";
import {scanPlayerMaps,type Track,type Hit} from "./players.mts";
import type {Cut} from "./reel.mts";

type Item={id:string;label:string;status:string;detail:string;path?:string;reviewId?:string};
type Result={path:string;reviewId:string;blank:boolean;skipped:boolean};
type Props={visible:boolean;close:()=>void;busy:string;pct:number;
  task:(name:string,fn:()=>Promise<void>)=>Promise<void>;
  open:(path:string,id:string)=>void;status:(msg:string)=>void};

export function Downloads({visible,close,busy,pct,task,open,status}:Props){
  const [input,setInput]=useState(""),[rows,setRows]=useState<Item[]>([]);
  const [quality,setQuality]=useState("1080p60"),[hud,setHud]=useState(false),[track,setTrack]=useState(false);
  const [paused,setPaused]=useState(false),[stop,setStop]=useState(false);
  const hold=useRef(false),ending=useRef(false);
  const {jobs,rejected,duplicates}=parseQueue(input);
  const running=busy==="Download queue";
  function update(i:number,change:Partial<Item>){
    setRows(prev=>prev.map((r,j)=>i===j?{...r,...change}:r));
  }
  function start(){
    if(!jobs.length||busy)return;
    void task("Download queue",async()=>{
      setInput("");ending.current=hold.current=false;setPaused(false);setStop(false);
      setRows(jobs.map(j=>({...j,status:"Queued",detail:""})));
      let completed=0;
      for(const [i,job] of jobs.entries()){
        while(hold.current&&!ending.current) await new Promise(r=>setTimeout(r,200));
        if(ending.current){update(i,{status:"Stopped"});continue;}
        update(i,{status:"Checking",detail:"Preparing guest download"});
        const updates=new Channel<{status:string;detail:string}>();
        let accepting=true,file:Result|undefined;
        updates.onmessage=event=>{if(accepting)update(i,event);};
        try{
          file=await invoke<Result>("download_vod",{id:job.id,profile:quality,updates});
          accepting=false;
          const {path,reviewId,blank,skipped}=file;
          const filename=path.split(/[\\/]/).pop()!;
          update(i,{path,reviewId,label:filename,detail:"Verified MP4"});
          completed++;
          if(hud && blank){
            update(i,{status:"Analyzing",detail:"Standard HUD scan"});
            const ranges=await invoke<Cut[]>("analyze",{path,threads:4,fast:false});
            const maps=series(ranges).chapters;
            const tracks:Record<number,Track>={};
            let issue="";
            if(track && maps.length) {
              try{
                await scanPlayerMaps(maps,
                  (start,seconds)=>invoke<Hit[][]>("track_players",{path,start,seconds}),
                  ()=>false,(map,p)=>update(i,{status:"Tracking",detail:"M"+map+" · "+p+"%"}),
                  async(map,data)=>{tracks[map]=data;});
              }catch(e){issue=" · Player tracking incomplete · "+String(e);}
            }
            await invoke("save_download_scan",{path,id:reviewId,data:{ranges,clips:[],objectiveVersion:2,fast:false,tracks}});
            update(i,{status:"Analyzed",detail:maps.length+" detected maps"+issue});
          }else update(i,{status:skipped?"Already saved":"Saved",detail:blank?"Ready in Library":"Existing review preserved"});
        }catch(e){
          update(i,{status:file?"Saved · scan failed":"Failed",detail:String(e)});
        }finally{accepting=false;}
      }
      status("Queue finished · "+completed+" of "+jobs.length+" available in Library");
    });
  }
  if(!visible)return null;
  return <div className="shade">
    <section className="download-panel" role="dialog" aria-label="Download VODs">
      <div className="bar"><h2 className="grow">Download VODs</h2><small>GUEST ONLY</small>
        <button onClick={close}>{running?"Minimize":"Close"}</button></div>
      <p>Use public YouTube and Twitch recordings you have permission to download. No sign-in or browser cookies. Verified MP4s go to footage and your Library.</p>
      {!running && <>
        <textarea value={input} onChange={e=>setInput(e.target.value)} aria-label="Video links" rows={4}
          autoComplete="off" spellCheck={false} placeholder={"One link per line\nhttps://www.youtube.com/watch?v=…\nhttps://www.twitch.tv/videos/…"}/>
        <div className="bar">
          <select aria-label="Download quality" value={quality} onChange={e=>setQuality(e.target.value)}>
            <option value="1080p60">Native 1080p60</option>
            <option value="best">Best available</option>
            <option value="720p">Up to 720p</option>
          </select>
          <label className="sampling"><input type="checkbox" checked={hud} onChange={e=>setHud(e.target.checked)}/>Analyze HUD</label>
          <label className="sampling"><input type="checkbox" checked={hud&&track} disabled={!hud} onChange={e=>setTrack(e.target.checked)}/>Player tracking</label>
        </div>
        <div className="bar">
          <span className="grow">{jobs.length} ready · {duplicates} duplicate · {rejected} invalid</span>
          <button disabled={!jobs.length||!!busy} onClick={start} className="primary">Start queue</button>
        </div>
      </>}
      {!!rows.length && <div className="download-rows">
        {rows.map(r=>{
          const percent=r.status==="Analyzing"?pct:r.detail.match(/([\d.]+)%/)?.[1];
          return <div className="row" key={r.id}>
            <div className="grow"><b title={r.label}>{r.label}</b><span>{r.status} · {r.detail}</span>
              {percent!=null && <progress max="100" value={Number(percent)} aria-label="Download progress"/>}</div>
            {r.path&&<button disabled={!!busy} onClick={()=>open(r.path!,r.reviewId!)}>Open</button>}
          </div>;
        })}
      </div>}
      {running?<div className="bar">
        <button disabled={stop} onClick={()=>{hold.current=!paused;setPaused(!paused);}}>{paused?"Resume queue":"Pause after current"}</button>
        <button disabled={stop} onClick={()=>{ending.current=true;setStop(true);}}>{stop?"Finishing current…":"Stop after current"}</button>
      </div>:rows.length>0&&<button onClick={()=>setRows([])}>Clear finished queue</button>}
      <p>Keep autovod open. Progress is per stream. Restricted videos and live broadcasts are unsupported. Requeue a link to retry.</p>
    </section>
  </div>;
}
