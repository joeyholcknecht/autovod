import { useState } from "react";
import type { Chapter } from "./series.mts";
import { hillLabel, type Correction, type Hill } from "./hills.mts";

export function HillButtons({
  chapter,
  position,
  jump,
}: {
  chapter: Chapter;
  position: number;
  jump: (t: number) => void;
}) {
  const hills = chapter.hills;
  if (!hills.length)
    return <p>No reliable hill clock. Edit this map to add jumps.</p>;
  return (
    <div className="hill-grid">
      {hills.map((h, i) => {
        const active =
          position >= h.t &&
          position < Math.min(hills[i + 1]?.t ?? chapter.end, h.t + 60);
        return (
          <div key={i} className="hill-slot">
            {(!i || h.rotation !== hills[i - 1]?.rotation) && (
              <small>
                {h.rotation ? "Rotation " + h.rotation : "Observed hills"}
              </small>
            )}
            <button
              className={active ? "on-hill" : ""}
              onClick={() => jump(h.t)}
              title={h.votes ? h.votes + " countdown readings" : "Manual jump"}
            >
              <b>{hillLabel(h, i)}</b>
              <code>
                {Math.floor(h.t / 60)}:
                {String(Math.floor(h.t) % 60).padStart(2, "0")}
              </code>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function MapEditor({
  chapter,
  duration,
  position,
  onSave,
  onClose,
  busy,
  error,
}: {
  chapter: Chapter;
  duration: number;
  position: number;
  onSave: (c?: Correction) => void;
  onClose: () => void;
  busy: boolean;
  error: string;
}) {
  const [name, setName] = useState(chapter.name ?? "");
  const [leftTeam, setLeftTeam] = useState(chapter.teams?.[0] ?? "");
  const [rightTeam, setRightTeam] = useState(chapter.teams?.[1] ?? "");
  const [focus, setFocus] = useState<"" | "left" | "right">(
    chapter.focus ?? "",
  );
  const [items, setItems] = useState(chapter.hills);
  const [issue, setIssue] = useState("");
  function change(i: number, v: Partial<Hill>) {
    setItems(items.map((h, j) => (i === j ? { ...h, ...v, votes: 0 } : h)));
  }
  return (
    <div className="shade">
      <form
        className="map-editor"
        onSubmit={(e) => {
          e.preventDefault();
          const hills = [...items].sort((a, b) => a.t - b.t);
          if (
            hills.some((h, i) => h.t >= duration || h.t === hills[i - 1]?.t)
          ) {
            setIssue("Use distinct timestamps within this recording.");
            return;
          }
          const l = leftTeam.trim();
          const r = rightTeam.trim();
          onSave({
            name: name.trim() || undefined,
            teams: l || r ? [l || "Left", r || "Right"] : undefined,
            focus: focus || undefined,
            hills: chapter.mode === "Hardpoint" ? hills : undefined,
          });
        }}
      >
        <h2>Edit map {chapter.map}</h2>
        <label>
          Map name
          <input
            maxLength={48}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="team-edit">
          <label>
            Left team
            <input
              maxLength={24}
              placeholder="Left"
              value={leftTeam}
              onChange={(e) => setLeftTeam(e.target.value)}
            />
          </label>
          <label>
            Right team
            <input
              maxLength={24}
              placeholder="Right"
              value={rightTeam}
              onChange={(e) => setRightTeam(e.target.value)}
            />
          </label>
          <label>
            Focus
            <select
              value={focus}
              onChange={(e) =>
                setFocus(e.target.value as "" | "left" | "right")
              }
            >
              <option value="">Both</option>
              <option value="left">{leftTeam.trim() || "Left"}</option>
              <option value="right">{rightTeam.trim() || "Right"}</option>
            </select>
          </label>
        </div>
        {chapter.mode === "Hardpoint" && (
          <>
            <p>
              Set the point, rotation and start in seconds. “Here” uses the
              paused video position.
            </p>
            <div className="hill-edit">
              <span>Point</span>
              <span>Rotation</span>
              <span>Seconds</span>
            </div>
            {items.map((h, i) => (
              <div key={i} className="hill-edit">
                <select
                  aria-label="Point"
                  value={h.point ?? 0}
                  onChange={(e) =>
                    change(i, { point: +e.target.value || undefined })
                  }
                >
                  <option value={0}>—</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={n}>
                      P{n}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Rotation"
                  type="number"
                  min={1}
                  max={99}
                  value={h.rotation ?? ""}
                  onChange={(e) =>
                    change(i, { rotation: +e.target.value || undefined })
                  }
                />
                <input
                  aria-label="Seconds"
                  type="number"
                  required
                  min={0}
                  max={duration}
                  step="any"
                  value={isNaN(h.t) ? "" : h.t}
                  onChange={(e) => change(i, { t: e.target.valueAsNumber })}
                />
                <button
                  type="button"
                  onClick={() => change(i, { t: position })}
                >
                  Here
                </button>
                <button
                  type="button"
                  aria-label="Remove jump"
                  onClick={() => setItems(items.filter((_, j) => i !== j))}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setItems([...items, { t: position, votes: 0 }])}
            >
              ＋ Add at playhead
            </button>
          </>
        )}
        <p role="alert">{issue || error}</p>
        <div className="bar">
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button type="button" disabled={busy} onClick={() => onSave()}>
            Restore detection
          </button>
          <button disabled={busy} className="primary">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
