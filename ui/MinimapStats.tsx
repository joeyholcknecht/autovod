import { useMapBackground } from "./MapBackground";
import { useMemo, useState } from "react";
import { buildHeatmap } from "./minimap.mts";
import type { Cut } from "./reel.mts";
import type { Chapter } from "./series.mts";

const fmtTime = (s: number) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

export function MinimapStats({
  chapter,
  ranges,
  replays,
  sourcePath,
  position,
  jump,
}: {
  chapter: Chapter;
  ranges: Cut[];
  replays: Set<Cut>;
  sourcePath?: string;
  position: number;
  jump: (t: number) => void;
}) {
  const [side, setSide] = useState<"both" | "left" | "right">("both");
  const [scope, setScope] = useState<"map" | "hill">("map");
  const [phase, setPhase] = useState<"all" | "early15" | "holding" | "breaking">(
    "all",
  );
  const [showHeat, setShowHeat] = useState(true);
  const [showDeaths, setShowDeaths] = useState(true);
  const [expanded,setExpanded]=useState(false);
  const bg=useMapBackground(sourcePath,chapter,expanded);
  const activeHill = useMemo(() => {
    if (scope !== "hill" || !chapter.hills.length) return undefined;
    const idx = chapter.hills.findIndex(
      (h, i) =>
        position >= h.t &&
        position < (chapter.hills[i + 1]?.t ?? chapter.end),
    );
    if (idx < 0) return undefined;
    const h = chapter.hills[idx];
    return [h.t, chapter.hills[idx + 1]?.t ?? chapter.end] as [number, number];
  }, [scope, chapter, position]);

  const data = useMemo(
    () =>
      buildHeatmap(chapter, ranges, replays, position, {
        window: activeHill,
        phase,
        side,
      }),
    [chapter, ranges, replays, position, activeHill, phase, side],
  );

  if (data.leftMarkers === 0 && data.rightMarkers === 0) return null;

  const leftName = chapter.teams?.[0] || "Left";
  const rightName = chapter.teams?.[1] || "Right";
  const visibleFlips = data.flips.filter(
    (f) => side === "both" || f.side === side,
  );

  return (
    <details
      className="hp-details"
      onToggle={e=>setExpanded(e.currentTarget.open)}
    >
      <summary>
        Minimap positioning · {Math.max(data.leftFrames, data.rightFrames)}{" "}
        frames
        {data.flips.length > 0 && ` · ${data.flips.length} flips`}
      </summary>

      <div className="mm-controls">
        {(["both", "left", "right"] as const).map((s) => (
          <button
            key={s}
            type="button"
            className={side === s ? "mm-active" : ""}
            onClick={() => setSide(s)}
          >
            {s === "both" ? "Both" : s === "left" ? leftName : rightName}
          </button>
        ))}
        {chapter.hills.length > 0 && (
          <>
            <button
              type="button"
              className={scope === "hill" ? "mm-active" : ""}
              onClick={() => setScope(scope === "map" ? "hill" : "map")}
            >
              {scope === "hill" ? "Current hill" : "Full map"}
            </button>
            <select
              aria-label="Hill phase filter"
              className="mm-phase"
              value={phase}
              onChange={(e) =>
                setPhase(
                  e.target.value as "all" | "early15" | "holding" | "breaking",
                )
              }
            >
              <option value="all">All times</option>
              <option value="early15">First 15s</option>
              <option value="holding">Holding</option>
              <option value="breaking">Breaking</option>
            </select>
          </>
        )}
        <button
          type="button"
          className={showHeat ? "mm-active" : ""}
          onClick={() => setShowHeat(!showHeat)}
        >
          Heat
        </button>
        {data.deaths.length > 0 && (
          <button
            type="button"
            className={showDeaths ? "mm-active" : ""}
            onClick={() => setShowDeaths(!showDeaths)}
          >
            Deaths ({data.deaths.length})
          </button>
        )}
        {bg.toggle}
        {sourcePath && (
          <button
            type="button"
            onClick={() =>
              bg.refresh(
                position >= chapter.start && position < chapter.end
                  ? position
                  : (chapter.events[0]?.t ?? chapter.start + 5),
              )
            }
            title="Capture minimap background from current frame"
          >
            Map bg
          </button>
        )}
      </div>

      <div
        className="mm-canvas"
        aria-label="Minimap positioning heatmap"
        style={bg.style}
      >
        <div className="mm-guides" aria-hidden="true">
          <span>TOP</span>
          <span>MID</span>
          <span>BOT</span>
        </div>
        {data.cells.map((c, i) => {
          const val =
            side === "left"
              ? c.leftCount
              : side === "right"
                ? c.rightCount
                : c.leftCount + c.rightCount;
          const alpha =
            showHeat && val > 0
              ? Math.min(0.62, 0.12 + (val / data.maxCount) * 0.5)
              : 0;
          const bg =
            val === 0
              ? "transparent"
              : side === "right" ||
                  (side === "both" && c.rightCount > c.leftCount)
                ? `rgba(105, 199, 255, ${alpha.toFixed(2)})`
                : `rgba(181, 237, 98, ${alpha.toFixed(2)})`;
          return (
            <button
              key={i}
              type="button"
              disabled={c.seekT===undefined}
              style={{ background: bg }}
              title={
                c.seekT !== undefined
                  ? `L:${c.leftCount} R:${c.rightCount} · Click to seek`
                  : undefined
              }
              onClick={() => c.seekT !== undefined && jump(c.seekT)}
            />
          );
        })}
        {showDeaths &&
          data.deaths
            .filter((d) => side === "both" || d.side === side)
            .map((d, i) => (
              <button
                key={"d" + i}
                type="button"
                className={
                  "mm-death " + (d.traded ? "mm-traded" : "mm-untraded")
                }
                style={{ left: d.x + "%", top: d.y + "%" }}
                title={`${d.side === "left" ? leftName : rightName} ${d.traded ? "traded" : "untraded"} @ ${fmtTime(d.t)}`}
                onClick={() => jump(Math.max(0, d.t - 2))}
              >
                ×
              </button>
            ))}
        {data.live && (
          <>
            {(side === "both" || side === "left") &&
              data.live.left.map(([x, y], i) => (
                <span
                  key={"l" + i}
                  className="mm-dot mm-left"
                  style={{ left: x + "%", top: y + "%" }}
                />
              ))}
            {(side === "both" || side === "right") &&
              data.live.right.map(([x, y], i) => (
                <span
                  key={"r" + i}
                  className="mm-dot mm-right"
                  style={{ left: x + "%", top: y + "%" }}
                />
              ))}
          </>
        )}
      </div>

      <div className="mm-legend">
        <span>
          <i className="mm-swatch mm-left" /> {leftName}
        </span>
        <span>
          <i className="mm-swatch mm-right" /> {rightName}
        </span>
        <span>Click cell to seek</span>
      </div>

      <div className="mm-meta">
        {data.leftProfile ? (
          <div>
            <b>{leftName}</b> · {data.leftProfile.style} · Top{" "}
            {data.leftProfile.topPct}% / Mid {data.leftProfile.midPct}% / Bot{" "}
            {data.leftProfile.botPct}% ({data.leftProfile.westPct}% W /{" "}
            {data.leftProfile.eastPct}% E)
          </div>
        ) : (
          <div>{leftName}: white/gray markers not tracked</div>
        )}
        {data.rightProfile ? (
          <div>
            <b>{rightName}</b> · {data.rightProfile.style} · Top{" "}
            {data.rightProfile.topPct}% / Mid {data.rightProfile.midPct}% / Bot{" "}
            {data.rightProfile.botPct}% ({data.rightProfile.westPct}% W /{" "}
            {data.rightProfile.eastPct}% E)
          </div>
        ) : (
          <div>{rightName}: white/gray markers not tracked</div>
        )}
      </div>

      {visibleFlips.length > 0 && (
        <div className="hp-boundaries">
          <small>Detected spawn / lane flips</small>
          <div className="hp-rot-list">
            {visibleFlips.map((f, i) => (
              <button
                key={i}
                type="button"
                onClick={() => jump(f.t)}
                title={`Seek to ${fmtTime(f.t)}`}
              >
                {f.side === "left" ? leftName : rightName}:{" "}
                {f.from === "West" || f.from === "East"
                  ? `Spawn ${f.from}→${f.to}`
                  : `Lane ${f.from}→${f.to}`}{" "}
                @ {fmtTime(f.t)}
                {f.hillLabel ? ` (${f.hillLabel})` : ""}
              </button>
            ))}
          </div>
        </div>
      )}
    </details>
  );
}
