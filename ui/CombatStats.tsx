import { useMemo } from "react";
import { analyzeCombat, DEFAULT_TRADE_WINDOW } from "./combat.mts";
import type { Cut } from "./reel.mts";
import type { Chapter } from "./series.mts";

const fmtTime = (s: number) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

export function CombatStats({
  chapter,
  ranges,
  replays,
  jump,
  onQueue,
}: {
  chapter: Chapter;
  ranges: Cut[];
  replays: Set<Cut>;
  jump: (t: number) => void;
  onQueue?: (items: { a: number; b: number; label: string }[]) => void;
}) {
  const combat = useMemo(
    () => analyzeCombat(chapter, ranges, replays),
    [chapter, ranges, replays],
  );

  if (combat.sampledFrames < 2 || (!combat.deathsL && !combat.deathsR)) {
    return null;
  }

  const leftName = chapter.teams?.[0] || "Left";
  const rightName = chapter.teams?.[1] || "Right";
  const focus = chapter.focus;
  const playerLabel = (side: "left" | "right", slot: number) => {
    const custom =
      side === "left"
        ? chapter.players?.[0]?.[slot - 1]
        : chapter.players?.[1]?.[slot - 1];
    return custom?.trim() || `P${slot}`;
  };
  const pct = (n: number, d: number) =>
    d > 0 ? `${n}/${d} (${Math.round((n / d) * 100)}%)` : "0/0";
  const untraded = combat.events.filter(
    (e) => !e.traded && (!focus || e.side === focus),
  );

  return (
    <details className="hp-details">
      <summary>
        Trades & wipes · {combat.deathsL + combat.deathsR} deaths
      </summary>

      <div className="hp-efficiency">
        {(!focus || focus === "left") && (
          <div>
            <b>{leftName}</b> · {combat.deathsL} deaths · Traded{" "}
            {pct(combat.tradedL, combat.deathsL)} · {combat.untradedL} untraded
          </div>
        )}
        {(!focus || focus === "right") && (
          <div>
            <b>{rightName}</b> · {combat.deathsR} deaths · Traded{" "}
            {pct(combat.tradedR, combat.deathsR)} · {combat.untradedR} untraded
          </div>
        )}
      </div>

      <div className="hp-boundaries">
        <small>By player slot</small>
        <div className="player-combat-grid">
          {(!focus || focus === "left") &&
            combat.playersL
              .filter((p) => p.deaths > 0)
              .map((p) => (
                <div key={"pl" + p.slot} className="pc-row">
                  <span>
                    {leftName} · <b>{playerLabel("left", p.slot)}</b>
                  </span>
                  <span>
                    {p.deaths}D · {p.traded}T / {p.untraded}U
                  </span>
                </div>
              ))}
          {(!focus || focus === "right") &&
            combat.playersR
              .filter((p) => p.deaths > 0)
              .map((p) => (
                <div key={"pr" + p.slot} className="pc-row">
                  <span>
                    {rightName} · <b>{playerLabel("right", p.slot)}</b>
                  </span>
                  <span>
                    {p.deaths}D · {p.traded}T / {p.untraded}U
                  </span>
                </div>
              ))}
        </div>
      </div>

      {(combat.wipesL.length > 0 || combat.wipesR.length > 0) && (
        <div className="hp-boundaries">
          <small>Team wipes (4 dead)</small>
          <div className="hp-rot-list">
            {combat.wipesL.map((t, i) => (
              <button key={"wl" + i} type="button" onClick={() => jump(t)}>
                {leftName} wiped @ {fmtTime(t)}
              </button>
            ))}
            {combat.wipesR.map((t, i) => (
              <button key={"wr" + i} type="button" onClick={() => jump(t)}>
                {rightName} wiped @ {fmtTime(t)}
              </button>
            ))}
          </div>
        </div>
      )}

      {untraded.length > 0 && (
        <div className="hp-boundaries">
          <div className="series-score-line">
            <small>Untraded deaths ({DEFAULT_TRADE_WINDOW}s window)</small>
            {onQueue && (
              <button
                type="button"
                onClick={() =>
                  onQueue(
                    untraded.map((e) => ({
                      a: Math.max(0, e.t - 4),
                      b: e.t + 2,
                      label: `${e.side === "left" ? leftName : rightName} ${playerLabel(e.side, e.slot)} untraded`,
                    })),
                  )
                }
                title="Add untraded deaths (-4s to +2s) to Reel"
              >
                + Reel ({untraded.length})
              </button>
            )}
          </div>
          <div className="hp-rot-list">
            {untraded.slice(0, 16).map((e, i) => (
              <button
                key={i}
                type="button"
                onClick={() => jump(Math.max(0, e.t - 2))}
                title="Seek 2s before death"
              >
                {e.side === "left" ? leftName : rightName}{" "}
                {playerLabel(e.side, e.slot)} @ {fmtTime(e.t)}
              </button>
            ))}
          </div>
        </div>
      )}
    </details>
  );
}
