import { useMemo, useState } from "react";
import {
  searchLibraryClips,
  summarizeLibrary,
  type LibraryFilter,
  type SavedReviewEntry,
} from "./library.mts";

const fmtTime = (s: number) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

export function LibraryModal({
  entries,
  myTeam,
  onMyTeam,
  onOpen,
  onClose,
}: {
  entries: SavedReviewEntry[];
  myTeam: string;
  onMyTeam: (name: string) => void;
  onOpen: (path: string,id:string,t?:number) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"sessions" | "clips">("sessions");
  const [query, setQuery] = useState("");
  const [matchType, setMatchType] =
    useState<LibraryFilter["matchType"]>("all");
  const [mode, setMode] = useState<LibraryFilter["mode"]>("all");

  const { sessions, aggregates } = useMemo(
    () => summarizeLibrary(entries, { query, matchType, mode }),
    [entries, query, matchType, mode],
  );

  const clips = useMemo(
    () => searchLibraryClips(entries, { query, matchType }),
    [entries, query, matchType],
  );

  return (
    <div className="shade">
      <div className="library-modal" role="dialog" aria-label="Review library">
        <div className="bar">
          <h2>Review library · {entries.length} VODs</h2>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="lib-profile">
          <label>
            My Team
            <input
              aria-label="My Team"
              maxLength={24}
              placeholder="Optional saved team name"
              value={myTeam}
              onChange={(e) => onMyTeam(e.target.value)}
            />
          </label>
          <div className="mm-controls">
            <button
              type="button"
              className={tab === "sessions" ? "mm-active" : ""}
              onClick={() => setTab("sessions")}
            >
              Sessions & Vetoes ({sessions.length})
            </button>
            <button
              type="button"
              className={tab === "clips" ? "mm-active" : ""}
              onClick={() => setTab("clips")}
            >
              Clips ({clips.length})
            </button>
          </div>
        </div>

        <div className="lib-filters">
          <input
            aria-label="Search library"
            placeholder={
              tab === "clips"
                ? "Search clips by label, note, team..."
                : "Filter by map, team, filename..."
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label="Match type"
            value={matchType}
            onChange={(e) =>
              setMatchType(e.target.value as LibraryFilter["matchType"])
            }
          >
            <option value="all">All VODs</option>
            <option value="match">Matches</option>
            <option value="scrim">Scrims</option>
          </select>
          {tab === "sessions" && (
            <select
              aria-label="Game mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as LibraryFilter["mode"])}
            >
              <option value="all">All modes</option>
              <option value="Hardpoint">Hardpoint</option>
              <option value="Search & Destroy">Search & Destroy</option>
              <option value="Hijack">Hijack</option>
            </select>
          )}
        </div>

        {tab === "sessions" ? (
          <>
            {aggregates.length > 0 && (
              <div className="lib-section">
                <small>Map & veto summary (requires Focus Team on VODs)</small>
                <div className="lib-agg-grid">
                  {aggregates.map((a) => {
                    const decided = a.focusWins + a.focusLosses;
                    return (
                      <div key={a.key} className="lib-agg-row">
                        <b>
                          {a.name} ·{" "}
                          {a.mode === "Search & Destroy" ? "S&D" : a.mode}
                        </b>
                        <span>
                          {a.played} played ({a.matches}M / {a.scrims}S)
                        </span>
                        <span>
                          {decided > 0
                            ? `${a.focusWins}–${a.focusLosses} (${Math.round((a.focusWins / decided) * 100)}%)`
                            : "No focus team"}
                        </span>
                        {a.recommendation && (
                          <span
                            className={
                              "hp-badge " +
                              (a.recommendation === "Pick"
                                ? "hp-left-hold"
                                : a.recommendation === "Veto"
                                  ? "hp-unknown"
                                  : "hp-neutral")
                            }
                          >
                            {a.recommendation}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="lib-section lib-sessions">
              <small>Saved reviews ({sessions.length})</small>
              {!sessions.length ? (
                <p>No matching saved reviews yet.</p>
              ) : (
                sessions.map((s) => (
                  <div key={s.id} className="lib-session-row">
                    <div className="grow">
                      <b>{s.filename}</b>
                      <div>
                        {s.teamA} {s.winsA} – {s.winsB} {s.teamB} ·{" "}
                        {s.matchType === "scrim" ? "Scrim" : "Match"} ·{" "}
                        {s.maps.length} maps · {s.clips} clips
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!s.exists}
                      title={
                        s.exists
                          ? "Open this recording"
                          : "File missing or moved from original path"
                      }
                      onClick={() => onOpen(s.path,s.id)}
                    >
                      {s.exists ? "Open" : "Missing"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        ) : (
          <div className="lib-section lib-sessions">
            <small>Matching clips ({clips.length})</small>
            {!clips.length ? (
              <p>No matching clips across saved reviews.</p>
            ) : (
              clips.map((c, i) => (
                <div key={i} className="lib-session-row">
                  <div className="grow">
                    <b>
                      {c.clip.label} · {fmtTime(c.clip.a)} –{" "}
                      {fmtTime(c.clip.b)}
                    </b>
                    <div>
                      {c.filename} · {c.teamA} vs {c.teamB}
                      {c.clip.note ? ` · ${c.clip.note}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!c.exists}
                    onClick={() => onOpen(c.path,c.reviewId,c.clip.a)}
                  >
                    {c.exists ? "Open VOD" : "Missing"}
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
