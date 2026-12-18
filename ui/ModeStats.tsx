import { useMemo } from "react";
import { analyzeHijack, analyzeSnD } from "./modes.mts";
import type { Cut } from "./reel.mts";
import type { Chapter } from "./series.mts";

const fmtTime = (s: number) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

export function ModeStats({
  chapter,
  ranges,
  replays,
  position,
  jump,
}: {
  chapter: Chapter;
  ranges: Cut[];
  replays: Set<Cut>;
  position: number;
  jump: (t: number) => void;
}) {
  const leftName = chapter.teams?.[0] || "Left";
  const rightName = chapter.teams?.[1] || "Right";

  const snd = useMemo(
    () =>
      chapter.mode === "Search & Destroy"
        ? analyzeSnD(chapter, ranges, replays)
        : undefined,
    [chapter, ranges, replays],
  );

  const hijack = useMemo(
    () =>
      chapter.mode === "Hijack"
        ? analyzeHijack(chapter, ranges, replays)
        : undefined,
    [chapter, ranges, replays],
  );

  if (snd && (snd.rounds.length > 0 || snd.missingRounds.length > 0)) {
    return (
      <div className="hp-analytics">
        <div className="hp-summary">
          <span>
            {snd.finalScore
              ? `Score: ${snd.finalScore[0]} – ${snd.finalScore[1]}`
              : "S&D"}
            {snd.missingRounds.length > 0 && (
              <small> ({snd.missingRounds.length} missed)</small>
            )}
          </span>
          <span>
            {snd.rounds.length} rounds · {Math.round(snd.coverage * 100)}% cov
          </span>
        </div>
        <details className="hp-details">
          <summary>Round breakdown · {snd.rounds.length} rounds</summary>
          <div className="hp-table">
            {snd.rounds.map((r) => {
              const active = position >= r.start && position < r.end;
              return (
                <div
                  key={r.round}
                  className={"hp-row " + (active ? "on-hill" : "")}
                >
                  <div className="hp-row-main">
                    <button
                      type="button"
                      className="hp-jump"
                      onClick={() => jump(r.start)}
                    >
                      <b>R{r.round}</b>
                      <code>{fmtTime(r.start)}</code>
                    </button>
                    <span className="hp-pts">
                      {r.score[0]}–{r.score[1]}
                    </span>
                    <span
                      className={
                        "hp-badge " +
                        (r.winner === "left"
                          ? "hp-left-hold"
                          : r.winner === "right"
                            ? "hp-right-hold"
                            : "hp-unknown")
                      }
                    >
                      {r.winner === "left"
                        ? `Win ${leftName}`
                        : r.winner === "right"
                          ? `Win ${rightName}`
                          : "Uncertain"}
                    </span>
                    <span className="hp-cov">{r.duration}s</span>
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      </div>
    );
  }

  if (hijack && (hijack.totalLeft > 0 || hijack.totalRight > 0)) {
    return (
      <div className="hp-analytics">
        <div className="hp-summary">
          <span>
            Attributed:{" "}
            <b>
              {hijack.totalLeft} – {hijack.totalRight}
            </b>
            {(hijack.uncertainLeft > 0 || hijack.uncertainRight > 0) && (
              <small>
                {" "}
                (+{hijack.uncertainLeft}/+{hijack.uncertainRight} gap)
              </small>
            )}
          </span>
          <span>{Math.round(hijack.coverage * 100)}% cov</span>
        </div>
        {hijack.runs.length > 0 && (
          <details className="hp-details">
            <summary>Scoring runs · {hijack.runs.length}</summary>
            <div className="hp-rot-list">
              {hijack.runs.map((run, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => jump(run.start)}
                  title={`${fmtTime(run.start)} – ${fmtTime(run.end)}`}
                >
                  {run.side === "left" ? leftName : rightName} +{run.points} @{" "}
                  {fmtTime(run.start)}
                </button>
              ))}
            </div>
          </details>
        )}
      </div>
    );
  }

  return null;
}
