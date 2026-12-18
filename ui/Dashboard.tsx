import { useMemo, useState } from "react";
import {
  agreement,
  checkKey,
  coachingMaps,
  confidence,
  drill,
  indexReviews,
  named,
  norm,
  scoreText,
  summarizeCoaching,
  type Assignment,
} from "./coaching.mts";
import {
  buildIntelCsv,
  buildIntelJson,
  buildMapVeto,
  buildMatchupComparisons,
  buildPlayerReportCards,
  buildPracticePriorities,
  findDuplicateReviews,
  formatDateRange,
  getTeamIntel,
  loadIntelStore,
  mergedChecksForTeam,
  resolveOpponentName,
  saveIntelStore,
  updateTeamIntel,
  upsertOpponentAlias,
  type IntelExportPayload,
  type IntelStore,
} from "./intel.mts";
import type { SavedReviewEntry } from "./library.mts";

const stamp = (t: number) =>
  Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const unique = (names: string[]) => [...new Set(names)].sort();
const pct = (r: number | null) => (r == null ? "—" : Math.round(r * 100) + "%");

type DashTab = "overview" | "matchups" | "players" | "veto" | "priorities";

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Dashboard({
  entries,
  current,
  myTeam,
  close,
  open,
}: {
  entries: SavedReviewEntry[];
  current?: string;
  myTeam: string;
  close: () => void;
  open: (entry: SavedReviewEntry, t: number) => void;
}) {
  const sessions = useMemo(() => indexReviews(entries), [entries]);
  const active = sessions.find((s) => s.entry.id === current);
  const names = unique(
    sessions
      .flatMap((s) => [s.a, s.b, ...s.chapters.flatMap((c) => c.teams ?? [])])
      .filter(named),
  );
  const preferred =
    active?.entry.data.seriesTeams?.focus === "b" ? active?.b : active?.a;
  const [team, setTeam] = useState(
    names.find((n) => norm(n) === norm(myTeam)) ||
      (named(preferred) ? preferred! : (names[0] ?? "")),
  );
  const [type, setType] = useState<"match" | "scrim">(active?.type ?? "match");
  const [tab, setTab] = useState<DashTab>("overview");
  const [playerScope, setPlayerScope] = useState<"ours" | "opponent">("ours");
  const [excludeDuplicates, setExcludeDuplicates] = useState(true);
  const [arena, setArena] = useState("");
  const [mode, setMode] = useState("");
  const [opponent, setOpponent] = useState("");
  const [metric, setMetric] = useState("");
  const [compare, setCompare] = useState("");
  const [copied, setCopied] = useState("");
  const [aliasCanonical, setAliasCanonical] = useState("");
  const [aliasValues, setAliasValues] = useState("");
  const [aliasError, setAliasError] = useState("");

  const [storeState, setStoreState] = useState<{
    store: IntelStore;
    warning: string;
  }>(() => {
    const loaded = loadIntelStore();
    let warn = loaded.error ?? "";
    if (loaded.migrated) {
      const saveErr = saveIntelStore(loaded.store);
      if (saveErr) warn = saveErr;
    }
    return { store: loaded.store, warning: warn };
  });

  const store = storeState.store;
  const warning = storeState.warning;
  const teamIntel = getTeamIntel(store, team);
  const manual = teamIntel.associations;
  const aliases = teamIntel.aliases;
  const dates = teamIntel.dates;
  const checks = useMemo(() => mergedChecksForTeam(store, team), [store, team]);

  function commitTeam(updater: (prev: typeof teamIntel) => typeof teamIntel) {
    const next = updateTeamIntel(store, team, updater);
    const saveErr = saveIntelStore(next);
    setStoreState({ store: next, warning: saveErr ?? "" });
    setCopied("");
  }

  function rate(id: string, correct: boolean) {
    commitTeam((prev) => {
      const nextChecks = { ...prev.checks };
      if (nextChecks[id] === correct) delete nextChecks[id];
      else nextChecks[id] = correct;
      return { ...prev, checks: nextChecks };
    });
  }

  function setAssociation(reviewId: string, val: string) {
    commitTeam((prev) => {
      const nextAssoc = { ...prev.associations };
      if (val === "a" || val === "b" || val === "skip")
        nextAssoc[reviewId] = val;
      else delete nextAssoc[reviewId];
      return { ...prev, associations: nextAssoc };
    });
    resetFilters();
  }

  function setReviewDate(reviewId: string, val: string) {
    commitTeam((prev) => {
      const nextDates = { ...prev.dates };
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) nextDates[reviewId] = val;
      else delete nextDates[reviewId];
      return { ...prev, dates: nextDates };
    });
  }

  function addAlias() {
    const res = upsertOpponentAlias(aliases, aliasCanonical, aliasValues);
    if (res.error) {
      setAliasError(res.error);
      return;
    }
    commitTeam((prev) => ({ ...prev, aliases: res.list }));
    setAliasCanonical("");
    setAliasValues("");
    setAliasError("");
    setOpponent("");
  }

  function removeAlias(canonical: string) {
    commitTeam((prev) => ({
      ...prev,
      aliases: prev.aliases.filter((a) => norm(a.canonical) !== norm(canonical)),
    }));
    setOpponent("");
  }

  const pool = useMemo(
    () => sessions.filter((s) => s.type === type),
    [sessions, type],
  );
  const duplicates = useMemo(() => findDuplicateReviews(pool), [pool]);
  const all = useMemo(
    () =>
      coachingMaps(pool, team, manual, {
        resolveOpponent: (raw) => resolveOpponentName(raw, aliases),
        dates,
        excludeIds: excludeDuplicates ? duplicates.duplicateIds : undefined,
      }),
    [pool, team, manual, aliases, dates, excludeDuplicates, duplicates.duplicateIds],
  );
  const maps = useMemo(
    () =>
      all.filter(
        (m) =>
          (!arena || m.arena === arena) &&
          (!mode || mode === m.mode) &&
          (!opponent || opponent === m.opponent),
      ),
    [all, arena, mode, opponent],
  );
  const included = useMemo(
    () => pool.filter((s) => maps.some((m) => m.session === s)),
    [pool, maps],
  );
  const entryById = useMemo(
    () => new Map(entries.map((e) => [e.id, e])),
    [entries],
  );

  const ref =
    included.length > 1 && included.some((s) => s.entry.id === compare)
      ? compare
      : "";
  const metrics = useMemo(
    () =>
      summarizeCoaching(
        ref ? maps.filter((m) => m.session.entry.id === ref) : maps,
      ),
    [maps, ref],
  );
  const baseline = useMemo(
    () =>
      ref ? summarizeCoaching(maps.filter((m) => m.session.entry.id !== ref)) : [],
    [maps, ref],
  );
  const selected = metrics.find((m) => m.label === metric) ?? metrics[0];
  const repeat = metrics.filter((m) => m.weak >= 2 && m.rate < 0.5);
  const matchups = useMemo(() => buildMatchupComparisons(maps), [maps]);
  const playersOurs = useMemo(() => buildPlayerReportCards(maps, "ours"), [maps]);
  const playersOpp = useMemo(
    () => buildPlayerReportCards(maps, "opponent"),
    [maps],
  );
  const veto = useMemo(() => buildMapVeto(maps), [maps]);
  const prioritiesResult = useMemo(
    () => buildPracticePriorities(maps, metrics, drill),
    [maps, metrics],
  );
  const dateRange = useMemo(
    () => formatDateRange(maps.map((m) => m.date)),
    [maps],
  );

  const label = team || "Manual selection";
  const resetFilters = () => {
    setArena("");
    setMode("");
    setOpponent("");
    setCompare("");
    setMetric("");
    setCopied("");
  };
  const filter = (
    name: string,
    value: string,
    options: string[],
    set: (v: string) => void,
  ) => (
    <select
      aria-label={name}
      value={value}
      onChange={(e) => {
        set(e.target.value);
        setCopied("");
      }}
    >
      <option value="">All {name.toLowerCase()}s</option>
      {options.map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );

  function makePayload(): IntelExportPayload {
    return {
      exportedAt: new Date().toISOString(),
      team: label,
      sessionType: type,
      filters: { mode, arena, opponent },
      dateRange,
      vodCount: included.length,
      mapCount: maps.length,
      duplicatesExcluded: excludeDuplicates ? duplicates.duplicateIds.size : 0,
      aliases,
      metrics: metrics.map((m) => ({
        label: m.label,
        rate: m.rate,
        success: m.success,
        total: m.total,
        coverage: confidence(m),
        vods: m.sessions,
      })),
      matchups,
      playersOurs,
      playersOpponent: playersOpp,
      veto,
      priorities: prioritiesResult.priorities,
      prioritiesAbstainedReason: prioritiesResult.abstainedReason,
    };
  }

  function exportJson() {
    const slug = (label.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "team");
    downloadText(
      `autovod-intel-${slug}-${type}.json`,
      buildIntelJson(makePayload()),
      "application/json",
    );
  }

  function exportCsv() {
    const slug = (label.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "team");
    downloadText(
      `autovod-intel-${slug}-${type}.csv`,
      buildIntelCsv(makePayload()),
      "text/csv;charset=utf-8",
    );
  }

  async function copy() {
    const lines = [
      label +
        " · " +
        (type === "match" ? "Matches" : "Scrims") +
        " · " +
        dateRange +
        ([arena, mode, opponent].filter(Boolean).length
          ? " · " + [arena, mode, opponent].filter(Boolean).join(" / ")
          : ""),
      ...included.map(
        (s) => (ref && s.entry.id !== ref ? "Comparison · " : "") + s.filename,
      ),
      ...metrics.map((m) => {
        const b = baseline.find((x) => x.label === m.label);
        return (
          m.label +
          " · " +
          scoreText(m) +
          (b ? " vs " + scoreText(b) : "") +
          " · Detection confidence (sample coverage) " +
          confidence(m) +
          " · Manual agreement " +
          agreement(m, checks)
        );
      }),
      ...repeat.map(
        (m) =>
          m.label +
          " below half in " +
          m.weak +
          "/" +
          m.sessions +
          " VODs. " +
          drill(m.label),
      ),
    ];
    if (selected)
      lines.push(
        "Review · " + selected.label,
        drill(selected.label),
        ...selected.events.slice(0, 10).map(
          (e) =>
            e.source.session.filename +
            " · M" +
            e.source.map +
            " " +
            stamp(e.t) +
            " · " +
            e.detail,
        ),
      );
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied("Copied");
    } catch {
      setCopied("Clipboard unavailable");
    }
  }

  function openLink(sessionId: string, t: number) {
    const entry = entryById.get(sessionId);
    if (entry) open(entry, t);
  }

  const activePlayers = playerScope === "ours" ? playersOurs : playersOpp;

  return (
    <div className="shade">
      <div className="dashboard" role="dialog" aria-label="Coaching dashboard">
        <div className="bar">
          <h2 className="grow">Match Intel</h2>
          <div className="dash-segmented" role="group" aria-label="Session pool">
            <button
              type="button"
              className={type === "match" ? "active" : ""}
              onClick={() => {
                setType("match");
                resetFilters();
              }}
            >
              Official Matches
            </button>
            <button
              type="button"
              className={type === "scrim" ? "active" : ""}
              onClick={() => {
                setType("scrim");
                resetFilters();
              }}
            >
              Scrims
            </button>
          </div>
          <button disabled={!maps.length} onClick={exportCsv}>
            Export CSV
          </button>
          <button disabled={!maps.length} onClick={exportJson}>
            Export JSON
          </button>
          <button disabled={!selected} onClick={copy}>
            {copied || "Copy Brief"}
          </button>
          <button onClick={close}>Close</button>
        </div>

        <div className="dash-filters">
          <select
            value={team}
            aria-label="Coaching team"
            onChange={(e) => {
              setTeam(e.target.value);
              resetFilters();
            }}
          >
            <option value="">Manual selection</option>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <select
            value={type}
            aria-label="Session type"
            onChange={(e) => {
              setType(e.target.value as typeof type);
              resetFilters();
            }}
          >
            <option value="match">Matches</option>
            <option value="scrim">Scrims</option>
          </select>
          {filter("Mode", mode, unique(all.map((m) => m.mode)), setMode)}
          {filter("Map", arena, unique(all.map((m) => m.arena)), setArena)}
          {filter(
            "Opponent",
            opponent,
            unique(all.map((m) => m.opponent)),
            setOpponent,
          )}
        </div>

        <details className="dash-source">
          <summary>
            Review team assignments · {included.length} of {pool.length} VODs in
            view
            {duplicates.duplicateIds.size > 0
              ? ` · ${duplicates.duplicateIds.size} duplicate${duplicates.duplicateIds.size === 1 ? "" : "s"} detected`
              : ""}
          </summary>
          <p>
            Auto matches saved team names. Associations, date overrides,
            opponent aliases and check ratings are saved locally per team
            workspace. Sides follow detected map swaps.
          </p>
          {duplicates.duplicateIds.size > 0 && (
            <label className="sampling">
              <input
                type="checkbox"
                checked={excludeDuplicates}
                onChange={(e) => setExcludeDuplicates(e.target.checked)}
              />
              Exclude {duplicates.duplicateIds.size} duplicate import
              {duplicates.duplicateIds.size === 1 ? "" : "s"} (same file size
              and chapter/score signature)
            </label>
          )}
          {pool.map((s) => {
            const isDup = duplicates.duplicateIds.has(s.entry.id);
            return (
              <div className="dash-assoc-row" key={s.entry.id}>
                <span className="grow" title={s.filename}>
                  {s.filename}
                  {isDup ? " · Duplicate" : ""}
                </span>
                {!s.entry.exists ? (
                  <span>Missing or changed</span>
                ) : s.entry.data.fast ? (
                  <span>Needs standard scan</span>
                ) : (
                  <>
                    <input
                      type="date"
                      aria-label={"Date for " + s.filename}
                      value={dates[s.entry.id] ?? ""}
                      title="Optional match date override"
                      onChange={(e) => setReviewDate(s.entry.id, e.target.value)}
                    />
                    <select
                      aria-label={"Team for " + s.filename}
                      value={manual[s.entry.id] ?? ""}
                      onChange={(e) =>
                        setAssociation(s.entry.id, e.target.value)
                      }
                    >
                      <option value="">
                        Auto ·{" "}
                        {all.some((m) => m.session === s)
                          ? "included"
                          : "unmatched"}
                      </option>
                      <option value="a">A · {s.a}</option>
                      <option value="b">B · {s.b}</option>
                      <option value="skip">Exclude</option>
                    </select>
                  </>
                )}
              </div>
            );
          })}
        </details>

        <details className="dash-source">
          <summary>
            Opponent identities &amp; aliases · {aliases.length} configured
          </summary>
          <p>
            Merge variant opponent names for {label} only (comma-separated
            aliases). Generic names like Team A/B are never merged.
          </p>
          <div className="dash-alias-form">
            <input
              placeholder="Canonical name (e.g. FaZe Vegas)"
              aria-label="Canonical opponent name"
              value={aliasCanonical}
              onChange={(e) => setAliasCanonical(e.target.value)}
            />
            <input
              placeholder="Aliases (e.g. FaZe, ATL FaZe)"
              aria-label="Opponent aliases"
              value={aliasValues}
              onChange={(e) => setAliasValues(e.target.value)}
            />
            <button onClick={addAlias}>Save alias</button>
          </div>
          {aliasError && <span className="intel-warn">{aliasError}</span>}
          {aliases.map((a) => (
            <div className="dash-assoc-row" key={a.canonical}>
              <span className="grow">
                <b>{a.canonical}</b>{" "}
                {a.aliases.length
                  ? "← " + a.aliases.join(", ")
                  : "(no aliases)"}
              </span>
              <button onClick={() => removeAlias(a.canonical)}>Remove</button>
            </div>
          ))}
        </details>

        {warning && <span className="intel-warn">{warning}</span>}

        {!maps.length ? (
          <p>
            {!pool.length
              ? "No analyzed reviews in this category. Import and analyze a VOD or switch session type."
              : "No eligible events. Check team assignments above, clear filters or use a standard scan."}
          </p>
        ) : (
          <>
            <div className="dash-meta-strip">
              <b className="grow">
                {label} · {type === "match" ? "Official Matches" : "Scrims"} ·{" "}
                {included.length} VOD{included.length === 1 ? "" : "s"} ·{" "}
                {maps.length} map{maps.length === 1 ? "" : "s"} · {dateRange}
                {excludeDuplicates && duplicates.duplicateIds.size > 0
                  ? ` · ${duplicates.duplicateIds.size} duplicate excluded`
                  : ""}
              </b>
              {included.length > 1 && tab === "overview" && (
                <select
                  aria-label="Compare recording"
                  value={ref}
                  onChange={(e) => {
                    setCompare(e.target.value);
                    setCopied("");
                  }}
                >
                  <option value="">Combined results</option>
                  {included.map((s) => (
                    <option key={s.entry.id} value={s.entry.id}>
                      {s.filename} vs others
                    </option>
                  ))}
                </select>
              )}
            </div>

            <nav className="dash-tabs" aria-label="Coaching views">
              {(
                [
                  ["overview", "Overview"],
                  ["matchups", `Scouting (${matchups.length})`],
                  ["players", "Roster Cards"],
                  ["veto", `Veto Pool (${veto.length})`],
                  [
                    "priorities",
                    `Practice Focus (${prioritiesResult.priorities.length})`,
                  ],
                ] as [DashTab, string][]
              ).map(([id, text]) => (
                <button
                  key={id}
                  className={tab === id ? "active" : ""}
                  onClick={() => setTab(id)}
                >
                  {text}
                </button>
              ))}
            </nav>

            {tab === "overview" &&
              (!selected ? (
                <p>No eligible metric events in the current filter.</p>
              ) : (
                <>
                  <div className="dash-tip">
                    {ref
                      ? "Selected VOD vs the other filtered recordings. Differences are percentage points."
                      : repeat.length
                        ? repeat.map((m) => (
                            <button
                              key={m.label}
                              onClick={() => setMetric(m.label)}
                            >
                              {m.label} below 50% in {m.weak}/{m.sessions} VODs
                            </button>
                          ))
                        : "A review priority appears when a metric is below half overall and in at least two VODs."}
                  </div>
                  <div className="dash-grid">
                    <div className="dash-metrics">
                      {metrics.map((m) => {
                        const b = baseline.find((x) => x.label === m.label);
                        const diff = b
                          ? Math.round(100 * (m.rate - b.rate))
                          : 0;
                        return (
                          <button
                            key={m.label}
                            aria-pressed={selected === m}
                            onClick={() => {
                              setMetric(m.label);
                              setCopied("");
                            }}
                          >
                            <b>{m.label}</b> {scoreText(m)}
                            <div className="dash-meter">
                              <i style={{ width: 100 * m.rate + "%" }} />
                            </div>
                            <span className="confidence">
                              Detection confidence · {confidence(m)}
                              {b ? " vs " + confidence(b) : ""}
                            </span>
                            <span>
                              {ref
                                ? b
                                  ? "vs " +
                                    scoreText(b) +
                                    " · " +
                                    (diff > 0 ? "+" : "") +
                                    diff +
                                    " pp"
                                  : "No comparison sample"
                                : m.sessions === 1
                                  ? "Single VOD"
                                  : m.sessions + " VODs"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="dash-evidence" key={selected.label + ref}>
                      <b>
                        {selected.label} · {selected.events.length} observations
                      </b>
                      <div className="quality">
                        <b>Detection confidence · {confidence(selected)}</b>
                        <span>
                          {selected.readable}/{selected.expected} readable
                          samples across event windows
                        </span>
                        <span>
                          Manual agreement · {agreement(selected, checks)}
                        </span>
                      </div>
                      <p>{drill(selected.label)}</p>
                      {[
                        selected,
                        ...baseline.filter((m) => m.label === selected.label),
                      ].map((group, i) => (
                        <div key={i}>
                          {ref && (
                            <small>{i ? "Other VODs" : "Selected VOD"}</small>
                          )}
                          {group.events.map((e, j) => (
                            <div className="check-row" key={j}>
                              <button
                                title={e.source.session.filename}
                                onClick={() =>
                                  open(e.source.session.entry, e.t)
                                }
                              >
                                <code>{stamp(e.t)}</code> {e.detail}
                                <span>
                                  M{e.source.map} {e.source.arena} ·{" "}
                                  {e.source.session.filename}
                                </span>
                              </button>
                              <div className="check-actions">
                                <span>{confidence(e)} coverage</span>
                                {[true, false].map((v) => (
                                  <button
                                    key={String(v)}
                                    aria-pressed={checks[checkKey(e)] === v}
                                    onClick={() => rate(checkKey(e), v)}
                                  >
                                    {v ? "Correct" : "Incorrect"}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ))}

            {tab === "matchups" && (
              <div className="intel-grid">
                {matchups.map((m) => (
                  <div className="intel-card" key={m.opponent}>
                    <div className="bar">
                      <b className="grow">
                        {label} vs {m.opponent}
                      </b>
                      <span className={`intel-badge tier-${m.tier.toLowerCase()}`}>
                        {m.tier}
                      </span>
                    </div>
                    <div className="intel-stats">
                      <span>
                        Record: <b>{m.wins}–{m.losses}</b> ({m.decided} decided
                        {m.undecided ? `, ${m.undecided} undecided` : ""})
                      </span>
                      <span>Win rate: {pct(m.winRate)}</span>
                      <span>
                        Sample: {m.vods} VOD{m.vods === 1 ? "" : "s"}, {m.maps}{" "}
                        map{m.maps === 1 ? "" : "s"}
                      </span>
                      <span>Dates: {m.dateRange}</span>
                      <span>
                        Coverage:{" "}
                        {confidence({
                          readable: m.readable,
                          expected: m.expected,
                        })}{" "}
                        ({m.readable}/{m.expected})
                      </span>
                      {m.swappedMaps > 0 && (
                        <span>Side swaps handled: {m.swappedMaps}</span>
                      )}
                      {m.contradictoryMaps > 0 && (
                        <span className="intel-warn">
                          Contradictory score drops: {m.contradictoryMaps}
                        </span>
                      )}
                    </div>
                    <div className="intel-modes">
                      {m.byMode.map((bm) => (
                        <span key={bm.mode}>
                          {bm.mode}: {bm.wins}–{bm.losses} ({bm.decided}/
                          {bm.maps})
                        </span>
                      ))}
                    </div>
                    <div className="intel-links">
                      {m.links.map((lk, i) => (
                        <button
                          key={i}
                          onClick={() => openLink(lk.sessionId, lk.t)}
                        >
                          <code>{stamp(lk.t)}</code> {lk.detail}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tab === "players" && (
              <div className="intel-list">
                <div className="bar">
                  <button
                    aria-pressed={playerScope === "ours"}
                    className={playerScope === "ours" ? "active" : ""}
                    onClick={() => setPlayerScope("ours")}
                  >
                    Our team ({playersOurs.length})
                  </button>
                  <button
                    aria-pressed={playerScope === "opponent"}
                    className={playerScope === "opponent" ? "active" : ""}
                    onClick={() => setPlayerScope("opponent")}
                  >
                    Opponent data ({playersOpp.length})
                  </button>
                </div>
                {!activePlayers.length ? (
                  <p>
                    No roster death/trade observations in this scope. Player
                    report cards require standard scans with v2 roster masks.
                  </p>
                ) : (
                  activePlayers.map((p) => (
                    <div className="intel-card" key={p.key}>
                      <div className="bar">
                        <b className="grow">{p.label}</b>
                        <span
                          className={`intel-badge ${p.uncertainIdentity || p.status === "Low sample" ? "tier-low" : "tier-higher"}`}
                        >
                          {p.status}
                        </span>
                      </div>
                      <div className="intel-stats">
                        <span>
                          Traded: <b>{p.traded}/{p.deaths}</b> (
                          {pct(p.tradeRate)})
                        </span>
                        <span>Untraded: {p.untraded}</span>
                        <span>
                          Sample: {p.vods} VOD{p.vods === 1 ? "" : "s"}, {p.maps}{" "}
                          map{p.maps === 1 ? "" : "s"}
                        </span>
                        <span>Dates: {p.dateRange}</span>
                        <span>
                          Coverage:{" "}
                          {confidence({
                            readable: p.readable,
                            expected: p.expected,
                          })}{" "}
                          ({p.readable}/{p.expected})
                        </span>
                        {p.swappedMaps > 0 && (
                          <span>Side swaps handled: {p.swappedMaps}</span>
                        )}
                      </div>
                      <div className="intel-links">
                        {p.events.slice(0, 8).map((ev, i) => (
                          <button
                            key={i}
                            onClick={() => openLink(ev.sessionId, ev.t)}
                          >
                            <code>{stamp(ev.t)}</code> M{ev.map} {ev.arena} ·{" "}
                            {ev.detail}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === "veto" && (
              <div className="intel-grid">
                {!veto.length ? (
                  <p>No recognized map chapters in the current filter.</p>
                ) : (
                  veto.map((v) => {
                    const displayDecision =
                      v.decision === "Pick"
                        ? "Auto-Pick"
                        : v.decision === "Neutral"
                          ? "Coin-Flip"
                          : v.decision === "Abstain (Low sample)"
                            ? "Insufficient Tape"
                            : v.decision === "Abstain (Low confidence)"
                              ? "Low HUD Coverage"
                              : v.decision;
                    const meterClass =
                      v.decision === "Ban"
                        ? "is-ban"
                        : v.decision === "Neutral"
                          ? "is-neutral"
                          : v.decision.startsWith("Abstain")
                            ? "is-abstain"
                            : "";
                    return (
                      <div className="intel-card" key={v.key}>
                        <div className="bar">
                          <b className="grow">
                            {v.arena} · {v.mode}
                          </b>
                          <span
                            className={`intel-badge ${
                              v.decision === "Pick"
                                ? "veto-pick"
                                : v.decision === "Ban"
                                  ? "veto-ban"
                                  : v.decision.startsWith("Abstain")
                                    ? "tier-insufficient"
                                    : "tier-moderate"
                            }`}
                          >
                            {displayDecision}
                          </span>
                        </div>
                        <div className="intel-record">
                          <strong>
                            {v.wins}–{v.losses}
                          </strong>
                          <span>
                            {pct(v.winRate)} · {v.decided}/{v.played} decided
                          </span>
                        </div>
                        <div className={`intel-meter ${meterClass}`}>
                          <i
                            style={{
                              width:
                                (v.winRate == null ? 0 : Math.round(v.winRate * 100)) +
                                "%",
                            }}
                          />
                        </div>
                        <div className="intel-stats">
                          <span>{v.dateRange}</span>
                          <span>
                            HUD coverage:{" "}
                            {confidence({
                              readable: v.readable,
                              expected: v.expected,
                            })}{" "}
                            ({v.readable}/{v.expected})
                          </span>
                          <span>Confidence: {v.tier}</span>
                        </div>
                        <p>{v.reason}</p>
                        <div className="intel-links">
                          {v.links.map((lk, i) => (
                            <button
                              key={i}
                              onClick={() => openLink(lk.sessionId, lk.t)}
                            >
                              <code>{stamp(lk.t)}</code> {lk.detail}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === "priorities" && (
              <div className="intel-list">
                {prioritiesResult.abstainedReason ? (
                  <div className="dash-tip">
                    {prioritiesResult.abstainedReason}
                  </div>
                ) : (
                  prioritiesResult.priorities.map((pr) => (
                    <div className="intel-card" key={pr.label}>
                      <div className="bar">
                        <b className="grow">
                          #{pr.rank} · {pr.label}
                        </b>
                        <span
                          className={`intel-badge tier-${pr.tier.toLowerCase()}`}
                        >
                          {pr.tier}
                        </span>
                      </div>
                      <div className="intel-stats">
                        <span>
                          Rate: <b>{Math.round(pr.rate * 100)}%</b> (
                          {pr.success}/{pr.total})
                        </span>
                        <span>
                          Weak in {pr.weakVods}/{pr.totalVods} VODs
                        </span>
                        <span>Dates: {pr.dateRange}</span>
                        <span>
                          Coverage:{" "}
                          {confidence({
                            readable: pr.readable,
                            expected: pr.expected,
                          })}{" "}
                          ({pr.readable}/{pr.expected})
                        </span>
                      </div>
                      <p>{pr.drill}</p>
                      <div className="intel-links">
                        {pr.links.map((lk, i) => (
                          <button
                            key={i}
                            onClick={() => openLink(lk.sessionId, lk.t)}
                          >
                            <code>{stamp(lk.t)}</code> M{lk.map} {lk.arena} ·{" "}
                            {lk.detail}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            <p>
              Detection confidence is readable sample coverage. Scrims, matches,
              and opponent data stay separate.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
