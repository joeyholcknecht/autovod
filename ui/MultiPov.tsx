import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

export type PovSource = {
  id: string;
  path: string;
  d: number;
  offset: number;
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
  onAlign,
  onRemove,
}: {
  pov: PovSource;
  masterPos: number;
  playing: boolean;
  onAlign: (offset: number) => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const target = syncTargetTime(masterPos, pov.offset, pov.d);
    if (Math.abs(v.currentTime - target) > 0.35) {
      v.currentTime = target;
    }
    if (playing && v.paused && target < pov.d) {
      void v.play().catch(() => {});
    } else if (!playing && !v.paused) {
      v.pause();
    }
  }, [masterPos, playing, pov.offset, pov.d]);

  const name = pov.path.split(/[\\/]/).pop() ?? pov.path;

  return (
    <div className="pov-tile">
      <video
        ref={ref}
        controls
        muted={muted}
        src={convertFileSrc(pov.path)}
      />
      <div className="pov-bar">
        <span className="grow" title={pov.path}>
          {name} ({pov.offset >= 0 ? "+" : ""}
          {pov.offset.toFixed(1)}s)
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
          onClick={() => {
            const v = ref.current;
            if (v) onAlign(Number((v.currentTime - masterPos).toFixed(2)));
          }}
          title="Lock this POV's current frame to the Main video's current frame"
        >
          Align
        </button>
        <button type="button" aria-label="Remove POV" onClick={onRemove}>
          ×
        </button>
      </div>
    </div>
  );
}
