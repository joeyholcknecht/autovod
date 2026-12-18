import { createRoot } from "react-dom/client";
import { useEffect, useState, useRef, useMemo } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save, confirm } from "@tauri-apps/plugin-dialog";
import "./style.css";

import { type Cut, parseClips, toReel } from "./reel.mts";
import {
  series,
  score,
  type Reading,
  type SeriesTeams,
} from "./series.mts";
import { HillButtons, MapEditor } from "./HillButtons";
import { HardpointStats } from "./HardpointStats";
import { MapBoard } from "./MapBoard";
import { PlayerStats } from "./PlayerStats";
import { scanPlayerMaps, type Hit, type Track } from "./players.mts";
import { MinimapStats } from "./MinimapStats";
import { ModeStats } from "./ModeStats";
import { CombatStats } from "./CombatStats";
import { SeriesTeamsBar } from "./SeriesTeams";
import { Dashboard } from "./Dashboard";
import { Downloads } from "./DownloadPanel";
import { LibraryModal } from "./LibraryModal";
import { buildCoachingBrief, buildHardpointCsv } from "./brief.mts";
import {
  Telestrator,
  type DrawingStroke,
  type SavedDrawing,
} from "./Telestrator";
import { PovTile, type PovSource } from "./MultiPov";
import { SyncModal } from "./SyncModal";
import { Lobby } from "./HomeLobby";
import { CoachModal } from "./CoachModal";
import { Timeline } from "./Timeline";
import { Highlights } from "./HighlightPanel";
import { ClipModal } from "./ClipModal";
import { Room } from "./room.mts";
import { nativeStore } from "./transferStore.mts";
import { TransferDock } from "./TransferPanel";
import { captureReview } from "./stream";
import { Updates } from "./Updates";
import { LiveView } from "./LiveView";
import {
  addPoint,
  clockGuess,
  driftProbes,
  legacyOffset,
  offsetAt,
  readAlign,
  searchWindow,
  type Clock,
  type PovAlign,
} from "./align.mts";
import { type SyncComment, type SyncMessage } from "./sync.mts";
import type { SavedReviewEntry } from "./library.mts";
import type { Correction } from "./hills.mts";
import type { Chapter } from "./series.mts";
type Review = {
  tracks?: Record<number, Track>;
  objectiveVersion?: number;
  edits?: Record<number, Correction>;
  seriesTeams?: SeriesTeams;
  matchType?: "match" | "scrim";
  fast?: boolean;
  ranges: Cut[];
  clips: Cut[];
  drawings?: SavedDrawing[];
  mapInk?: Record<string,DrawingStroke[]>;
  comments?: SyncComment[];
  povOffsets?: Record<string, number>;
  povAlign?: Record<string, PovAlign>;
};
type Evidence = { offset: number; at: number; score: number; ratio: number; uncertainty: number; confidence: "high" | "medium" | "low" };
type Source = { path: string; id: string; d: number };
const filters = [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv"] }];
const time = (s: number) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
const color = (l: string) =>
  ({
    Broadcast: "#384252",
    Uncertain: "#897450",
    Hardpoint: "#b5ed62",
    Hijack: "#b49df8",
    "Search & Destroy": "#69c7ff",
  })[l] ?? "#66d5bb";
function App() {
  const [src, setSrc] = useState<Source>(),
    [review, setReview] = useState<Review>({ ranges: [], clips: [] });
  const [busy, setBusy] = useState(""),
    [msg, message] = useState(""),
    [pos, setPos] = useState(0),
    [mark, setMark] = useState(0);
  const [tab, setTab] = useState<"ranges" | "clips" | "notes">("ranges"),
    [noteDraft, setNoteDraft] = useState(""),
    [noteFilter, setNoteFilter] = useState(""),
    [edit, setEdit] = useState(-1),
    [draft, setDraft] = useState<Cut>();
  const [pct, progress] = useState(0),
    [paused, pause] = useState(false),
    [threads, setThreads] = useState(4),
    [hwList, setHwList] = useState<string[]>([]),
    [hwaccel, setHwaccel] = useState("cpu");
  const [autoTrack,setAutoTrack]=useState(false);
  const [fast, setFast] = useState(false),
    [showSeries, setShowSeries] = useState(false),
    [correct, setCorrect] = useState<Reading>();
  const [mapEdit, setMapEdit] = useState<Chapter>();
  const [board,setBoard]=useState<{initial?:Chapter}>();
  const [dashboard,setDashboard]=useState<SavedReviewEntry[]>();
  const pendingSeek=useRef<number>(0);
  const [downloads,setDownloads]=useState(false);
  const [library, setLibrary] = useState<SavedReviewEntry[]>();
  const [drawMode, setDrawMode] = useState(false);
  const [strokes, setStrokes] = useState<DrawingStroke[]>([]);
  const [drawNote, setDrawNote] = useState("");
  const [povs, setPovs] = useState<PovSource[]>([]);
  const [playing, setPlaying] = useState(false);
  const [showSync, setShowSync] = useState(false);
  const [syncMode, setSyncMode] = useState<"" | "create" | "join">("");
  const [recentReviews, setRecentReviews] = useState<SavedReviewEntry[]>([]);
  useEffect(() => {
    invoke<SavedReviewEntry[]>("list_reviews")
      .then(setRecentReviews)
      .catch(() => {});
  }, [src?.id]);
  const [coachBrief, setCoachBrief] = useState<string>();
  const [layout,setLayout] = useState("original");
  const [burnCaptions, setBurnCaptions] = useState(false);
  const [room]=useState(()=>new Room(nativeStore));
  const captured=useRef<ReturnType<typeof captureReview>|undefined>(undefined);
  const [readyMain,setReadyMain]=useState<string>();
  const [,refreshRoom]=useState(0);
  const [ink,setInk]=useState<Record<string,DrawingStroke[]>>({});
  const [streamSaved,setStreamSaved]=useState<Extract<SyncMessage,{type:"draw"}>[]>([]);
  const [inbox,setInbox]=useState<SyncMessage[]>([]);
  const expected=useRef<{playing:boolean;t:number;until:number} | undefined>(undefined);
  const remoteStrokes=Object.values(ink).flat();
  const visibleInk=useMemo(()=>review.drawings?.filter(dr=>Math.abs(dr.t-pos)<=1).flatMap(dr=>dr.strokes)??[],[review.drawings,pos]);
  const [myTeam, setMyTeam] = useState(() => {
    try {
      return localStorage.getItem("autovod.myTeam") ?? "";
    } catch {
      return "";
    }
  });
  const { chapters, replays, samples } = useMemo(
    () => series(review.ranges, review.edits, review.seriesTeams),
    [review.ranges, review.edits, review.seriesTeams],
  );
  const jumps = chapters.flatMap((c) => c.hills).sort((a, b) => a.t - b.t);
  const upgrade =
    !!review.ranges.some((c) => c.readings?.length) && !review.objectiveVersion;
  const sample = samples.get(Math.floor(pos));
  const player = useRef<HTMLVideoElement>(null),
    locked = useRef(false);
  const d = src?.d ?? 1,
    rows = tab === "notes" ? [] : review[tab];
  room.changed=()=>{
    if(room.error)message(room.error);
    if(!room.peers.size||!room.shareMain){captured.current?.stop();captured.current=undefined;}
    refreshRoom(n=>n+1);
    if(!room.role){setInk({});setStreamSaved([]);expected.current=undefined;}else{
      const ids=new Set<string>(room.peerList().map(p=>p.id));
      setInk(old=>Object.fromEntries(Object.entries(old).filter(([id])=>ids.has(id))))
    }
  };
  room.duration=()=>room.fallback||src?.d||0;
  room.mainPath=()=>src?.path;
  room.capture=()=>{
    const v=player.current;
    if(!v)return;
    captured.current??=captureReview(v);
    return captured.current.stream;
  };
  useEffect(()=>{
    // Periodic organizer samples correct missed events, buffering and drift.
    const timer=setInterval(()=>{
      if(room.role==="organizer" && room.online.length>1 && player.current?.readyState && !player.current.seeking)
        room.send(room.state())
      if(captured.current && ![...room.peers.keys()].some(p=>p.streaming)){
        captured.current.stop();captured.current=undefined
      }
    },2000)
    return ()=>{clearInterval(timer);captured.current?.stop()}
  },[room])
  room.onMainReady=setReadyMain;
  useEffect(()=>{
    if(!readyMain||busy||locked.current)return;
    const l=room.last,t=l?l.t+(l.playing?(performance.now()-l.at)/1000:0):0;
    setReadyMain(undefined);
    void load(readyMain,Math.max(0,t),undefined,true);
  },[readyMain,busy]);
  room.state=()=>({type:"state",playing:!!player.current&&!player.current.paused,t:player.current?.currentTime??0});
  function broadcastPlayback(){
    if(room.need)return;
    const state=room.state(),target=expected.current;
    if(target&&performance.now()<target.until&&target.playing===state.playing&&Math.abs(state.t-target.t)<(state.playing?0.65:0.05))return;
    expected.current=undefined;
    room.send(state);
  }
  room.receive=m=>{
    if(m.type==="draw"){
      setInk(old=>({...old,[m.sender??"p0"]:m.saved?[]:m.strokes}));
      if(!m.saved)return;
      if(room.need){setStreamSaved(list=>[...list.slice(-99),m]);return}
    }
    if(room.need && room.role==="member")return;
    if(m.type==="state"){
      const v=player.current;if(!v)return;
      expected.current={...m,until:performance.now()+1500};
      if(Math.abs(v.currentTime-m.t)>(m.playing?0.35:0.02))v.currentTime=m.t;
      if(m.playing&&v.paused)void v.play().catch(()=>message("Click play to follow the room."));
      if(!m.playing&&!v.paused)v.pause();
      return;
    }

    if(m.type==="comment"||m.type==="draw")setInbox(list=>[...list,m]);
  };
  useEffect(()=>{
    if(!src||!inbox.length||busy||locked.current)return;
    const comments=[...(review.comments??[])],drawings=[...(review.drawings??[])];
    for(const m of inbox){
      if(m.type==="comment")comments.push(m.comment);
      if(m.type==="draw"&&m.strokes.length)drawings.push({t:m.t,strokes:m.strokes,note:m.note});
    }
    setInbox(list=>list.slice(inbox.length));
    void task("Saving shared annotations",async()=>{
      const data={...review,comments:comments.sort((a,b)=>a.t-b.t),drawings:drawings.sort((a,b)=>a.t-b.t)};
      await invoke("persist",{id:src.id,data});
      setReview(data);
    });
  },[inbox,busy,review,src]);
  async function task(name: string, fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    progress(0);
    setBusy(name);
    message("");
    try {
      await fn();
    } catch (e) {
      message(String(e));
    } finally {
      locked.current = false;
      setBusy("");
    }
  }
  function load(path?: string, at=0, savedId?:string, keepRoom=false) {
    return task("Opening", async () => {
      const file = path ?? (await open({ filters }));
      if (!file) return;
      const [id, d, saved] = await invoke<[string, number, Review | null]>(
        "inspect",
        { path: file, savedId },
      );
      if(room.role){
        if(room.role==="organizer"&&id!==src?.id)throw Error("End the room before changing the shared recording.")
        if(Math.abs(d-room.duration())>1)throw Error("This recording has a different duration. You are still in the room.")
        if(!keepRoom && room.main?.sha256){
          const local=await nativeStore.prepare(file);
          try{if(local.sha256!==room.main.sha256)throw Error("This file does not match the room recording. You are still connected.")}
          finally{await nativeStore.release(local.token)}
        }
        if(id===src?.id && player.current){message("This recording is already open. You are still connected.");return}
        const l=room.last
        if(l)at=Math.min(d,l.t+(l.playing?(performance.now()-l.at)/1000:0))
        if(room.need)room.mainReady()
        keepRoom=true
      }else if(keepRoom)return
      setInbox(keepRoom?streamSaved:[]);setStreamSaved([]);setDrawMode(false);setStrokes([]);setDrawNote("");
      player.current?.pause();
      if(id===src?.id && player.current) {
        player.current.currentTime=at;
      } else pendingSeek.current=at;
      setBoard(undefined);
      setSrc({ path: file, id, d });
      setCorrect(undefined);
      setMapEdit(undefined);
      setShowSeries(!!saved?.ranges.some((c) => c.readings?.length));
      setFast(saved?.fast ?? false);
      setReview(saved ?? { ranges: [], clips: [] });
      setPos(at);
      setMark(0);
      setPovs([]);
      setPlaying(false);
      setDraft(undefined);
      setTab("ranges");
      if(keepRoom)message("Full-quality recording opened. You can now clip, draw and analyze.");
      else if (saved) message("Restored local review");
    });
  }
  function seek(t: number) {
    if (player.current) {
      player.current.currentTime = Math.max(0, Math.min(d, t));
      setPos(player.current.currentTime);
    }
  }
  useEffect(() => {
    void invoke<string | null>("startup").then((path) => {
      if (path) void load(path);
    });
    void invoke<string[]>("hwaccels")
      .then((list) => setHwList(list))
      .catch(() => {});
    const listeners = [
      listen<number>("progress", (e) =>
        progress(Math.min(100, Math.floor(100 * e.payload))),
      ),
      getCurrentWebview().onDragDropEvent((e) => {
        if (e.payload.type === "drop" && e.payload.paths.length)
          void load(e.payload.paths[0]);
      }),
    ];
    return () => listeners.forEach((p) => void p.then((stop) => stop()));
  }, []);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      const v = player.current;
      if (
        !v ||
        showSync || downloads || dashboard || library ||
        draft ||
        correct ||
        mapEdit ||
        e.ctrlKey ||
        e.metaKey ||
        e.defaultPrevented ||
        (e.target instanceof HTMLInputElement &&
          !(e.code === "Space" && e.target.closest(".nle-scrubber"))) ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable) ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (board && (e.code!=="Space" || document.querySelector(".atlas .draw-active"))) return;
      if (e.key === "[" || e.key === "]") {
        const target =
          e.key === "["
            ? [...jumps].reverse().find((h) => h.t < v.currentTime - 1)
            : jumps.find((h) => h.t > v.currentTime + 0.2);
        if (target) seek(target.t);
      }
      if (e.code === "Space") {
        e.preventDefault();
        // WebView2's native media controls also handle Space on release.
        e.stopPropagation();
        if (e.repeat) return;
        if (v.paused) void v.play();
        else v.pause();
      }
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        seek(v.currentTime + (e.key === "ArrowRight" ? 5 : -5));
      }
      if (e.key === "i") setMark(v.currentTime);
      if (e.key === "o" && !busy) newClip();
      if (e.key === "d" && !e.repeat && !busy) {
        if (!drawMode) {setStrokes([]);setDrawNote("");}else room.send({type:"draw",t:v.currentTime,strokes:[]});
        setDrawMode(!drawMode);
      }
    }
    function release(e: KeyboardEvent) {
      if (e.code === "Space" && e.target === player.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", release, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", release, true);
    };
  });
  async function addPov(file: string) {
    if (povs.length >= 3) throw Error("Up to four videos can play together. Remove a POV first.");
    if (povs.some((p) => p.path === file) || file === src?.path) throw Error("That recording is already open.");
    const [id, d] = await invoke<[string, number, unknown]>("inspect", { path: file });
    const align = readAlign(review.povAlign?.[file], review.povOffsets?.[file]);
    setPovs((list) => [...list, { id, path: file, d, align }]);
  }
  async function saveAlign(path: string, align: PovAlign, data = review) {
    setPovs((list) => list.map((x) => (x.path === path ? { ...x, align } : x)));
    await commit({
      ...data,
      povAlign: { ...data.povAlign, [path]: align },
      povOffsets: { ...data.povOffsets, [path]: legacyOffset(align, pos) },
    });
  }
  async function measure(p: PovSource, at: number, search: number) {
    return invoke<Evidence>("align_audio", {
      main: src!.path,
      pov: p.path,
      at,
      guess: offsetAt(p.align, at),
      search,
      window: 20,
    });
  }
  const evidenceText = (e: Evidence) =>
    `match ${e.score.toFixed(2)}, peak ratio ${e.ratio.toFixed(2)}`;
  async function commit(data: Review) {
    await invoke("persist", { id: src!.id, data });
    setReview(data);
    setDraft(undefined);
  }
  function newClip() {
    const b = player.current!.currentTime;
    if (b <= mark) {
      message("Move past the in point first.");
      return;
    }
    const ch = chapters.find((c) => b >= c.start && b < c.end);
    const hillIdx = ch?.hills.findIndex(
      (h, i) => b >= h.t && b < (ch.hills[i + 1]?.t ?? ch.end),
    );
    const hill =
      ch && hillIdx !== undefined && hillIdx >= 0 ? ch.hills[hillIdx] : undefined;
    const autoLabel = ch
      ? `M${ch.map} ${ch.name ?? ch.mode}${hill ? ` · ${hill.point ? "P" + hill.point : "H" + (hillIdx! + 1)}` : ""}`
      : "Clip";
    message("");
    setShowSeries(false);
    setTab("clips");
    setEdit(-1);
    setDraft({
      a: Number(mark.toFixed(1)),
      b: Number(b.toFixed(1)),
      label: autoLabel,
      evidence: "Manual",
    });
    player.current?.pause();
  }
  function update(remove = false, accept = false) {
    void task("Saving", async () => {
      const c = draft!;
      if (!remove && !(c.a >= 0 && c.a < c.b && c.b <= d && c.label.trim()))
        throw Error("Check label and start / end seconds.");
      const target = accept || tab === "notes" ? "clips" : tab;
      const list = [...review[target]];
      if (accept || edit < 0) {
        if (!list.some((x) => x.a === c.a && x.b === c.b))
          list.push({ ...c, readings: undefined, clocks: undefined });
      } else if (remove) list.splice(edit, 1);
      else list[edit] = { ...c, evidence: "Manual correction" };
      list.sort((x, y) => x.a - y.a);
      await commit({ ...review, [target]: list });
      setTab(target);
    });
  }
  const cancelPlayers = useRef(false);
  async function trackMaps(base: Review, maps: Chapter[]) {
    if (!src) return;
    cancelPlayers.current=false;
    let latest=base;
    const finished=await scanPlayerMaps(maps,
      (start,seconds)=>invoke<Hit[][]>("track_players",{path:src.path,start,seconds}),
      ()=>cancelPlayers.current,
      (map,percent)=>{
        setBusy("Tracking M"+map+" · "+percent+"%");
        progress(percent);
      },
      async (map,track)=>{
        latest={...latest,tracks:{...latest.tracks,[map]:track}};
        await commit(latest);
      });
    message(finished ? "Player tracking saved · "+maps.length+" maps" :
      "Tracking stopped · completed maps and HUD analysis saved");
  }
  function trackPlayers(ch: Chapter) {
    void task("Tracking players",()=>trackMaps(review,[ch]));
  }
  async function scan() {
    if (
      !upgrade &&
      review.ranges.length &&
      !(await confirm(
        "Replace all timeline ranges and score corrections? Reel clips will be kept.",
      ))
    )
      return;
    void task("Scanning", async () => {
      progress(0);
      pause(false);
      const ranges = await invoke<Cut[]>("analyze", {
        path: src!.path,
        threads,
        fast: upgrade ? !!review.fast : fast,
        hwaccel: hwaccel === "cpu" ? undefined : hwaccel,
      });
      let analyzed:Review;
      if (upgrade) {
        const samples = new Map(
          ranges.flatMap((c) => c.readings ?? []).map((r) => [r.t, r]),
        );
        const clocks = ranges.flatMap((c) => c.clocks ?? []);
        const merged = review.ranges.map((c) => ({
          ...c,
          clocks: clocks.filter(([t]) => t >= c.a && t < c.b),
          readings: c.readings?.map((r) => {
            const fresh = samples.get(r.t);
            return fresh ? { ...r, arena: fresh.arena, clock: fresh.clock } : r;
          }),
        }));
        analyzed={ ...review, ranges: merged, objectiveVersion: 1 };
      } else analyzed={ ...review, ranges, fast, objectiveVersion: 2 };
      await commit(analyzed);
      setShowSeries(ranges.some((r) => r.readings?.length));
      setTab("ranges");
      if (autoTrack) {
        const detected=series(analyzed.ranges,analyzed.edits,analyzed.seriesTeams).chapters;
        if (!detected.length) {message("Analysis saved · no detected maps to track"); return;}
        try { await trackMaps(analyzed,detected); }
        catch(e) {message("HUD saved · player tracking stopped · "+String(e));}
      } else message("Analysis saved · verify suggested ranges");
    });
  }
  async function control(action: string) {
    try {
      await invoke("control", { action });
      pause(action === "pause");
    } catch (e) {
      message(String(e));
    }
  }
  function importJson(file: File) {
    void task("Importing", async () => {
      if (file.size > 8000000) throw Error("JSON must be under 8 MB.");
      const clips = parseClips(await file.text(), d, review.clips);
      await commit({ ...review, clips });
      setShowSeries(false);
      setTab("clips");
      message("Added " + (clips.length - review.clips.length) + " clips");
    });
  }
  function saveJson() {
    void task("Saving", async () => {
      const dest = await save({
        defaultPath: "autovod-reel.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (dest) {
        await invoke("write_reel", { dest, cuts: toReel(review.clips) });
        message("Saved " + dest);
      }
    });
  }
  function editScore(r: Reading) {
    player.current?.pause();
    seek(r.t);
    setCorrect({ ...r });
  }
  function saveScore(restore = false) {
    if (!correct) return;
    const value = correct;
    void task("Saving", async () => {
      const ranges = review.ranges.map((c) => ({
        ...c,
        readings: c.readings?.map((r) => {
          if (r.t !== value.t) return r;
          const original: [number, number] = r.original ?? [r.left, r.right];
          return restore
            ? {
                ...r,
                left: original[0],
                right: original[1],
                original: undefined,
              }
            : { ...value, original };
        }),
      }));
      await commit({ ...review, ranges });
      setCorrect(undefined);
    });
  }
  function saveMap(edit?: Correction) {
    if (!mapEdit) return;
    const map = mapEdit.map;
    void task("Saving", async () => {
      const edits = { ...review.edits };
      if (edit) edits[map] = edit;
      else delete edits[map];
      await commit({ ...review, edits });
      setMapEdit(undefined);
    });
  }
  function reel(single?: Cut, format = layout) {
    if (single && !(single.a >= 0 && single.a < single.b && single.b <= d)) {
      message("Check clip start and end times.");
      return;
    }
    void task("Exporting", async () => {
      const dest = await save({
        defaultPath: "autovod-" + (single ? "clip" : "reel") + (format === "original" ? "" : "-portrait") + ".mp4",
        filters: [{ name: "MP4", extensions: ["mp4"] }],
      });
      if (dest) {
        await invoke("export", {
          path: src!.path,
          dest,
          cuts: (single ? [single] : review.clips).map(({a,b,label,note,cropX})=>({a,b,label,note,cropX})),
          layout: format,
          captions: burnCaptions,
        });
        message("Saved " + dest);
      }
    });
  }
  return (
    <main>
      <header className="app-header">
        <button
          type="button"
          className="app-brand"
          title="autovod Film Room"
          onClick={() => {
            if (showSync) setShowSync(false);
          }}
        >
          <img src="./mark.svg" width="30" height="30" alt="" />
          <strong>autovod</strong>
          <span className="app-brand-sep">/ FILM ROOM</span>
        </button>
        <div className="app-nav" role="navigation" aria-label="Primary">
          <button
            className={!src && !board && !dashboard && !library ? "is-active" : ""}
            disabled={!!busy}
            onClick={() => {
              setBoard(undefined);
              setDashboard(undefined);
              setLibrary(undefined);
              setDownloads(false);
              if (src && !room.role && !drawMode) setSrc(undefined);
            }}
          >
            Lobby
          </button>
          <button onClick={()=>setBoard({initial:chapters.find(c=>pos>=c.start && pos<c.end) ?? chapters[0]})}>Maps</button>
          <button disabled={!!busy} onClick={()=>void task("Loading dashboard",async()=>{
            player.current?.pause();
            setDashboard(await invoke<SavedReviewEntry[]>("list_reviews"));
          })}>Coaching</button>
          <button
            disabled={!!busy}
            onClick={() =>
              void task("Loading library", async () => {
                setLibrary(await invoke<SavedReviewEntry[]>("list_reviews"));
              })
            }
          >
            Library
          </button>
        </div>
        <div className="grow" />
        <div className="header-actions">
          <button
            disabled={!!busy}
            className={room.peers.size ? "primary" : ""}
            onClick={() => {if(drawMode&&!room.role){message("Save or close your drawing before joining a room.");return;}setSyncMode("");setShowSync(true)}}
          >
            {room.online.length ? "Live · "+room.online.length : "Teams · Live sync"}
          </button>
          <button onClick={()=>{player.current?.pause();setDownloads(true);}}>
            {busy==="Download queue"?"Queue •":"Download VOD"}
          </button>
          <button
            className="primary"
            disabled={!!busy}
            onClick={() => load()}
          >
            ＋ Import video
          </button>
        </div>
      </header>
      {room.role==="member" && room.need && room.online.length>0 ? (
        <LiveView room={room} remote={remoteStrokes} saved={streamSaved} onSave={m=>setStreamSaved(list=>[...list.slice(-99),m])} />
      ) : !src ? (
        <Lobby
          entries={recentReviews}
          room={room}
          myTeam={myTeam}
          busy={!!busy}
          onHost={() => {
            if (drawMode && !room.role) {
              message("Save or close your drawing before hosting a room.");
              return;
            }
            setSyncMode("create");
            setShowSync(true);
          }}
          onJoin={() => {
            if (drawMode && !room.role) {
              message("Save or close your drawing before joining a room.");
              return;
            }
            setSyncMode("join");
            setShowSync(true);
          }}
          onImport={() => void load()}
          onOpenLibrary={() =>
            void task("Loading library", async () => {
              setLibrary(await invoke<SavedReviewEntry[]>("list_reviews"));
            })
          }
          onOpenReview={(entry) => void load(entry.path, 0, entry.id)}
          onManageSquad={() => {
            setSyncMode("");
            setShowSync(true);
          }}
        />
      ) : (
        <section className="workspace">
          <div className="stage">
            <div className="bar">
              <b className="grow">{src.path.split(/[\\/]/).pop()}</b>
              <code>
                {time(pos)} / {time(d)}
              </code>
            </div>
            {chapters.length > 0 && (
              <div className="chapters" aria-label="Detected maps">
                {chapters.map((c) => (
                  <button
                    key={c.map}
                    title={
                      (c.name ?? "Unknown map") +
                      " · " +
                      c.mode +
                      " · " +
                      time(c.start)
                    }
                    style={{ borderBottomColor: color(c.mode) }}
                    className={pos >= c.start && pos < c.end ? "current" : ""}
                    onClick={() => {
                      seek(c.start);
                      setShowSeries(true);
                      requestAnimationFrame(() =>
                        document
                          .getElementById("map-" + c.map)
                          ?.scrollIntoView({ block: "start" }),
                      );
                    }}
                  >
                    M{c.map} ·{" "}
                    {c.name ?? (c.mode === "Search & Destroy" ? "S&D" : c.mode)}
                  </button>
                ))}
              </div>
            )}
            <div className={povs.length ? "pov-grid" : "video-box"}>
              <div className="video-box">
                <video
                  key={src.id}
                  onLoadedMetadata={e=>{
                    const last=room.role==="member"?room.last:undefined
                    if(last){
                      const t=Math.min(e.currentTarget.duration,last.t+(last.playing?(performance.now()-last.at)/1000:0))
                      room.receive({type:"state",playing:last.playing,t})
                    }else if(pendingSeek.current>0)e.currentTarget.currentTime=pendingSeek.current;
                    pendingSeek.current=0;
                  }}
                  ref={player}
                  crossOrigin="anonymous"
                  controls
                  src={convertFileSrc(src.path)}
                  onPlay={() => {
                    setPlaying(true);
                    broadcastPlayback();
                  }}
                  onPause={() => {
                    setPlaying(false);
                    broadcastPlayback();
                  }}
                  onSeeked={(e) => {
                    setPos(e.currentTarget.currentTime);
                    broadcastPlayback();
                  }}
                  onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
                  onError={() =>
                    message(
                      "Webview playback unavailable for this file. Try H.264/AAC MP4.",
                    )
                  }
                />
                {drawMode && remoteStrokes.length>0 && <Telestrator active={false} strokes={remoteStrokes} onChange={()=>{}} />}
                {(drawMode || remoteStrokes.length>0 || visibleInk.length>0) && (
                  <Telestrator
                    active={drawMode}
                    strokes={drawMode ? strokes : [...visibleInk,...remoteStrokes]}
                    onChange={(next) => {

                      setStrokes(next);
                      room.send({type:"draw",strokes:next,t:pos});
                    }}
                  />
                )}
              </div>
              {povs.map((p, idx) => (
                <PovTile
                  key={p.id + "-" + idx}
                  pov={p}
                  masterPos={pos}
                  playing={playing}
                  busy={!!busy}
                  onChange={(align) =>
                    void task("Saving", () => saveAlign(p.path, align))
                  }
                  onAudio={() =>
                    void task("Matching audio", async () => {
                      const e = await measure(p, pos, searchWindow(p.align));
                      if (e.confidence === "low") {
                        message(`Audio evidence too weak (${evidenceText(e)}). Offset unchanged.`);
                        return;
                      }
                      await saveAlign(p.path, addPoint(p.align, { at: e.at, offset: e.offset, method: "audio", uncertainty: e.uncertainty, confidence: e.confidence }));
                      message(`Audio ${e.confidence} confidence: ${e.offset.toFixed(3)} s ±${Math.max(1, Math.round(e.uncertainty * 1000))} ms (${evidenceText(e)}).`);
                    })
                  }
                  onClock={() =>
                    void task("Reading clocks", async () => {
                      const [m, v] = await Promise.all([
                        invoke<Clock>("media_clock", { path: src.path }),
                        invoke<Clock>("media_clock", { path: p.path }),
                      ]);
                      const g = clockGuess(m, v);
                      if (!g) {
                        message("Recording clocks are missing or too far apart.");
                        return;
                      }
                      await saveAlign(p.path, { offset: g.offset, drift: 0, ref: pos, method: "clock", uncertainty: g.uncertainty, confidence: "low", points: [] });
                      message(`Clock estimate from ${g.source} time: ${g.offset.toFixed(1)} s ±${g.uncertainty} s. Device clocks are unverified. Refine with Audio match.`);
                    })
                  }
                  onDrift={() =>
                    void task("Checking drift", async () => {
                      const probes = driftProbes(p.align, src.d, p.d);
                      if (!probes) {
                        message("The recordings overlap for less than about two minutes.");
                        return;
                      }
                      const search = Math.min(searchWindow(p.align), 30);
                      const [e1, e2] = [await measure(p, probes[0], search), await measure(p, probes[1], search)];
                      const weak = [e1, e2].find((e) => e.confidence === "low");
                      if (weak) {
                        message(`Drift not changed. One audio check was too weak (${evidenceText(weak)}).`);
                        return;
                      }
                      const base = { ...p.align, drift: 0, points: [] };
                      const point = (e: Evidence) => ({ at: e.at, offset: e.offset, method: "audio" as const, uncertainty: e.uncertainty, confidence: e.confidence });
                      const next = addPoint(addPoint(base, point(e1)), point(e2));
                      await saveAlign(p.path, next);
                      message(next.drift ? `Drift ${(next.drift * 1e6).toFixed(0)} ppm over ${(e2.at - e1.at).toFixed(0)} s.` : "Measured drift was implausible and was not applied.");
                    })
                  }
                  onRemove={() => setPovs(povs.filter((_, j) => j !== idx))}
                />
              ))}
            </div>
            <div className="bar stage-bar">
              <div className="stage-group">
                <button onClick={() => setMark(player.current!.currentTime)}>
                  I · Mark in
                </button>
                <code>{time(mark)}</code>
                <button disabled={!!busy} onClick={newClip}>
                  O · Create clip
                </button>
              </div>
              <div className="stage-group">
                <button
                  disabled={!!busy}
                  className={drawMode ? "primary" : ""}
                  onClick={() => {
                    if (!drawMode) {
                      const existing = room.role?undefined:review.drawings?.find(
                        (dr) => Math.abs(dr.t - pos) <= 1,
                      );
                      setStrokes(existing?.strokes ?? []);
                      setDrawNote(existing?.note ?? "");
                    }else room.send({type:"draw",t:pos,strokes:[]});
                    setDrawMode(!drawMode);
                  }}
                >
                  D · Draw
                </button>
                <button
                  disabled={!!busy || povs.length >= 3}
                  onClick={() =>
                    void task("Adding POV", async () => {
                      const file = await open({ filters });
                      if (!file) return;
                      await addPov(file);
                    })
                  }
                  title="Add another player POV (up to 4 total)"
                >
                  + POV{povs.length ? ` (${povs.length + 1}/4)` : ""}
                </button>
              </div>
              <div className="grow" />
              {sample ? (
                <button
                  disabled={!!busy}
                  className="score"
                  title="Correct this sampled score"
                  onClick={() => editScore(sample)}
                >
                  {review.fast ? "≈ " : ""}M{sample.map} · {score(sample)}
                  {sample.original ? " *" : ""}
                </button>
              ) : (
                <span>{chapters.length ? "Score unavailable" : "← → 5s"}</span>
              )}
            </div>
            {drawMode && (
              <div className="bar draw-save-bar">
                <input
                  className="grow"
                  maxLength={80}
                  placeholder="Optional drawing note..."
                  value={drawNote}
                  onChange={(e) => setDrawNote(e.target.value)}
                />
                <button
                  className="primary"
                  disabled={!!busy || !strokes.length}
                  onClick={() =>
                    void task("Saving", async () => {
                      const t = Number(pos.toFixed(1));
                      const list = (review.drawings ?? []).filter(
                        (dr) => !!room.role||Math.abs(dr.t - t) > 1,
                      );
                      list.push({
                        t,
                        note: drawNote.trim() || undefined,
                        strokes,
                      });
                      list.sort((a, b) => a.t - b.t);
                      await commit({ ...review, drawings: list });
                      room.send({type:"draw",saved:true,t,strokes,note:drawNote.trim()||undefined});
                      setDrawMode(false);
                      message(`Saved drawing at ${time(t)}`);
                    })
                  }
                >
                  Save drawing
                </button>
              </div>
            )}
            {!!review.drawings?.length && (
              <div className="draw-chips">
                <small>Drawings:</small>
                {review.drawings.map((dr,index) => (
                  <span key={index} className="draw-chip">
                    <button type="button" onClick={() => seek(dr.t)}>
                      {time(dr.t)}
                      {dr.note ? ` · ${dr.note}` : ""}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete drawing"
                      onClick={() =>
                        void task("Saving", async () => {
                          const drawings = (review.drawings ?? []).filter(
                            (x) => x !== dr,
                          );
                          await commit({ ...review, drawings });
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <Timeline
              duration={d}
              position={pos}
              ranges={review.ranges}
              clips={review.clips}
              drawings={review.drawings}
              chapters={chapters}
              replays={replays}
              fast={review.fast}
              seek={seek}
            />
          </div>
          <aside>
            <div className="bar">
              {busy === "Scanning" ? (
                <>
                  <code>{paused?"Paused":"HUD scan"}</code>
                  <button onClick={() => control(paused ? "resume" : "pause")}>
                    {paused ? "Resume" : "Pause"}
                  </button>
                  <button onClick={() => control("cancel")}>Cancel</button>
                </>
              ) : (
                <>
                  <select
                    aria-label="Decoder threads"
                    disabled={!!busy}
                    value={threads}
                    onChange={(e) => setThreads(+e.target.value)}
                  >
                    {[1, 2, 4, 8].map((t) => (
                      <option key={t} value={t}>
                        {t} thread{t > 1 ? "s" : ""}
                      </option>
                    ))}
                  </select>
                  {hwList.length > 0 && (
                    <select
                      aria-label="Hardware decoder"
                      disabled={!!busy}
                      value={hwaccel}
                      onChange={(e) => setHwaccel(e.target.value)}
                      title="Decoder backend (falls back to CPU if unsupported)"
                    >
                      <option value="cpu">CPU</option>
                      {hwList.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  )}
                  <button className="primary" disabled={!!busy} onClick={scan}>
                    {upgrade
                      ? "Find hills & maps"
                      : review.ranges.length
                        ? "Rescan"
                        : "Analyze HUD"}
                  </button>
                </>
              )}
            </div>
            {(busy==="Scanning" || busy.startsWith("Tracking M") || busy==="Exporting") &&
              <div className="scan-progress">
                <span>{busy==="Scanning" ? (review.ranges.length?"Rescanning":"Scanning") :
                  busy==="Exporting"?"Rendering MP4":busy.split(" ·")[0]}</span>
                <progress aria-label="Job progress" max={100} value={pct}/>
                <code>{pct}%</code>
                {busy.startsWith("Tracking M") &&
                  <button onClick={()=>{cancelPlayers.current=true;}}>Cancel</button>}
              </div>}
            <label className="sampling" title="After HUD analysis, track all eight slots on each detected map. This adds decoding time.">
              <input type="checkbox" disabled={!!busy} checked={autoTrack}
                onChange={e=>setAutoTrack(e.target.checked)}/>
              Player tracking
            </label>
            <label className="sampling">
              <input
                type="checkbox"
                disabled={!!busy || upgrade}
                checked={fast}
                onChange={(e) => setFast(e.target.checked)}
              />
              {upgrade
                ? "Use saved scan timing · keep edits"
                : "Quick scan · approximate timing"}
            </label>
            <nav>
              <button
                className={showSeries ? "active" : ""}
                onClick={() => setShowSeries(true)}
              >
                Series
              </button>
              {(["ranges", "clips", "notes"] as const).map((t) => (
                <button
                  key={t}
                  className={!showSeries && tab === t ? "active" : ""}
                  onClick={() => {
                    setShowSeries(false);
                    setTab(t);
                  }}
                >
                  {t === "ranges"
                    ? `Timeline · ${review.ranges.length}`
                    : t === "clips"
                      ? `Reel · ${review.clips.length}`
                      : `Notes · ${review.comments?.length ?? 0}`}
                </button>
              ))}
            </nav>
            {showSeries ? (
              <div className="list series">
                {chapters.length === 0 ? (
                  <p>
                    No map chapters yet. Analyze a supported broadcast or rescan
                    a legacy timeline.
                  </p>
                ) : (
                  <p>
                    {review.fast
                      ? "Keyframes · times and scores can lag several seconds."
                      : "Sampled once per second."}{" "}
                    Use [ and ] to jump between hills. Scores follow screen
                    order.
                  </p>
                )}
                {chapters.length > 0 && (
                  <SeriesTeamsBar
                    chapters={chapters}
                    teams={review.seriesTeams}
                    matchType={review.matchType}
                    busy={!!busy}
                    onSave={(seriesTeams) =>
                      void task("Saving", async () => {
                        await commit({ ...review, seriesTeams });
                      })
                    }
                    onMatchType={(matchType) =>
                      void task("Saving", async () => {
                        await commit({ ...review, matchType });
                      })
                    }
                    onBrief={() => {
                      const text = buildCoachingBrief(
                        chapters,
                        review.ranges,
                        replays,
                        review.seriesTeams,
                        review.matchType,
                        review.fast,
                      );
                      void navigator.clipboard
                        .writeText(text)
                        .then(() => message("Copied coaching brief"))
                        .catch((e) => message(String(e)));
                    }}
                    onCsv={() => {
                      const csv = buildHardpointCsv(
                        chapters,
                        review.ranges,
                        replays,
                        review.fast,
                      );
                      const blob = new Blob([csv], { type: "text/csv" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "autovod-hardpoint.csv";
                      a.click();
                      URL.revokeObjectURL(url);
                      message("Downloaded Hardpoint CSV");
                    }}
                    onCoach={() =>
                      setCoachBrief(
                        buildCoachingBrief(
                          chapters,
                          review.ranges,
                          replays,
                          review.seriesTeams,
                          review.matchType,
                          review.fast,
                        ),
                      )
                    }
                    onAutoRead={() =>
                      void task("Reading HUD", async () => {
                        const cur = chapters.find(
                          (c) => pos >= c.start && pos < c.end,
                        );
                        const t = cur
                          ? pos
                          : (chapters[0]?.events[0]?.t ?? pos);
                        const res = await invoke<{
                          team_a: string;
                          team_b: string;
                          players_a: [string, string, string, string];
                          players_b: [string, string, string, string];
                        }>("read_roster", { path: src!.path, t });
                        const sw = !!cur?.swapped;
                        const ta = (sw ? res.team_b : res.team_a) || review.seriesTeams?.a || "";
                        const tb = (sw ? res.team_a : res.team_b) || review.seriesTeams?.b || "";
                        const pA = sw ? res.players_b : res.players_a;
                        const pB = sw ? res.players_a : res.players_b;
                        await commit({
                          ...review,
                          seriesTeams: {
                            ...review.seriesTeams,
                            a: ta,
                            b: tb,
                            playersA: pA.some(Boolean)
                              ? pA
                              : review.seriesTeams?.playersA,
                            playersB: pB.some(Boolean)
                              ? pB
                              : review.seriesTeams?.playersB,
                          },
                        });
                        message("Updated team & player names from HUD");
                      })
                    }
                  />
                )}
                {chapters.map((ch) => (
                  <section id={"map-" + ch.map} key={ch.map}>
                    <button className="map" onClick={() => seek(ch.start)}>
                      <b style={{ color: color(ch.mode) }}>
                        M{ch.map} · {ch.name ?? "Unknown map"}
                      </b>
                      <code>{time(ch.start)}</code>
                    </button>
                    <div className="mode-line">
                      <span>
                        {ch.mode}
                        {ch.swapped ? " · ⇄ Swapped" : ""}
                        {review.edits?.[ch.map] ? " · Edited" : ""}
                      </span>
                      <button
                        disabled={!!busy}
                        onClick={() => {
                          player.current?.pause();
                          message("");
                          setMapEdit(ch);
                        }}
                      >
                        Edit map
                      </button>
                    </div>
                    <Highlights chapter={ch} ranges={review.ranges} replays={replays}
                      duration={d} fast={!!review.fast} roster={review.objectiveVersion===2}
                      busy={!!busy} clips={review.clips} seek={seek}
                      openClip={clip=>{
                        player.current?.pause();
                        message("");
                        seek(clip.a);
                        setEdit(-1);
                        setTab("clips");
                        setDraft(clip);
                      }} />
                    {ch.mode === "Hardpoint" && (
                      <>
                        <HillButtons chapter={ch} position={pos} jump={seek} />
                        <HardpointStats
                          chapter={ch}
                          ranges={review.ranges}
                          replays={replays}
                          fast={review.fast}
                          position={pos}
                          jump={seek}
                        />
                      </>
                    )}
                    {ch.mode === "Search & Destroy" && (
                      <div className="rounds">
                        {ch.rounds.map((r) => (
                          <button
                            key={r.t}
                            title={time(r.t) + " · " + score(r)}
                            onClick={() => seek(r.t)}
                          >
                            R{r.left + r.right + 1}
                          </button>
                        ))}
                      </div>
                    )}
                    <ModeStats
                      chapter={ch}
                      ranges={review.ranges}
                      replays={replays}
                      position={pos}
                      jump={seek}
                    />
                    <CombatStats
                      chapter={ch}
                      ranges={review.ranges}
                      replays={replays}
                      jump={seek}
                      onQueue={(items) =>
                        void task("Saving", async () => {
                          const list = [...review.clips];
                          let added = 0;
                          for (const it of items) {
                            const b = Math.min(d, it.b);
                            if (b <= it.a) continue;
                            if (!list.some((x) => x.a === it.a && x.b === b)) {
                              list.push({
                                a: it.a,
                                b,
                                label: it.label,
                                evidence: "Analytics",
                              });
                              added++;
                            }
                          }
                          list.sort((x, y) => x.a - y.a);
                          await commit({ ...review, clips: list });
                          message(`Added ${added} clips to Reel`);
                        })
                      }
                    />
                    <button type="button" onClick={()=>setBoard({initial:ch})}>
                      Open tactical map
                    </button>
                    <PlayerStats key={src.id + ":" + ch.start}
                      chapter={ch} position={pos} ranges={review.ranges} replays={replays}
                      path={src.path} jump={seek} track={review.tracks?.[ch.map]}
                      scan={() => trackPlayers(ch)} busy={busy}
                      cancel={() => {cancelPlayers.current = true;}}
                    />
                    <MinimapStats
                      chapter={ch}
                      ranges={review.ranges}
                      replays={replays}
                      sourcePath={src.path}
                      position={pos}
                      jump={seek}
                    />
                    <details>
                      <summary>{ch.events.length} score observations</summary>
                      {ch.events.map((r) => (
                        <div className="observation" key={r.t}>
                          <button onClick={() => seek(r.t)}>
                            <code>{time(r.t)}</code> {score(r)}
                            {r.original ? " *" : ""}
                          </button>
                          <button
                            disabled={!!busy}
                            onClick={() => editScore(r)}
                          >
                            Edit
                          </button>
                        </div>
                      ))}
                    </details>
                  </section>
                ))}
                {replays.size > 0 && (
                  <details>
                    <summary>Possible replays · {replays.size}</summary>
                    <p>
                      Earlier score or map shown again. Verify against the
                      footage.
                    </p>
                    {[...replays].map((c, i) => (
                      <button key={i} className="map" onClick={() => seek(c.a)}>
                        {time(c.a)} · {c.label}
                      </button>
                    ))}
                  </details>
                )}
              </div>
            ) : tab === "notes" ? (
              <div className="list notes-panel">
                <form
                  className="note-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = noteDraft.trim();
                    if (!text) return;
                    const comment: SyncComment = {
                      t: Number(pos.toFixed(1)),
                      author: room.role?room.profile.name:myTeam.trim() || undefined,
                      text,
                      createdAt: Date.now(),
                    };
                    const comments = [...(review.comments ?? []), comment].sort(
                      (a, b) => a.t - b.t,
                    );
                    setNoteDraft("");
                    void task("Saving", async () => {
                      await commit({ ...review, comments });
                      room.send({ type:"comment",comment });
                    });
                  }}
                >
                  <input
                    maxLength={160}
                    placeholder={`Note @ ${time(pos)} (use @player)...`}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                  />
                  <button className="primary" disabled={!!busy}>
                    Add
                  </button>
                </form>
                <input
                  className="note-filter"
                  placeholder="Filter by @mention or text..."
                  value={noteFilter}
                  onChange={(e) => setNoteFilter(e.target.value)}
                />
                {(review.comments ?? [])
                  .filter(
                    (cm) =>
                      !noteFilter.trim() ||
                      cm.text
                        .toLowerCase()
                        .includes(noteFilter.trim().toLowerCase()),
                  )
                  .map((cm, i) => (
                    <div key={cm.createdAt + "-" + i} className="row">
                      <button className="grow" onClick={() => seek(cm.t)}>
                        <code>{time(cm.t)}</code>
                        <span>{cm.author&&<b>{cm.author} · </b>}{cm.text}</span>
                      </button>
                      <button
                        disabled={!!busy}
                        onClick={() =>
                          void task("Saving", async () => {
                            const comments = (review.comments ?? []).filter(
                              (x) => x !== cm,
                            );
                            await commit({ ...review, comments });
                          })
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
              </div>
            ) : (
              <div className="list">
                {!rows.length && (
                  <p>
                    {tab === "ranges"
                      ? "Analyze the broadcast to find HUD changes and likely game modes."
                      : "Set an in point and create a clip, or keep a suggested range."}
                  </p>
                )}
                {rows.map((c, i) => (
                  <div
                    key={i}
                    className={
                      "row " + (pos >= c.a && pos < c.b ? "current" : "")
                    }
                  >
                    <button className="grow" onClick={() => seek(c.a)}>
                      <b
                        style={{
                          color:
                            c.label === "Broadcast"
                              ? "#adb6c7"
                              : color(c.label),
                        }}
                      >
                        {c.label}
                      </b>
                      <code>
                        {time(c.a)} – {time(c.b)}
                      </code>
                      <span>
                        {replays.has(c)
                          ? "Possible replay · earlier score or map"
                          : c.note || c.evidence}
                      </span>
                    </button>
                    <button
                      disabled={!!busy}
                      onClick={() => {
                        player.current?.pause();
                        message("");
                        setDraft(c);
                        setEdit(i);
                        seek(c.a);
                      }}
                    >
                      Edit
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="bar">
              <input
                hidden
                id="legacy"
                type="file"
                accept=".json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) importJson(f);
                }}
              />
              <button
                disabled={!!busy}
                onClick={() => document.getElementById("legacy")?.click()}
              >
                Import JSON
              </button>
              <button
                disabled={!!busy || !review.clips.length}
                onClick={saveJson}
              >
                Save list
              </button>
            </div>
            <label className="sampling">
              <input
                type="checkbox"
                disabled={!!busy}
                checked={burnCaptions}
                onChange={(e) => setBurnCaptions(e.target.checked)}
              />
              Burn labels and notes into MP4
            </label>
            <select className="mm-phase" aria-label="Reel export layout" value={layout}
              onChange={e=>setLayout(e.target.value)}>
              <option value="original">Original frame</option>
              <option value="fit">1080 × 1920 · Blurred fit</option>
              <option value="fill">1080 × 1920 · Fill crop</option>
            </select>
            <button disabled={!!busy || !review.clips.length} onClick={()=>reel()}>
              Export reel · {review.clips.length} clips
            </button>
          </aside>
        </section>
      )}
      <footer role="status">
        <span className="grow">{busy || msg || "Local only · Space to play or pause"}</span>
        <Updates blocked={!!(busy||room.role||drawMode||draft||downloads||playing)} />
      </footer>
      {coachBrief !== undefined && (
        <CoachModal
          brief={coachBrief}
          onClose={() => setCoachBrief(undefined)}
        />
      )}
      {showSync && <SyncModal room={room} initialMode={syncMode} onClose={()=>{setShowSync(false);setSyncMode("");}} />}
      {room.transfers.items.size>0 && <TransferDock room={room} canAddPov={!!src&&povs.length<3} onAddPov={(file)=>void task("Adding POV",()=>addPov(file))} onMessage={message} />}
      {board && <MapBoard ink={review.mapInk} saveInk={src?async(key,strokes)=>{
        if(locked.current)throw Error("Wait for the current task to finish.");
        const mapInk={...review.mapInk};
        if(strokes.length)mapInk[key]=strokes;else delete mapInk[key];
        await commit({...review,mapInk});
      }:undefined} player={player} edits={review.edits} busy={!!busy} initial={board.initial} fast={review.fast} chapters={chapters} tracks={review.tracks}
        ranges={review.ranges} replays={replays} path={src?.path} pos={pos} playing={playing} seek={seek}
        toggle={()=>{const v=player.current;if(v){if(v.paused) void v.play();else v.pause();}}}
        close={()=>setBoard(undefined)}/>}
      <Downloads visible={downloads} close={()=>setDownloads(false)} busy={busy} pct={pct}
        task={task} status={message} open={(path,id)=>{setDownloads(false);void load(path,0,id);}}/>
      {dashboard && <Dashboard current={src?.id} entries={dashboard} myTeam={myTeam}
        close={()=>setDashboard(undefined)}
        open={(entry,t)=>{
          setDashboard(undefined);
          if(entry.id===src?.id) seek(t);
          else void load(entry.path,t,entry.id);
        }}/>}
      {library && (
        <LibraryModal
          entries={library}
          myTeam={myTeam}
          onMyTeam={(name) => {
            setMyTeam(name);
            try {
              localStorage.setItem("autovod.myTeam", name);
            } catch {
              /* ignore storage errors */
            }
          }}
          onClose={() => setLibrary(undefined)}
          onOpen={(path,id,t) => {
            setLibrary(undefined);
            void load(path,t,id);
          }}
        />
      )}
      {mapEdit && (
        <MapEditor
          chapter={mapEdit}
          duration={d}
          position={Number((player.current?.currentTime ?? pos).toFixed(2))}
          busy={!!busy}
          error={msg}
          onSave={saveMap}
          onClose={() => setMapEdit(undefined)}
        />
      )}
      {correct && (
        <div className="shade">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveScore();
            }}
          >
            <h2>Score at {time(correct.t)}</h2>
            <p>
              Change just this sample. Left and right refer to the broadcast
              overlay.
            </p>
            {(["left", "right"] as const).map((k) => (
              <label key={k}>
                {k === "left" ? "Left" : "Right"}
                <input
                  type="number"
                  min={0}
                  max={999}
                  required
                  value={Number.isNaN(correct[k]) ? "" : correct[k]}
                  onChange={(e) =>
                    setCorrect({ ...correct, [k]: e.target.valueAsNumber })
                  }
                />
              </label>
            ))}
            <p>{msg}</p>
            <div className="bar">
              <button type="button" onClick={() => setCorrect(undefined)}>
                Close
              </button>
              {correct.original && (
                <button type="button" onClick={() => saveScore(true)}>
                  Restore OCR
                </button>
              )}
              <button className="primary" disabled={!!busy}>
                Save
              </button>
            </div>
          </form>
        </div>
      )}
      {draft && (
        <ClipModal
          draft={draft}
          setDraft={setDraft}
          edit={edit}
          tab={tab}
          duration={d}
          videoSrc={src ? convertFileSrc(src.path) : undefined}
          mainTime={player.current?.currentTime ?? pos}
          msg={msg}
          timeFmt={time}
          onSave={update}
          busy={busy}
          captions={burnCaptions}
          setCaptions={setBurnCaptions}
          percent={pct}
          onExport={format=>reel(draft,format)}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
