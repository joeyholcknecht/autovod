import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import {
  addPoint,
  describeAlign,
  nudge,
  offsetAt,
  resetDrift,
  target,
  type PovAlign,
} from "./align.mts";

export type PovSource = {
  id: string;
  path: string;
  d: number;
  align: PovAlign;
};

export function syncTargetTime(
  masterPos: number,
  offset: number,
  duration: number,
) {
  return Math.max(0, Math.min(duration, masterPos + offset));
}

export function PovTile({
  pov,
  masterPos,
  playing,
  busy,
  onChange,
  onAudio,
  onClock,
  onDrift,
  onRemove,
}: {
  pov: PovSource;
  masterPos: number;
  playing: boolean;
  busy: boolean;
  onChange: (a: PovAlign) => void;
  onAudio: () => void;
  onClock: () => void;
  onDrift: () => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [tools, setTools] = useState(false);
  const a = pov.align;
  const t = target(a, masterPos, pov.d);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // Track clock drift with playback rate instead of repeated seeks.
    const rate = 1 + a.drift;
    if (Math.abs(v.playbackRate - rate) > 1e-6) v.playbackRate = rate;
    if (t === undefined) {
      if (!v.paused) v.pause();
      return;
    }
    if (Math.abs(v.currentTime - t) > (playing ? 0.35 : 0.04))
      v.currentTime = t;
    if (playing && v.paused) void v.play().catch(() => {});
    else if (!playing && !v.paused) v.pause();
  }, [masterPos, playing, t, a.drift, pov.d]);

  const name = pov.path.split(/[\\/]/).pop() ?? pov.path;
  const offset = offsetAt(a, masterPos);
  const shift = (delta: number) => onChange(nudge(a, masterPos, delta));

  return (
    <div className="pov-tile">
      <video ref={ref} controls muted={muted} src={convertFileSrc(pov.path)} />
      {t === undefined && (
        <div className="pov-gap" role="status">
          No footage at this point
          <small>{povHint(a, masterPos, pov.d)}</small>
        </div>
      )}
      <div className="pov-bar">
        <span className="grow" title={pov.path}>
          {name} ({offset >= 0 ? "+" : ""}
          {offset.toFixed(offset % 1 && Math.abs(offset) < 100 ? 3 : 1)}s)
          <em className={"pov-evidence " + (a.confidence ?? a.method)}>
            {" "}
            {describeAlign(a)}
          </em>
        </span>
        <button
          type="button"
          onClick={() => setMuted(!muted)}
          title={muted ? "Unmute this POV" : "Mute this POV"}
        >
          {muted ? "Muted" : "Audio"}
        </button>
        <button
          type="button"
          className={tools ? "primary" : ""}
          onClick={() => setTools(!tools)}
          title="Alignment evidence, manual offset and drift"
        >
          Sync
        </button>
        <button type="button" aria-label="Remove POV" onClick={onRemove}>
          ×
        </button>
      </div>
      {tools && (
        <div className="pov-bar pov-tools">
          <button
            type="button"
            disabled={busy}
            onClick={onAudio}
            title="Match game audio around the current Main position"
          >
            Audio match
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onClock}
            title="Estimate from recording timestamps. Device clocks are not verified"
          >
            Clock
          </button>
          <button
            type="button"
            onClick={() => {
              const v = ref.current;
              if (v)
                onChange(
                  addPoint(a, {
                    at: masterPos,
                    offset: Number((v.currentTime - masterPos).toFixed(3)),
                    method: "manual",
                  }),
                );
            }}
            title="Lock this POV's current frame to the Main video's current frame. Align again at least a minute later to correct drift"
          >
            Align here
          </button>
          <button
            type="button"
            onClick={() => shift(-1 / 60)}
            title="One 60 fps frame earlier"
          >
            −1f
          </button>
          <button
            type="button"
            onClick={() => shift(1 / 60)}
            title="One 60 fps frame later"
          >
            +1f
          </button>
          <button type="button" onClick={() => shift(-0.1)}>
            −0.1s
          </button>
          <button type="button" onClick={() => shift(0.1)}>
            +0.1s
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onDrift}
            title="Measure audio offsets early and late to estimate clock drift"
          >
            Check drift
          </button>
          {!!a.drift && (
            <button
              type="button"
              onClick={() => onChange(resetDrift(a, masterPos))}
            >
              Reset drift
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function povHint(a: PovAlign, master: number, d: number) {
  const t = master + offsetAt(a, master);
  return t < 0
    ? `This POV starts ${(-t).toFixed(1)} s later`
    : `This POV ended ${(t - d).toFixed(1)} s earlier`;
}
