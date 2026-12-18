import { useEffect, useState } from "react";
import { seriesScore, type Chapter, type SeriesTeams as Teams } from "./series.mts";

export function SeriesTeamsBar({
  chapters,
  teams,
  matchType,
  busy,
  onSave,
  onMatchType,
  onBrief,
  onCsv,
  onCoach,
  onAutoRead,
}: {
  chapters: Chapter[];
  teams?: Teams;
  matchType?: "match" | "scrim";
  busy: boolean;
  onSave: (t?: Teams) => void;
  onMatchType: (m: "match" | "scrim") => void;
  onBrief: () => void;
  onCsv: () => void;
  onCoach: () => void;
  onAutoRead: () => void;
}) {
  const [a, setA] = useState(teams?.a ?? "");
  const [b, setB] = useState(teams?.b ?? "");
  const [focus, setFocus] = useState<"" | "a" | "b">(teams?.focus ?? "");
  const [pA, setPA] = useState<[string, string, string, string]>(
    teams?.playersA ?? ["", "", "", ""],
  );
  const [pB, setPB] = useState<[string, string, string, string]>(
    teams?.playersB ?? ["", "", "", ""],
  );

  useEffect(() => {
    setA(teams?.a ?? "");
    setB(teams?.b ?? "");
    setFocus(teams?.focus ?? "");
    setPA(teams?.playersA ?? ["", "", "", ""]);
    setPB(teams?.playersB ?? ["", "", "", ""]);
  }, [teams]);

  const { winsA, winsB } = seriesScore(chapters);
  const labelA = a.trim() || "Team A";
  const labelB = b.trim() || "Team B";
  const dirty =
    a !== (teams?.a ?? "") ||
    b !== (teams?.b ?? "") ||
    focus !== (teams?.focus ?? "") ||
    pA.some((v, i) => v !== (teams?.playersA?.[i] ?? "")) ||
    pB.some((v, i) => v !== (teams?.playersB?.[i] ?? ""));

  return (
    <form
      className="series-teams"
      onSubmit={(e) => {
        e.preventDefault();
        const ta = a.trim();
        const tb = b.trim();
        const cleanA = pA.map((s) => s.trim()) as [string, string, string, string];
        const cleanB = pB.map((s) => s.trim()) as [string, string, string, string];
        const hasPA = cleanA.some(Boolean);
        const hasPB = cleanB.some(Boolean);
        onSave(
          ta || tb || focus || hasPA || hasPB
            ? {
                a: ta,
                b: tb,
                focus: focus || undefined,
                playersA: hasPA ? cleanA : undefined,
                playersB: hasPB ? cleanB : undefined,
              }
            : undefined,
        );
      }}
    >
      <div className="series-score-line">
        <b>
          {labelA} {winsA} – {winsB} {labelB}
        </b>
        <div className="stage-group">
          <button
            type="button"
            disabled={busy}
            onClick={onAutoRead}
            title="Auto-read team & player names from current HUD frame (Windows OCR)"
          >
            Auto-read
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onMatchType(matchType === "scrim" ? "match" : "scrim")
            }
            title="Toggle Match vs Scrim for library stats"
          >
            {matchType === "scrim" ? "Scrim" : "Match"}
          </button>
          {dirty && (
            <button type="submit" disabled={busy} className="primary">
              Apply
            </button>
          )}
        </div>
      </div>
      <div className="team-edit">
        <input
          aria-label="Team A"
          maxLength={24}
          placeholder="Map 1 Left"
          value={a}
          onChange={(e) => setA(e.target.value)}
        />
        <input
          aria-label="Team B"
          maxLength={24}
          placeholder="Map 1 Right"
          value={b}
          onChange={(e) => setB(e.target.value)}
        />
        <select
          aria-label="Focus team"
          value={focus}
          onChange={(e) => {
            const next = e.target.value as "" | "a" | "b";
            setFocus(next);
            const ta = a.trim();
            const tb = b.trim();
            onSave(
              ta || tb || next
                ? { a: ta, b: tb, focus: next || undefined }
                : undefined,
            );
          }}
        >
          <option value="">Both</option>
          <option value="a">{labelA}</option>
          <option value="b">{labelB}</option>
        </select>
      </div>
      <div className="series-actions">
        <button
          type="button"
          disabled={busy}
          onClick={onCoach}
          title="Optional AI Coach using observed match brief"
        >
          Coach
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onBrief}
          title="Copy structured coaching brief to clipboard"
        >
          Copy brief
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCsv}
          title="Download Hardpoint breakdown CSV"
        >
          CSV
        </button>
      </div>
      <details className="roster-details">
        <summary>Roster names (P1–P4)</summary>
        <div className="roster-grid">
          <div>
            <small>{labelA}</small>
            {[0, 1, 2, 3].map((i) => (
              <input
                key={i}
                maxLength={20}
                placeholder={`P${i + 1}`}
                value={pA[i]}
                onChange={(e) => {
                  const next = [...pA] as [string, string, string, string];
                  next[i] = e.target.value;
                  setPA(next);
                }}
              />
            ))}
          </div>
          <div>
            <small>{labelB}</small>
            {[0, 1, 2, 3].map((i) => (
              <input
                key={i}
                maxLength={20}
                placeholder={`P${i + 5}`}
                value={pB[i]}
                onChange={(e) => {
                  const next = [...pB] as [string, string, string, string];
                  next[i] = e.target.value;
                  setPB(next);
                }}
              />
            ))}
          </div>
        </div>
      </details>
    </form>
  );
}
