import { useEffect, useRef, useState } from "react";
import type { Cut } from "./reel.mts";

type ClipModalProps = {
  draft: Cut;
  setDraft: (c: Cut | undefined) => void;
  edit: number;
  tab: string;
  duration: number;
  videoSrc?: string;
  mainTime: number;
  msg: string;
  timeFmt: (t: number) => string;
  busy: string;
  percent: number;
  captions: boolean;
  setCaptions: (value:boolean)=>void;
  onExport: (format:string)=>void;
  onSave: (remove?: boolean, accept?: boolean) => void;
};

const COD_TAGS = ["Hold", "Break", "Spawn flip", "Untraded", "Clutch"] as const;

export function ClipModal({
  draft,
  setDraft,
  edit,
  tab,
  duration,
  videoSrc,
  mainTime,
  msg,
  timeFmt,
  onSave, busy, percent, captions, setCaptions, onExport,
}: ClipModalProps) {
  const maxDur = Math.max(duration || 0, draft.b + 1, 1);
  const [win, setWin] = useState<[number, number]>(() => {
    const len = Math.max(1, draft.b - draft.a);
    const span = Math.min(maxDur, Math.max(45, len * 2.6));
    const pad = Math.max(10, (span - len) / 2);
    const w0 = Math.max(0, draft.a - pad);
    const w1 = Math.min(maxDur, w0 + span);
    return [Math.max(0, w1 - span), w1];
  });
  const [playhead, setPlayhead] = useState(draft.a);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(true);
  const [showPortrait, setShowPortrait] = useState(true);
  const [portraitMode, setPortraitMode] = useState<"fit" | "fill">("fit");
  const [dragMode, setDragMode] = useState<"a" | "b" | "playhead" | null>(null);

  const trackRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const portraitRef = useRef<HTMLVideoElement>(null);
  const portraitBgRef = useRef<HTMLVideoElement>(null);

  const winSpan = Math.max(1, win[1] - win[0]);
  const pct = (t: number) =>
    Math.max(0, Math.min(100, ((t - win[0]) / winSpan) * 100));

  function syncVideos(t: number, playNow?: boolean) {
    for (const v of [
      previewRef.current,
      portraitRef.current,
      portraitBgRef.current,
    ]) {
      if (!v) continue;
      if (Math.abs(v.currentTime - t) > 0.12) v.currentTime = t;
      if (playNow === true && v.paused) void v.play().catch(() => {});
      if (playNow === false && !v.paused) v.pause();
    }
  }

  useEffect(() => {
    syncVideos(draft.a, playing);
    setPlayhead(draft.a);
  }, [videoSrc]);

  useEffect(() => {
    if (!dragMode) return;
    const onMove = (e: PointerEvent) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
      );
      const t = Number((win[0] + ratio * winSpan).toFixed(1));
      if (dragMode === "a") {
        const nextA = Math.max(0, Math.min(draft.b - 0.5, t));
        setDraft({ ...draft, a: nextA });
        setPlayhead(nextA);
        syncVideos(nextA, false);
      } else if (dragMode === "b") {
        const nextB = Math.min(maxDur, Math.max(draft.a + 0.5, t));
        setDraft({ ...draft, b: nextB });
        setPlayhead(nextB);
        syncVideos(Math.max(draft.a, nextB - 0.5), false);
      } else {
        const clamped = Math.max(draft.a, Math.min(draft.b, t));
        setPlayhead(clamped);
        syncVideos(clamped);
      }
    };
    const onUp = () => {
      setDragMode(null);
      if (playing) syncVideos(playhead, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragMode, draft, win, winSpan, maxDur, playing, playhead]);

  function togglePlay() {
    const next = !playing;
    setPlaying(next);
    const t =
      playhead >= draft.b || playhead < draft.a ? draft.a : playhead;
    syncVideos(t, next);
  }

  function nudge(k: "a" | "b", nextVal: number) {
    const clamped =
      k === "a"
        ? Math.max(0, Math.min(draft.b - 0.5, Number(nextVal.toFixed(1))))
        : Math.min(maxDur, Math.max(draft.a + 0.5, Number(nextVal.toFixed(1))));
    setDraft({ ...draft, [k]: clamped });
    if (clamped < win[0] || clamped > win[1]) {
      const len = Math.max(1, (k === "a" ? draft.b - clamped : clamped - draft.a));
      const span = Math.min(maxDur, Math.max(45, len * 2.6));
      const pad = Math.max(10, (span - len) / 2);
      const w0 = Math.max(0, (k === "a" ? clamped : draft.a) - pad);
      const w1 = Math.min(maxDur, w0 + span);
      setWin([Math.max(0, w1 - span), w1]);
    }
    setPlayhead(k === "a" ? clamped : Math.max(draft.a, clamped - 1));
    syncVideos(k === "a" ? clamped : Math.max(draft.a, clamped - 1));
  }

  const clipLen = Math.max(0, draft.b - draft.a);
  const relTime = Math.max(0, Math.min(clipLen, playhead - draft.a));

  return (
    <div className="shade">
      <form
        className="clip-modal twitch-clip-modal"
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        <div className="twitch-clip-head">
          <div className="twitch-clip-title">
            <span className="twitch-grip" aria-hidden="true">
              ⋮⋮
            </span>
            <h2>{edit < 0 ? "Create clip" : "Review range"}</h2>
          </div>
          <div className="twitch-clip-head-right">
            <code className="twitch-duration-pill">
              {timeFmt(draft.a)} – {timeFmt(draft.b)} · {clipLen.toFixed(1)}s
            </code>
            <button
              type="button"
              className="twitch-icon-btn"
              title="Toggle 9:16 portrait preview"
              onClick={() => setShowPortrait((v) => !v)}
            >
              {showPortrait ? "◫" : "▢"}
            </button>
            <button
              type="button"
              className="twitch-icon-btn"
              title="Close"
              onClick={() => setDraft(undefined)}
            >
              ✕
            </button>
          </div>
        </div>

        <div
          className={`twitch-preview-grid${showPortrait ? "" : " single"}`}
        >
          <div className="twitch-stage">
            {videoSrc ? (
              <video
                ref={previewRef}
                src={videoSrc}
                muted={muted}
                playsInline
                onClick={togglePlay}
                onTimeUpdate={(e) => {
                  if (dragMode) return;
                  const t = e.currentTarget.currentTime;
                  if (t >= draft.b) {
                    e.currentTarget.currentTime = draft.a;
                    setPlayhead(draft.a);
                    for (const v of [portraitRef.current, portraitBgRef.current]) {
                      if (v) v.currentTime = draft.a;
                    }
                    if (playing && e.currentTarget.paused) {
                      void e.currentTarget.play().catch(() => {});
                    }
                  } else if (t < draft.a - 0.15) {
                    e.currentTarget.currentTime = draft.a;
                    setPlayhead(draft.a);
                  } else {
                    setPlayhead(t);
                  }
                }}
              />
            ) : (
              <div className="twitch-stage-empty">
                No video loaded · {timeFmt(draft.a)} – {timeFmt(draft.b)}
              </div>
            )}
            <div className="twitch-stage-bar">
              <button type="button" onClick={togglePlay}>
                {playing ? "❚❚ Pause" : "▶ Play"}
              </button>
              <span>
                {relTime.toFixed(1)}s / {clipLen.toFixed(1)}s
              </span>
              <button type="button" onClick={() => setMuted((m) => !m)}>
                {muted ? "🔇 Muted" : "🔊 Audio"}
              </button>
            </div>
          </div>

          {showPortrait && (
            <div className="twitch-portrait-col">
              <div className={`twitch-portrait-frame ${portraitMode}`}>
                {videoSrc ? (
                  <>
                    <video
                      ref={portraitBgRef}
                      className="twitch-portrait-bg"
                      src={videoSrc}
                      muted
                      playsInline
                    />
                    <video
                      ref={portraitRef}
                      className="twitch-portrait-fg"
                      style={{objectPosition:(draft.cropX ?? 50)+"% 50%"}}
                      src={videoSrc}
                      muted
                      playsInline
                    />
                  </>
                ) : (
                  <div className="twitch-stage-empty">9:16</div>
                )}
                <button
                  type="button"
                  className="twitch-portrait-expand"
                  title="Switch Fit / Fill"
                  onClick={() =>
                    setPortraitMode((m) => (m === "fit" ? "fill" : "fit"))
                  }
                >
                  ⤢
                </button>
              </div>
              <button
                type="button"
                className="twitch-layout-btn"
                onClick={() =>
                  setPortraitMode((m) => (m === "fit" ? "fill" : "fit"))
                }
              >
                Layout: {portraitMode === "fit" ? "Fit (Blurred)" : "Fill (Crop)"}
              </button>
            </div>
          )}
        </div>

        <div className="twitch-scrubber-wrap">
          <div
            ref={trackRef}
            className="twitch-scrubber-track"
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).dataset.handle) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(
                0,
                Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
              );
              const t = Number((win[0] + ratio * winSpan).toFixed(1));
              const clamped = Math.max(draft.a, Math.min(draft.b, t));
              setPlayhead(clamped);
              syncVideos(clamped);
              setDragMode("playhead");
            }}
          >
            <div
              className="twitch-scrubber-selection"
              style={{
                left: `${pct(draft.a)}%`,
                width: `${Math.max(1.5, pct(draft.b) - pct(draft.a))}%`,
              }}
            >
              <button
                type="button"
                className="twitch-handle left"
                data-handle="a"
                title="Drag to trim start"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDragMode("a");
                }}
              >
                <span />
              </button>
              <button
                type="button"
                className="twitch-handle right"
                data-handle="b"
                title="Drag to trim end"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDragMode("b");
                }}
              >
                <span />
              </button>
            </div>
            <div
              className="twitch-playhead"
              style={{ left: `${pct(playhead)}%` }}
            />
          </div>
          <div className="twitch-scrubber-times">
            <span>{timeFmt(win[0])}</span>
            <span>Drag purple handles to trim · Click inside to scrub</span>
            <span>{timeFmt(win[1])}</span>
          </div>
        </div>

        <div className="twitch-nudge-grid">
          {(["a", "b"] as const).map((k) => (
            <div key={k} className="twitch-nudge-card">
              <div className="twitch-nudge-label">
                <span>{k === "a" ? "Start" : "End"}</span>
                <code>{timeFmt(draft[k])}</code>
              </div>
              <div className="clip-nudge">
                <input
                  aria-label={k === "a" ? "Start" : "End"}
                  type="number"
                  step="0.1"
                  min={0}
                  max={maxDur}
                  value={isNaN(draft[k]) ? "" : Number(draft[k].toFixed(1))}
                  onChange={(e) => {
                    if (!isNaN(e.target.valueAsNumber))
                      nudge(k, e.target.valueAsNumber);
                  }}
                />
                <button
                  type="button"
                  onClick={() => nudge(k, draft[k] - 1)}
                >
                  -1s
                </button>
                <button
                  type="button"
                  onClick={() => nudge(k, draft[k] + 1)}
                >
                  +1s
                </button>
                <button
                  type="button"
                  onClick={() => nudge(k, mainTime)}
                >
                  Here
                </button>
              </div>
            </div>
          ))}
        </div>

        <label className="twitch-field">
          <span>Label</span>
          <input
            required
            placeholder="Add a title (required)"
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
          />
        </label>

        <div className="clip-presets">
          {COD_TAGS.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  label: draft.label.includes(tag)
                    ? draft.label
                    : draft.label === "Clip"
                      ? tag
                      : `${draft.label} · ${tag}`,
                })
              }
            >
              + {tag}
            </button>
          ))}
        </div>

        <label className="twitch-field">
          <span>Note</span>
          <input
            placeholder="Optional coaching note..."
            value={draft.note ?? ""}
            onChange={(e) => setDraft({ ...draft, note: e.target.value })}
          />
        </label>

        {showPortrait && portraitMode==="fill" && (
          <label className="sampling">Crop position
            <input type="range" min={0} max={100} value={draft.cropX??50}
              onChange={e=>setDraft({...draft,cropX:Number(e.target.value)})}/>
            {draft.cropX??50}%
          </label>
        )}
        <div className="mm-controls">
          <label className="sampling"><input type="checkbox" checked={captions}
            onChange={e=>setCaptions(e.target.checked)}/>Burn label and notes</label>
          <button type="button" disabled={!!busy} onClick={()=>onExport("original")}>Export original MP4</button>
          {showPortrait && <button type="button" disabled={!!busy} onClick={()=>onExport(portraitMode)}>
            Export 1080 × 1920 · {portraitMode==="fit"?"Blurred fit":"Fill crop"}
          </button>}
        </div>
        {busy==="Exporting" ? <div className="scan-progress">
          Rendering MP4 <progress aria-label="Clip render progress" max={100} value={percent}/> {percent}%
        </div> : (busy || msg) && <p role="alert">{busy || msg}</p>}

        <div className="twitch-clip-foot">
          <div className="twitch-foot-left">
            {edit >= 0 && (
              <button type="button" onClick={() => onSave(true)}>
                Remove
              </button>
            )}
            {tab === "ranges" && (
              <button type="button" onClick={() => onSave(false, true)}>
                Keep in reel
              </button>
            )}
          </div>
          <div className="twitch-foot-right">
            <button type="button" onClick={() => setDraft(undefined)}>
              Cancel
            </button>
            <button disabled={!!busy} className="twitch-save-btn">Save</button>
          </div>
        </div>
      </form>
    </div>
  );
}
