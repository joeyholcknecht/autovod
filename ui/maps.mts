export const arenas=["Coal","Lithium","Lotus","Mumbai","Munition","Reactor U92","Rooftops","Sentry","Silkworm"];
export function layers(arena:string) {
  const hp=["Lithium","Rooftops","Silkworm"].includes(arena)?6:5;
  const hijack=["Coal","Mumbai"].includes(arena)?[]:
    arena==="Lotus"?["Full","1"]:["Reactor U92","Lithium"].includes(arena)?["Full","1","3"]:["Full","1","2","3"];
  return ["Base","Callouts","HP_Full",...Array.from({length:hp},(_,i)=>"HP_"+(i+1)),
    "SND_Full","SND_A","SND_B",...hijack.map(n=>"Hijack_"+n)];
}

export function arenaName(name?:string){
  return arenas.find(a=>a.replaceAll(" ","").toLowerCase()===name?.replaceAll(" ","").toLowerCase());
}

// Align the white map outlines, ignoring gameplay colors and the title below the map.
// Search independent of map name. Low contrast or ambiguous matches keep the HUD.
export function alignMap(base:HTMLImageElement,hud:HTMLImageElement) {
  const canvas=document.createElement("canvas");
  canvas.width=192;canvas.height=120;
  const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
  ctx.imageSmoothingQuality="high";
  function ridges(image:HTMLImageElement,x:number,y:number,w:number,h:number) {
    ctx.fillStyle="#000";ctx.fillRect(0,0,192,120);
    ctx.drawImage(image,x,y,w,h);
    const pixels=ctx.getImageData(0,0,192,120).data;
    const light=new Float32Array(192*120), edge=new Float32Array(light.length);
    for(let i=0;i<light.length;i++)
      light[i]=Math.min(pixels[i*4],pixels[i*4+1],pixels[i*4+2]);
    for(let i=384;i<light.length-384;i++){
      const around=Math.min((light[i-2]+light[i+2])/2,(light[i-384]+light[i+384])/2);
      edge[i]=Math.min(120,Math.max(0,light[i]-around-8));
    }
    return edge;
  }
  const target=ridges(hud,0,0,192,120);
  const scores=[];
  for(let w=170;w<=264;w+=2){
    const h=w*9/16,x=(192-w)/2,y=(120-h)/2;
    const edge=ridges(base,x,y,w,h);
    const pts:number[]=[];
    for(let j=14;j<106;j++)for(let i=24;i<168;i++)
      if(edge[j*192+i]>38) pts.push(j*192+i);
    if(pts.length<110)continue;
    for(let dy=-11;dy<=11;dy++)for(let dx=-20;dx<=20;dx++){
      let sum=0;
      const offset=dy*192+dx;
      for(const p of pts) sum+=target[p+offset];
      scores.push({x:x+dx,y:y+dy,w,h,score:sum/pts.length});
    }
  }
  scores.sort((a,b)=>b.score-a.score);
  const best=scores[0];
  if(!best || best.score<20)return;
  const rival=scores.find(s=>Math.abs(s.w-best.w)>8 ||
    Math.abs(s.x+s.w/2-best.x-best.w/2)>4 || Math.abs(s.y+s.h/2-best.y-best.h/2)>4);
  if(rival && rival.score>best.score*.85)return;
  return best;
}
