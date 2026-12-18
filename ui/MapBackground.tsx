import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { alignMap, arenaName, arenas, layers } from "./maps.mts";
import type { Chapter } from "./series.mts";
import { cleanMinimapImage } from "./cleanMap.mts";

const cache=new Map<string,Promise<HTMLImageElement>>();
export function mapImage(arena:string,layer:string) {
  if(!layers(arena).includes(layer)) throw Error("Unknown layer");
  const id=arena+":"+layer;
  let image=cache.get(id);
  if(!image) {
    image=invoke<string>("map_layer",{arena,layer}).then(decode);
    if(cache.size>=14) cache.delete(cache.keys().next().value!);
    cache.set(id,image);
    image.catch(()=>cache.delete(id));
  }
  return image;
}
async function decode(src:string) {
  const img=new Image();
  img.src=src;
  await img.decode();
  return img;
}
type Registration={detected?:string;base?:string; fit?:ReturnType<typeof alignMap>; hud?:string};
const matches=new Map<string,Promise<Registration>>();
export function resetMaps(){cache.clear();matches.clear();}
async function match(path:string,ch:Chapter,manual?:number):Promise<Registration> {
  const arena=arenaName(ch.name);
  const base=arena?await mapImage(arena,"Base").catch(()=>undefined):undefined;
  const times=manual!=null?[manual]:[ch.events[0]?.t??ch.start,ch.events[5]?.t,ch.events[Math.floor(ch.events.length/2)]?.t];
  let hud:string|undefined;
  for(const t of new Set(times)){
    if(t==null)continue;
    const url=await invoke<string>("read_minimap",{path,t}).catch(()=>undefined);
    if(!url) continue;
    hud??=url;
    const frame=await decode(url);
    if(!arena){
      // Older reviews may lack landmark OCR. Require a strong unique outline.
      const candidates=[];
      for(const name of arenas){
        const image=await mapImage(name,"Base").catch(()=>undefined);
        if(!image)continue;
        const fit=alignMap(image,frame);
        if(fit)candidates.push({detected:name,fit,base:image.src});
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      candidates.sort((a,b)=>b.fit.score-a.fit.score);
      const best=candidates[0];
      if(best && best.fit.score>=36 && (!candidates[1]||candidates[1].fit.score<best.fit.score*.8))
        return {...best,hud:await cleanMinimapImage(url)};
      continue;
    }
    if(!base)break;
    const fit=alignMap(base,frame);
    if(fit) return {base:base.src,fit,hud:await cleanMinimapImage(url)};
  }
  return {hud:hud?await cleanMinimapImage(hud):undefined};
}
export function useMapBackground(path:string|undefined,ch:Chapter|undefined,enabled:boolean,sourceId?:string,generation=0) {
  const scope=JSON.stringify([sourceId??path,ch?.map,ch?.start,ch?.name]);
  const [sample,setManual]=useState<{scope:string;t:number}>();
  const manual=sample?.scope===scope?sample.t:undefined;
  const [original,setOriginal]=useState(false);
  const [result,setResult]=useState<{key:string;data:Registration}>();
  const key=JSON.stringify([sourceId??path,ch?.map,ch?.start,ch?.name,manual,generation]);
  useEffect(()=>{
    if(!enabled||!path||!ch)return;
    let active=true;
    let job=matches.get(key);
    if(!job){
      job=match(path,ch,manual).catch(()=>({}));
      job.then(data=>{
        if(!data.fit && matches.get(key)===job)matches.delete(key);
      });
      if(matches.size>=12 && !matches.has(key))matches.delete(matches.keys().next().value!);
      matches.set(key,job);
    }
    job.then(data=>{if(active)setResult({key,data});});
    return ()=>{active=false;};
  },[enabled,key,path,ch,manual]);
  const data=result?.key===key?result.data:undefined;
  const fit=data?.fit;
  const w=fit?.w===192?192.001:fit?.w??0;
  const h=fit?.h===120?120.001:fit?.h??0;
  const style=fit && !original ? {
    backgroundImage:"url("+data.base+")",
    backgroundSize:w/192*100+"% "+h/120*100+"%",
    backgroundPosition:fit.x/(192-w)*100+"% "+fit.y/(120-h)*100+"%",
    backgroundRepeat:"no-repeat"
  } : data?.hud?{backgroundImage:"url("+data.hud+")",backgroundSize:"100% 100%"}:{};
  return {style,fit,detected:data?.detected,hud:data?.hud,loaded:!!data,refresh:(t:number)=>{setOriginal(false);setManual({scope,t});},
    toggle:fit?<button type="button" className={original?"":"mm-active"} title="Switch between matched local map and broadcast"
      onClick={()=>setOriginal(!original)}>{original?"VOD map":"TacMaps"}</button>:null};
}
