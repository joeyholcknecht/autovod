export function publicVideo(raw:string) {
  try {
    const u=new URL(raw.trim());
    if(!["http:","https:"].includes(u.protocol)||u.port||u.username||u.password) return;
    if(["twitch.tv","www.twitch.tv","m.twitch.tv"].includes(u.hostname)){
      const id=u.pathname.match(/^\/videos\/([1-9]\d{0,19})\/?$/)?.[1];
      if(id)return {id:"twitch-vod-"+id,label:"Twitch · "+id};
      return;
    }
    let id;
    if(u.hostname==="youtu.be") id=u.pathname.slice(1);
    else if(["youtube.com","www.youtube.com","m.youtube.com","music.youtube.com"].includes(u.hostname))
      id=u.pathname==="/watch"?u.searchParams.get("v"):u.pathname.match(/^\/(?:live|shorts|embed)\/([\w-]{11})\/?$/)?.[1];
    if(id && /^[\w-]{11}$/.test(id))return {id,label:"YouTube · "+id};
  } catch {return;}
}
export function parseQueue(text:string) {
  const seen=new Set<string>();
  const jobs=[];
  let rejected=0,duplicates=0;
  for (const raw of text.split(/\r?\n/).filter(x=>x.trim())) {
    const video=publicVideo(raw);
    if(!video){rejected++;continue;}
    if(seen.has(video.id)){duplicates++;continue;}
    seen.add(video.id);
    jobs.push(video);
  }
  return {jobs,rejected,duplicates};
}
