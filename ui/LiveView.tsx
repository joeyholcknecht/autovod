import { useEffect, useRef, useState } from "react";
import { Telestrator, type DrawingStroke } from "./Telestrator";
import type { SyncMessage } from "./sync.mts";
import type { Room } from "./room.mts";
import { describe, formatBytes } from "./transfer.mts";

const clock = (s: number) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");

/** Shown to a member who joined without the recording: live stream plus download progress. */
type Drawing = Extract<SyncMessage, { type: "draw" }>;
export function LiveView({
  room: r,
  remote,
  saved,
  onSave,
}: {
  room: Room;
  remote: DrawingStroke[];
  saved: Drawing[];
  onSave: (m: Drawing) => void;
}) {
  const [drawing, setDrawing] = useState(false);
  const [local, setLocal] = useState<DrawingStroke[]>([]);
  const change = (strokes: DrawingStroke[]) => {
    setLocal(strokes);
    r.send({ type: "draw", strokes, t: now() });
  };
  const toggle = () => {
    if (drawing) change([]);
    setDrawing(!drawing);
  };
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.key.toLowerCase() !== "d" ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        document.querySelector(".shade,.sync-modal")
      )
        return;
      toggle();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(
    () => () => {
      if (r.role === "member")
        r.send({ type: "draw", strokes: [], t: r.last?.t ?? 0 });
    },
    [r],
  );
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [, tick] = useState(0);
  useEffect(() => {
    const v = ref.current;
    if (v && v.srcObject !== (r.stream ?? null)) {
      v.srcObject = r.stream ?? null;
      void v.play().catch(() => {});
    }
  });
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, []);
  const d = r.fallback || r.duration();
  const now = () => {
    const l = r.last;
    if (!l) return 0;
    return Math.max(
      0,
      Math.min(d, l.t + (l.playing ? (performance.now() - l.at) / 1000 : 0)),
    );
  };
  const control = (playing: boolean, t = now()) => {
    const state = {
      type: "state" as const,
      playing,
      t: Math.max(0, Math.min(d, t)),
    };
    r.last = { ...state, at: performance.now() };
    r.send(state);
    r.changed();
  };
  const visible = [
    ...remote,
    ...saved
      .filter((m) => Math.abs(m.t - now()) <= 1)
      .flatMap((m) => m.strokes),
  ];
  const m = r.main;
  const item = m?.sha256
    ? r.transfers.list().find((i) => i.dir === "in" && i.sha256 === m.sha256)
    : undefined;
  const playing = !!r.last?.playing;
  const waiting = !r.stream && !(m && !m.stream);
  return (
    <section className="empty live-view">
      <article>
        <small>
          LIVE FROM {r.nameOf("p0").toUpperCase()} &nbsp; / &nbsp;{" "}
          {r.need === "download" ? "DOWNLOADING" : "STREAMING"}
        </small>
        <div className="live-frame">
          <video ref={ref} autoPlay playsInline muted={muted} />
          {visible.length > 0 && (
            <Telestrator active={false} strokes={visible} onChange={() => {}} />
          )}
          {drawing && (
            <Telestrator
              key="editor"
              active
              strokes={local}
              onChange={change}
            />
          )}
          {r.error && !r.stream && <p className="live-wait">{r.error}</p>}
          {!r.error && waiting && (
            <p className="live-wait">Waiting for the organizer's stream…</p>
          )}
          {!r.error && m && !m.stream && (
            <p className="live-wait">
              {r.need === "download"
                ? "The organizer's device cannot stream. The recording opens here when the download finishes."
                : "The organizer's device cannot stream this recording. Leave and choose Download instead."}
            </p>
          )}
        </div>
        <div className="bar">
          <button className="primary" onClick={() => control(!playing)}>
            {playing ? "Pause" : "Play"}
          </button>
          <button onClick={() => control(playing, now() - 10)}>−10s</button>
          <button onClick={() => control(playing, now() + 10)}>+10s</button>
          <code>
            {clock(now())} / {clock(d)}
          </code>
          <button
            disabled={!r.stream}
            className={drawing ? "primary" : ""}
            onClick={toggle}
          >
            D · Draw
          </button>
          {drawing && (
            <button
              disabled={!local.length}
              onClick={() => {
                const m: Drawing = {
                  type: "draw",
                  saved: true,
                  t: now(),
                  strokes: local,
                };
                r.send(m);
                onSave(m);
                setLocal([]);
                setDrawing(false);
              }}
            >
              Save drawing
            </button>
          )}
          <span className="grow" />
          <button onClick={() => setMuted(!muted)}>
            {muted ? "Unmute" : "Mute"}
          </button>
        </div>
        {r.need === "download" && (
          <div className="live-download">
            {item ? (
              <>
                <strong>
                  {item.name} · {formatBytes(item.size)} · {describe(item)}
                </strong>
                <progress max={item.chunks} value={item.next} />
              </>
            ) : (
              <span>
                {r.error ||
                  (m?.size
                    ? `Preparing ${formatBytes(m.size)} download…`
                    : "Waiting for the organizer to verify the recording…")}
              </span>
            )}
          </div>
        )}
        <p>
          Play, pause and skip control the whole room. The stream is compressed
          and follows the organizer's player.{" "}
          {r.need === "download"
            ? "When the download is verified, autovod opens the full-quality file at the same moment."
            : "Choose Download next time for full quality, clips and analysis."}
        </p>
      </article>
    </section>
  );
}
