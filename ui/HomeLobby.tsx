import { useMemo } from "react";
import type { SavedReviewEntry } from "./library.mts";
import { indexReviews, parseReviewDate } from "./coaching.mts";
import type { Room } from "./room.mts";

export function Lobby({
  entries,
  room,
  myTeam,
  busy,
  onHost,
  onJoin,
  onImport,
  onOpenLibrary,
  onOpenReview,
  onManageSquad,
}: {
  entries: SavedReviewEntry[];
  room: Room;
  myTeam: string;
  busy: boolean;
  onHost: () => void;
  onJoin: () => void;
  onImport: () => void;
  onOpenLibrary: () => void;
  onOpenReview: (entry: SavedReviewEntry) => void;
  onManageSquad: () => void;
}) {
  const recent = useMemo(() => {
    const indexed = indexReviews(entries).filter((s) => s.entry.exists);
    indexed.sort((a, b) => {
      const da = parseReviewDate(a.entry.id) ?? "";
      const db = parseReviewDate(b.entry.id) ?? "";
      return db.localeCompare(da);
    });
    return indexed.slice(0, 3);
  }, [entries]);

  const officialCount = useMemo(
    () => entries.filter((e) => (e.data.matchType ?? "match") === "match").length,
    [entries],
  );
  const scrimCount = useMemo(
    () => entries.filter((e) => e.data.matchType === "scrim").length,
    [entries],
  );

  const squadName = room.team?.name || myTeam.trim() || "No squad selected";
  const roster = room.team?.roster ?? [];

  return (
    <section className="lobby" aria-label="Launch lobby">
      <div className="lobby-inner">
        <div className="lobby-hero">
          <h1>Film Room</h1>
        </div>

        <div className="lobby-grid">
          <article className="lobby-card is-host">
            <div className="lobby-card-head">
              <div className="lobby-icon" aria-hidden="true">▶</div>
              <h2>Host Film Session</h2>
            </div>
            <p>
              Open a recording and sync playback with up to 7 teammates.
            </p>
            <div className="lobby-card-foot">
              <button className="primary" disabled={busy} onClick={onHost}>
                Host Session
              </button>
            </div>
          </article>

          <article className="lobby-card is-join">
            <div className="lobby-card-head">
              <div className="lobby-icon" aria-hidden="true">⇄</div>
              <h2>Join Session</h2>
            </div>
            <p>
              Enter an invite code to watch live or sync locally.
            </p>
            <div className="lobby-card-foot">
              <button className="cyan-btn" disabled={busy} onClick={onJoin}>
                Enter Invite Code
              </button>
            </div>
          </article>

          <article className="lobby-card">
            <div className="lobby-card-head">
              <div className="lobby-icon" aria-hidden="true">＋</div>
              <h2>Solo Breakdown</h2>
            </div>
            <p>
              Import a recording for HUD detection, hills, and trades.
            </p>
            <div className="lobby-card-foot">
              <button disabled={busy} onClick={onImport}>
                Choose video
              </button>
            </div>
          </article>
        </div>

        <div className="lobby-formats">MP4 · WebM · MOV · MKV</div>

        <div className="lobby-bottom">
          <div className="lobby-panel">
            <div className="lobby-panel-head">
              <h3>Recent Tape</h3>
              <button disabled={busy} onClick={onOpenLibrary}>
                Open Library
              </button>
            </div>
            {recent.length === 0 ? (
              <p className="lobby-empty-note">No analyzed VODs yet.</p>
            ) : (
              <div className="lobby-tape-list">
                {recent.map((s) => {
                  const date = parseReviewDate(s.entry.id);
                  const tracked = Object.keys(
                    (s.entry.data as { tracks?: Record<string, unknown> }).tracks ?? {},
                  ).length;
                  return (
                    <button
                      key={s.entry.id}
                      className="lobby-tape-row"
                      disabled={busy}
                      onClick={() => onOpenReview(s.entry)}
                    >
                      <div className="lobby-tape-meta">
                        <b>
                          {s.a} vs {s.b}
                        </b>
                        <span>
                          {s.filename}
                          {date ? ` · ${date}` : ""} · {s.chapters.length} map
                          {s.chapters.length === 1 ? "" : "s"}
                        </span>
                      </div>
                      <span
                        className={`lobby-chip ${s.type === "scrim" ? "is-cyan" : "is-lime"}`}
                      >
                        {s.type === "scrim" ? "Scrim" : "Official"}
                      </span>
                      <span className="lobby-chip">
                        {s.entry.data.fast ? "Quick Scan" : "Standard"}
                      </span>
                      {tracked > 0 && (
                        <span className="lobby-chip is-cyan">Tracked {tracked}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lobby-panel">
            <div className="lobby-panel-head">
              <h3>Active Squad</h3>
              <button disabled={busy} onClick={onManageSquad}>
                Manage Roster
              </button>
            </div>
            <div className="lobby-squad-name">{squadName}</div>
            <div className="lobby-roster">
              {roster.length > 0 ? (
                roster.slice(0, 8).map((p) => (
                  <span key={p} className="lobby-chip">
                    {p}
                  </span>
                ))
              ) : (
                <span className="lobby-chip">No roster saved yet</span>
              )}
            </div>
            <div className="intel-stats">
              <span>
                Official tape: <b>{officialCount}</b> VOD{officialCount === 1 ? "" : "s"}
              </span>
              <span>
                Scrim tape: <b>{scrimCount}</b> VOD{scrimCount === 1 ? "" : "s"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
