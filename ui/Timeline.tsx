import { useMemo } from "react";
import { analyzeHardpoint } from "./hardpoint.mts";
import { analyzeSnD } from "./modes.mts";
import type { Cut } from "./reel.mts";
import type { Chapter } from "./series.mts";
import type { SavedDrawing } from "./Telestrator";

const fmtTime = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return (
    (h > 0 ? h + ":" : "") +
    String(m).padStart(2, "0") +
    ":" +
    String(sec).padStart(2, "0")
  );
};

const modeColor = (l: string) =>
  ({
    Broadcast: "#2c3440",
    Uncertain: "#6e5c3e",
    Hardpoint: "#b5ed62",
    Hijack: "#b49df8",
    "Search & Destroy": "#69c7ff",
  })[l] ?? "#66d5bb";

export function Timeline({
  duration,
  position,
  ranges,
  clips,
  drawings,
  chapters,
  replays,
  fast,
  seek,
}: {
  duration: number;
  position: number;
  ranges: Cut[];
  clips: Cut[];
  drawings?: SavedDrawing[];
  chapters: Chapter[];
  replays: Set<Cut>;
  fast?: boolean;
  seek: (t: number) => void;
}) {
  const d = Math.max(1, duration);

  const chapterDetails = useMemo(
    () =>
      chapters.map((ch) => {
        const last = ch.events.at(-1);
        const hp =
          ch.mode === "Hardpoint" && ch.hills.length
            ? analyzeHardpoint(ch, ranges, replays, !!fast)
            : undefined;
        const snd =
          ch.mode === "Search & Destroy"
            ? analyzeSnD(ch, ranges, replays)
            : undefined;
        return { ch, last, hp, snd };
      }),
    [chapters, ranges, replays, fast],
  );

  const pct = (t: number) => `${Math.max(0, Math.min(100, (t / d) * 100))}%`;

  return (
    <div className="nle-timeline">
      <div className="nle-scrubber">
        <div className="nle-scrub-track">
          {ranges.map((c, i) => (
            <i
              key={i}
              style={{
                left: pct(c.a),
                width: `${((c.b - c.a) / d) * 100}%`,
                background: modeColor(c.label),
              }}
            />
          ))}
        </div>
        <input
          aria-label="Seek"
          type="range"
          min="0"
          max={d}
          value={position}
          step=".05"
          onChange={(e) => seek(+e.target.value)}
        />
        <span className="nle-thumb" style={{ left: pct(position) }} />
      </div>

      <div className="nle-tracks">
        <div className="nle-playhead" style={{ left: pct(position) }}>
          <span className="nle-badge-time">{fmtTime(position)}</span>
        </div>

        <div className="nle-row">
          <div className="nle-label">MAPS</div>
          <div className="nle-lane nle-maps-lane">
            {chapterDetails.map(({ ch, last, hp, snd }) => {
              const span = Math.max(1, ch.end - ch.start);
              const interval = (start: number, end: number) => ({
                left: ((start - ch.start) / span) * 100 + "%",
                width: ((Math.min(end, ch.end) - start) / span) * 100 + "%",
              });
              const focus = ch.focus;
              let winBadge: "W" | "L" | undefined;
              if (focus && last && last.left !== last.right) {
                const leftWon = last.left > last.right;
                winBadge =
                  (focus === "left" && leftWon) ||
                  (focus === "right" && !leftWon)
                    ? "W"
                    : "L";
              }
              return (
                <div
                  key={ch.map}
                  className={
                    "nle-map-block " +
                    (position >= ch.start && position < ch.end ? "active-map" : "")
                  }
                  style={{
                    left: pct(ch.start),
                    width: `${(span / d) * 100}%`,
                  }}
                >
                  <button
                    type="button"
                    className="nle-map-head"
                    onClick={() => seek(ch.start)}
                    title={`M${ch.map} ${ch.name ?? ""} (${ch.mode}) @ ${fmtTime(ch.start)}`}
                  >
                    <span
                      className="nle-mnum"
                      style={{ background: modeColor(ch.mode) }}
                    >
                      M{ch.map}
                    </span>
                    <b className="grow">
                      {ch.name ?? ch.mode}
                    </b>
                    {last && (
                      <code>
                        {last.left}–{last.right}
                      </code>
                    )}
                    {winBadge && (
                      <span className={"nle-wl nle-" + winBadge}>
                        {winBadge}
                      </span>
                    )}
                  </button>

                  {hp && (
                    <div className="nle-substrip">
                      {hp.hills.map((h) => {
                        const cls =
                          h.leftPoints > h.rightPoints
                            ? "sub-left"
                            : h.rightPoints > h.leftPoints
                              ? "sub-right"
                              : h.outcome === "unknown"
                                ? "sub-unk"
                                : "sub-even";
                        return (
                          <button
                            key={h.index}
                            type="button"
                            className={"nle-subcell " + cls}
                            style={interval(h.start, h.end)}
                            aria-current={position >= h.start && position < h.end ? 'time' : undefined}
                            onClick={() => seek(h.start)}
                            title={`${h.label}: +${h.leftPoints} / +${h.rightPoints} @ ${fmtTime(h.start)}`}
                          >
                            {h.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {snd && snd.rounds.length > 0 && (
                    <div className="nle-substrip">
                      {snd.rounds.map((r) => {
                        const cls =
                          r.winner === "left"
                            ? "sub-left"
                            : r.winner === "right"
                              ? "sub-right"
                              : "sub-unk";
                        return (
                          <button
                            key={r.round}
                            type="button"
                            className={"nle-subcell " + cls}
                            style={interval(r.start, r.end)}
                            aria-current={position >= r.start && position < r.end ? 'time' : undefined}
                            onClick={() => seek(r.start)}
                            title={`R${r.round} (${r.score[0]}–${r.score[1]}) @ ${fmtTime(r.start)}`}
                          >
                            R{r.round}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="nle-row nle-notes-row">
          <div className="nle-label">REEL & NOTES</div>
          <div className="nle-lane nle-notes-lane">
            {clips.map((c, i) => (
              <button
                key={"c" + i}
                type="button"
                className="nle-clip-pill"
                style={{
                  left: pct(c.a),
                  width: `max(4px, ${((c.b - c.a) / d) * 100}%)`,
                }}
                onClick={() => seek(c.a)}
                title={`${c.label} (${fmtTime(c.a)} – ${fmtTime(c.b)})`}
              />
            ))}
            {drawings?.map((dr, i) => (
              <button
                key={"d" + i}
                type="button"
                className="nle-draw-pin"
                style={{ left: pct(dr.t) }}
                onClick={() => seek(dr.t)}
                title={`Drawing @ ${fmtTime(dr.t)}${dr.note ? ": " + dr.note : ""}`}
              />
            ))}
          </div>
        </div>

        <div className="nle-row nle-ruler-row">
          <div className="nle-label">TIME</div>
          <div className="nle-ruler">
            {[0, 0.25, 0.5, 0.75, 1].map((n) => (
              <code key={n}>{fmtTime(n * d)}</code>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
