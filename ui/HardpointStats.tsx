import { analyzeRotations } from "./rotations.mts";
import { useMemo } from "react";
import { analyzeHardpoint, type HillOutcome } from "./hardpoint.mts";
import type { Cut } from "./reel.mts";
import type { Chapter } from "./series.mts";

const fmtTime = (s: number) => {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return m + ":" + String(sec).padStart(2, "0");
};

function outcomeText(o: HillOutcome) {
  switch (o) {
    case "left-hold":
      return "Hold L";
    case "right-hold":
      return "Hold R";
    case "split":
      return "Split";
    case "neutral":
      return "Neutral";
    default:
      return "Uncertain";
  }
}

export function HardpointStats({
  chapter,
  ranges,
  replays,
  fast,
  position,
  jump,
}: {
  chapter: Chapter;
  ranges: Cut[];
  replays: Set<Cut>;
  fast?: boolean;
  position: number;
  jump: (t: number) => void;
}) {
  const hp = useMemo(
    () => analyzeHardpoint(chapter, ranges, replays, !!fast),
    [chapter, ranges, replays, fast],
  );

  const transitions = useMemo(
    () => analyzeRotations(chapter, ranges, replays, fast),
    [chapter, ranges, replays, fast],
  );
  if (!hp.hills.length) return null;

  const extraL = hp.boundaryLeft + hp.uncertainLeft;
  const extraR = hp.boundaryRight + hp.uncertainRight;
  const covPct = Math.round(hp.coverage * 100);
  const leftName = chapter.teams?.[0] || "Left";
  const rightName = chapter.teams?.[1] || "Right";
  const focus = chapter.focus;
  const eff = hp.efficiency;

  const rate = (n: number, d: number) =>
    d > 0 ? `${n}/${d} (${Math.round((n / d) * 100)}%)` : "—";

  return (
    <div className="hp-analytics">
      <div className="hp-summary">
        <span>
          {chapter.teams && (
            <small>
              {leftName} vs {rightName} ·{" "}
            </small>
          )}
          <b>
            {hp.totalLeft} – {hp.totalRight}
          </b>
          {(extraL > 0 || extraR > 0) && (
            <small>
              {" "}
              (+{extraL}/+{extraR} unattributed)
            </small>
          )}
        </span>
        <span>
          {covPct}% cov
          {hp.totalContestedSeconds > 0 && (
            <> · {hp.totalContestedSeconds}s contested</>
          )}
          {!hp.fast && hp.totalNeutralSeconds > 0 && (
            <> · {hp.totalNeutralSeconds}s neutral</>
          )}
        </span>
      </div>

      {chapter.hills.length > 1 && (
        <details className="hp-details">
          <summary>Early rotations &amp; spawn control</summary>
          {fast ? <p className="hp-note">Run a standard scan for movement and spawn estimates.</p> : <>
            <p className="hp-note">
              Early means moving near the next hill for three consecutive samples, starting
              at least 5s before activation. Times show the first qualifying sighting in the
              last 15s. A dash means insufficient evidence.
            </p>
            <div className="hp-efficiency">
              {(["left", "right"] as const).map(side => {
                const observed = transitions.filter(h => h[side]);
                const spawns = transitions.flatMap(h => h.events.filter(e => e.side === side));
                return <div key={side}>
                  <b>{side === "left" ? leftName : rightName}</b>
                  {" · Early "}{rate(observed.filter(h => h[side]?.early).length, observed.length)}
                  {" · Near spawns "}{rate(spawns.filter(e => e.near).length, spawns.length)}
                </div>;
              })}
            </div>
            <p className="hp-note">
              Spawn control estimates how often each team reappears within 30% of map width
              of the next hill, from 15s before to 15s after activation. Repeated marker
              appearances can also be HUD changes. Select a sighting to verify it.
            </p>
            <div className="hp-table">
              {transitions.map(h => (
                <div key={h.start} className={"hp-row " + (Math.abs(position-h.start) < 15 ? "on-hill" : "")}>
                  <div className="hp-row-meta">
                    <button type="button" onClick={() => jump(h.start-15)}>
                      <b>{h.rotation ? "R"+h.rotation+" " : ""}{h.label}</b> · {fmtTime(h.start)}
                    </button>
                    {!h.center ? <span className="hp-note">Uncertain hill location or timing</span> :
                      (["left","right"] as const).map(side => {
                        const setup = h[side];
                        return <button type="button" key={side} disabled={!setup}
                          onClick={() => jump(setup?.t ?? h.start-15)}>
                          {side === "left" ? leftName : rightName} · {!setup ? "—" :
                            setup.t === undefined ? "No setup seen" :
                            (setup.early ? "Early " : "Late ") + Math.round(h.start-setup.t)+"s"}
                        </button>;
                      })}
                  </div>
                  {h.center && <div className="hp-row-meta">
                    {h.events.length === 0 && <small>No supported spawn sightings</small>}
                    {h.events.map(e => (
                      <button type="button" key={e.side+e.t} onClick={() => jump(e.t)}
                        title={"Estimated spawn at " + fmtTime(e.t)}>
                        {e.side === "left" ? leftName : rightName} · {e.near ? "Near" : "Far"}
                        {" "}{e.t >= h.start ? "+" : ""}{Math.round(e.t-h.start)}s
                      </button>
                    ))}
                  </div>}
                </div>
              ))}
            </div>
          </>}
        </details>
      )}
      <details className="hp-details">
        <summary>
          Hill breakdown · {hp.hills.length} hills
          {hp.fast ? " (quick scan)" : ""}
        </summary>

        {hp.fast && (
          <p className="hp-note">
            Run a standard scan for holds, breaks and control times. Quick scan points are estimates.
          </p>
        )}

        {(eff.leftFirsts > 0 || eff.rightFirsts > 0) && (
          <div className="hp-efficiency">
            {(!focus || focus === "left") && (
              <div>
                <b>{leftName}</b> · Hold {rate(eff.leftHolds, eff.leftFirsts)} ·
                Break {rate(eff.leftBreaks, eff.rightFirsts)}
                {eff.avgBreakLeft !== undefined && (
                  <> · Avg break {eff.avgBreakLeft.toFixed(1)}s</>
                )}
                {eff.avgCaptureLeft !== undefined && (
                  <> · Avg first point {eff.avgCaptureLeft.toFixed(1)}s</>
                )}
              </div>
            )}
            {(!focus || focus === "right") && (
              <div>
                <b>{rightName}</b> · Hold{" "}
                {rate(eff.rightHolds, eff.rightFirsts)} · Break{" "}
                {rate(eff.rightBreaks, eff.leftFirsts)}
                {eff.avgBreakRight !== undefined && (
                  <> · Avg break {eff.avgBreakRight.toFixed(1)}s</>
                )}
                {eff.avgCaptureRight !== undefined && (
                  <> · Avg first point {eff.avgCaptureRight.toFixed(1)}s</>
                )}
              </div>
            )}
          </div>
        )}

        {!fast && (
          <p className="hp-note">
            Break time runs from the first point to the opponent’s first point.
            Rates include observed breaks and full holds only. Gaps can leave a split untimed.
          </p>
        )}
        <div className="hp-table" role="region" aria-label="Hill score breakdown">
          {hp.hills.map((h) => {
            const active = position >= h.start && position < h.end;
            const firstGap = h.unknownIntervals[0];
            return (
              <div
                key={h.index}
                className={"hp-row " + (active ? "on-hill" : "")}
              >
                <div className="hp-row-main">
                  <button
                    type="button"
                    className="hp-jump"
                    onClick={() => jump(h.start)}
                    title={
                      h.firstReading && h.lastReading
                        ? `${h.firstReading.left}-${h.firstReading.right} → ${h.lastReading.left}-${h.lastReading.right}`
                        : `Seek to ${fmtTime(h.start)}`
                    }
                  >
                    <b>{h.label}</b>
                    <code>{fmtTime(h.start)}</code>
                  </button>
                  <span className="hp-pts">
                    +{h.leftPoints} / +{h.rightPoints}
                  </span>
                  <span className={"hp-badge hp-" + h.outcome}>
                    {outcomeText(h.outcome)}
                  </span>
                  <span className="hp-cov">{Math.round(h.coverage * 100)}%</span>
                </div>

                {(h.firstCaptureTime !== undefined ||
                  h.breakTime !== undefined ||
                  h.contestedStart !== undefined ||
                  h.uncertainLeft > 0 ||
                  h.uncertainRight > 0 ||
                  h.rejectedScores.length > 0 ||
                  firstGap !== undefined) && (
                  <div className="hp-row-meta">
                    {h.firstCaptureTime !== undefined && h.firstCapture && (
                      <button
                        type="button"
                        onClick={() => jump(h.firstCaptureTime!)}
                        title="Seek to first scoring tick"
                      >
                        1st point · {h.firstCapture === "left" ? leftName : rightName}{" "}
                        +{h.timeToCapture ?? 0}s
                      </button>
                    )}
                    {h.breakTime !== undefined && (
                      <button
                        type="button"
                        onClick={() => jump(h.breakTime!)}
                        title="Seek to hill break"
                      >
                        {h.brokenBy === "left" ? leftName : rightName} break · {h.timeToBreak}s ({fmtTime(h.breakTime)})
                      </button>
                    )}
                    {h.holdStreak && h.holdStreak > 1 && (
                      <button type="button" onClick={() => jump(hp.hills[h.index + 1 - h.holdStreak!].start)}
                        title="Seek to the start of this hold streak">
                        {h.holdStreak} straight holds
                      </button>
                    )}
                    {h.rejectedScores.map(t => (
                      <button key={t} type="button" className="hp-warn" onClick={() => jump(t)}>
                        Ignored score · {fmtTime(t)}
                      </button>
                    ))}
                    {h.contestedStart !== undefined && (
                      <button
                        type="button"
                        onClick={() => jump(h.contestedStart!)}
                        title="Seek to contested hill"
                      >
                        {h.contestedSeconds}s contested
                      </button>
                    )}
                    {(h.uncertainLeft > 0 || h.uncertainRight > 0) && (
                      <button
                        type="button"
                        className="hp-warn"
                        onClick={() => jump(firstGap?.a ?? h.start)}
                        title="Points gained across gap or rollback"
                      >
                        +{h.uncertainLeft}/+{h.uncertainRight} gap
                      </button>
                    )}
                    {firstGap && (
                      <button
                        type="button"
                        onClick={() => jump(firstGap.a)}
                        title={firstGap.reason}
                      >
                        {firstGap.reason} {fmtTime(firstGap.a)}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {hp.rotations.length > 0 && (
          <div className="hp-rotations">
            <small>Rotations</small>
            <div className="hp-rot-list">
              {hp.rotations.map((r) => (
                <button
                  key={r.rotation}
                  type="button"
                  onClick={() => jump(r.start)}
                  title={`${Math.round(r.coverage * 100)}% coverage`}
                >
                  <b>R{r.rotation}</b> {r.leftPoints}–{r.rightPoints}
                  {" · "}{focus === "right" ? rightName : leftName}{" "}
                  {new Intl.NumberFormat("en", { signDisplay: "exceptZero" }).format(
                    focus === "right" ? r.rightPoints - r.leftPoints : r.leftPoints - r.rightPoints
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {hp.pointComparisons.length > 0 && (
          <div className="hp-compare">
            <small>Rotation comparison (L – R)</small>
            <div className="hp-cmp-grid">
              {hp.pointComparisons.map((p) => (
                <div key={p.point} className="hp-cmp-row">
                  <b>P{p.point}</b>
                  <div className="hp-cmp-cells">
                    {p.rotations.map((r) => (
                      <button
                        key={r.rotation}
                        type="button"
                        onClick={() => jump(r.start)}
                        title={`Jump to R${r.rotation} P${p.point}`}
                      >
                        R{r.rotation}: {r.leftPoints}–{r.rightPoints}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {hp.boundaryChanges.length > 0 && (
          <div className="hp-boundaries">
            <small>Boundary ticks (unattributed)</small>
            <div className="hp-rot-list">
              {hp.boundaryChanges.map((b, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => jump(b.t)}
                  title={`Score changed between ${fmtTime(b.prevT)} and ${fmtTime(b.t)}`}
                >
                  {hp.hills[b.fromHillIndex]?.label}→
                  {hp.hills[b.toHillIndex]?.label}: {b.left >= 0 ? "+" : ""}
                  {b.left}/{b.right >= 0 ? "+" : ""}
                  {b.right}
                </button>
              ))}
            </div>
          </div>
        )}

        <p className="hp-note">
          Scores follow screen side (Left – Right) for this map. Gaps,
          replays and boundary ticks are kept separate.
        </p>
      </details>
    </div>
  );
}
