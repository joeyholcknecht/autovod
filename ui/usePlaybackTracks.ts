import {useState,useEffect,useMemo} from "react";
import {invoke} from "@tauri-apps/api/core";
import type {Track,Hit} from "./players.mts";

// Decode only the current window and one ahead while playing. Serialize seeks.
export function usePlaybackTracks(path:string|undefined,saved:Track|undefined,pos:number,playing:boolean,enabled:boolean,mode?:string){
  const tactical=mode==="Search & Destroy"?"snd":mode==="Hijack"?"hijack":undefined;
  const scope=JSON.stringify([path,tactical]);
  const [cache,setCache]=useState<{scope:string;chunks:Track[]}>({scope:"",chunks:[]});
  const [pending,setPending]=useState(false);
  const retry=()=>setCache(prev=>({...prev,chunks:prev.chunks.filter(c=>c.frames.length>0)}));
  const size=tactical?6:12;
  const start=Math.floor(pos/size)*size;
  const windows=useMemo(()=>cache.scope===scope?cache.chunks:[],[cache,scope]);
  // Saved positions are available immediately, including while the local
  // badge/occlusion pass runs. Never replace saved tracks on disk.
  const chunks=useMemo(()=>saved?[saved,...windows]:windows,[saved,windows]);
  const current=windows.find(c=>c.start<=start && c.end>=start+size);
  const request=!current?start:playing&&!windows.some(c=>c.start<=start+size&&c.end>=start+size*2)?start+size:undefined;
  // Promote a revisited window before prefetch so it cannot be evicted
  // underneath the playhead after repeated jumps around a long recording.
  useEffect(()=>{
    if(!current||current===windows.at(-1))return;
    setCache(prev=>prev.scope===scope && prev.chunks.includes(current)?
      {...prev,chunks:[...prev.chunks.filter(c=>c!==current),current]}:prev);
  },[current,scope]);
  useEffect(()=>{
    if(!enabled||!path||(saved&&!tactical)||pending||request===undefined)return;
    const timer=setTimeout(()=>{
      setPending(true);
      // Read a guard second on each side of an objective window so the
      // first and last digits have temporal evidence, even on direct seeks.
      const from=tactical?Math.max(0,request-1):request;
      const until=request+size+(tactical?1:0);
      invoke<Hit[][]>("track_players",{path,start:from,seconds:until-from,tactical})
        .then(frames=>({frames,start:from,end:until}))
        .catch(()=>({frames:[],start:request,end:request+size}))
        .then(chunk=>{
          setCache(prev=>({scope,chunks:[...(prev.scope===scope?prev.chunks:[]).slice(-7),chunk]}));
          setPending(false);
        });
    },120);
    return ()=>clearTimeout(timer);
  },[enabled,path,saved,pending,request,size,scope,tactical]);
  return {chunks,retry,loading:enabled&&!current&&!saved,failed:current?.frames.length===0};
}
