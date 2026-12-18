import {
  confidence,
  named,
  norm,
  type Assignment,
  type Metric,
  type PlayerDeathObservation,
  type ReviewMap,
  type Session,
} from "./coaching.mts";

export const INTEL_STORAGE_KEY = "autovod.intel.v1";
export const LEGACY_CHECKS_KEY = "autovod.checks";

export type OpponentAlias = {
  canonical: string;
  aliases: string[];
};

export type TeamIntel = {
  associations: Record<string, Assignment>;
  aliases: OpponentAlias[];
  dates: Record<string, string>;
  checks: Record<string, boolean>;
};

export type IntelStore = {
  version: 1;
  migratedLegacyChecks?: boolean;
  teams: Record<string, TeamIntel>;
};

export type EvidenceTier = "Insufficient" | "Low" | "Moderate" | "Higher";

export type DuplicateGroup = {
  primaryId: string;
  duplicateIds: string[];
  reason: string;
};

export type LinkRef = {
  sessionId: string;
  filename: string;
  map: number;
  arena: string;
  mode: string;
  t: number;
  detail: string;
  date?: string;
  swapped?: boolean;
};

export type MatchupSummary = {
  opponent: string;
  vods: number;
  maps: number;
  decided: number;
  wins: number;
  losses: number;
  undecided: number;
  winRate: number | null;
  swappedMaps: number;
  contradictoryMaps: number;
  dateRange: string;
  readable: number;
  expected: number;
  tier: EvidenceTier;
  byMode: {
    mode: string;
    wins: number;
    losses: number;
    decided: number;
    maps: number;
  }[];
  links: LinkRef[];
};

export type PlayerReportCard = {
  key: string;
  label: string;
  perspective: "ours" | "opponent";
  uncertainIdentity: boolean;
  slot?: number;
  deaths: number;
  traded: number;
  untraded: number;
  tradeRate: number | null;
  status: "Low sample" | "Confirmed" | "Uncertain identity";
  vods: number;
  maps: number;
  swappedMaps: number;
  dateRange: string;
  readable: number;
  expected: number;
  tier: EvidenceTier;
  events: (PlayerDeathObservation & LinkRef)[];
};

export type MapVetoDecision =
  | "Pick"
  | "Ban"
  | "Neutral"
  | "Abstain (Low sample)"
  | "Abstain (Low confidence)";

export type MapVetoEntry = {
  key: string;
  arena: string;
  mode: string;
  played: number;
  decided: number;
  wins: number;
  losses: number;
  undecided: number;
  winRate: number | null;
  decision: MapVetoDecision;
  reason: string;
  dateRange: string;
  readable: number;
  expected: number;
  tier: EvidenceTier;
  swappedMaps: number;
  contradictoryMaps: number;
  links: LinkRef[];
};

export type PracticePriority = {
  rank: number;
  label: string;
  rate: number;
  success: number;
  total: number;
  weakVods: number;
  totalVods: number;
  dateRange: string;
  readable: number;
  expected: number;
  tier: EvidenceTier;
  drill: string;
  links: LinkRef[];
};

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function emptyTeamIntel(): TeamIntel {
  return { associations: {}, aliases: [], dates: {}, checks: {} };
}

export function teamScopeKey(team: string): string {
  const k = norm(team);
  return k || "__manual__";
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function sanitizeTeamIntel(raw: unknown): TeamIntel {
  if (!isPlainObject(raw)) return emptyTeamIntel();
  const associations: Record<string, Assignment> = {};
  if (isPlainObject(raw.associations)) {
    for (const [k, v] of Object.entries(raw.associations)) {
      if (v === "a" || v === "b" || v === "skip") associations[k] = v;
    }
  }
  const aliases: OpponentAlias[] = [];
  if (Array.isArray(raw.aliases)) {
    for (const item of raw.aliases) {
      if (!isPlainObject(item) || typeof item.canonical !== "string") continue;
      const canonical = item.canonical.trim().replace(/\s+/g, " ");
      if (!named(canonical)) continue;
      const list = Array.isArray(item.aliases)
        ? [
            ...new Set(
              item.aliases
                .filter((a): a is string => typeof a === "string")
                .map((a) => a.trim().replace(/\s+/g, " "))
                .filter((a) => named(a) && norm(a) !== norm(canonical)),
            ),
          ]
        : [];
      aliases.push({ canonical, aliases: list });
    }
  }
  const dates: Record<string, string> = {};
  if (isPlainObject(raw.dates)) {
    for (const [k, v] of Object.entries(raw.dates)) {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) dates[k] = v;
    }
  }
  const checks: Record<string, boolean> = {};
  if (isPlainObject(raw.checks)) {
    for (const [k, v] of Object.entries(raw.checks)) {
      if (typeof v === "boolean") checks[k] = v;
    }
  }
  return { associations, aliases, dates, checks };
}

export function loadIntelStore(storage?: StorageLike | null): {
  store: IntelStore;
  migrated: boolean;
  error?: string;
} {
  const s =
    storage === undefined
      ? typeof localStorage !== "undefined"
        ? localStorage
        : null
      : storage;
  if (!s) {
    return { store: { version: 1, teams: {} }, migrated: false };
  }
  let store: IntelStore = { version: 1, teams: {} };
  let error: string | undefined;
  try {
    const raw = s.getItem(INTEL_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isPlainObject(parsed) && parsed.version === 1) {
        const teams: Record<string, TeamIntel> = {};
        if (isPlainObject(parsed.teams)) {
          for (const [k, v] of Object.entries(parsed.teams)) {
            teams[k] = sanitizeTeamIntel(v);
          }
        }
        store = {
          version: 1,
          migratedLegacyChecks: !!parsed.migratedLegacyChecks,
          teams,
        };
      }
    }
  } catch {
    error = "Saved competitive intel could not be read; starting fresh.";
  }
  let migrated = false;
  if (!store.migratedLegacyChecks) {
    try {
      const legacyRaw = s.getItem(LEGACY_CHECKS_KEY);
      if (legacyRaw) {
        const parsed: unknown = JSON.parse(legacyRaw);
        if (isPlainObject(parsed)) {
          const checks: Record<string, boolean> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === "boolean") checks[k] = v;
          }
          if (Object.keys(checks).length) {
            store.teams["__legacy__"] = {
              ...emptyTeamIntel(),
              checks,
            };
            migrated = true;
          }
        }
      }
      store.migratedLegacyChecks = true;
    } catch {
      // leave legacy checks untouched
    }
  }
  return { store, migrated, error };
}

export function saveIntelStore(
  store: IntelStore,
  storage?: StorageLike | null,
): string | undefined {
  const s =
    storage === undefined
      ? typeof localStorage !== "undefined"
        ? localStorage
        : null
      : storage;
  if (!s) return undefined;
  try {
    s.setItem(INTEL_STORAGE_KEY, JSON.stringify(store));
    return undefined;
  } catch {
    return "Changes are only available until you close this window.";
  }
}

export function getTeamIntel(store: IntelStore, team: string): TeamIntel {
  const key = teamScopeKey(team);
  const existing = store.teams[key];
  if (existing) return existing;
  return emptyTeamIntel();
}

export function updateTeamIntel(
  store: IntelStore,
  team: string,
  updater: (prev: TeamIntel) => TeamIntel,
): IntelStore {
  const key = teamScopeKey(team);
  const nextTeam = updater(store.teams[key] ?? emptyTeamIntel());
  return {
    ...store,
    teams: {
      ...store.teams,
      [key]: nextTeam,
    },
  };
}

export function mergedChecksForTeam(
  store: IntelStore,
  team: string,
): Record<string, boolean> {
  const legacy = store.teams["__legacy__"]?.checks ?? {};
  const scoped = getTeamIntel(store, team).checks;
  return { ...legacy, ...scoped };
}

export function resolveOpponentName(
  rawName: string,
  aliases: OpponentAlias[],
): string {
  const trimmed = (rawName ?? "").trim().replace(/\s+/g, " ");
  if (!named(trimmed)) return "Unknown opponent";
  const target = norm(trimmed);
  for (const entry of aliases) {
    if (norm(entry.canonical) === target) return entry.canonical;
    if (entry.aliases.some((a) => norm(a) === target)) return entry.canonical;
  }
  return trimmed;
}

export function upsertOpponentAlias(
  list: OpponentAlias[],
  canonicalInput: string,
  aliasesInput: string,
): { list: OpponentAlias[]; error?: string } {
  const canonical = canonicalInput.trim().replace(/\s+/g, " ");
  if (!named(canonical)) {
    return { list, error: "Enter a specific opponent name." };
  }
  const cNorm = norm(canonical);
  const seenAliases = new Set<string>([cNorm]);
  const parsedAliases: string[] = [];
  for (const raw of aliasesInput.split(/[,\n]/)) {
    const cleaned = raw.trim().replace(/\s+/g, " ");
    const key = norm(cleaned);
    if (!named(cleaned) || seenAliases.has(key)) continue;
    seenAliases.add(key);
    parsedAliases.push(cleaned);
  }
  for (const other of list) {
    if (norm(other.canonical) === cNorm) continue;
    const otherNames = new Set([
      norm(other.canonical),
      ...other.aliases.map(norm),
    ]);
    for (const a of parsedAliases) {
      if (otherNames.has(norm(a))) {
        return {
          list,
          error: `Alias "${a}" is already assigned to ${other.canonical}.`,
        };
      }
    }
    if (otherNames.has(cNorm)) {
      return {
        list,
        error: `"${canonical}" is already used by ${other.canonical}.`,
      };
    }
  }
  const idx = list.findIndex((e) => norm(e.canonical) === cNorm);
  const next = [...list];
  if (idx >= 0) next[idx] = { canonical, aliases: parsedAliases };
  else next.push({ canonical, aliases: parsedAliases });
  next.sort((a, b) => a.canonical.localeCompare(b.canonical));
  return { list: next };
}

function parseFileSize(id: string): string | undefined {
  const rest = id.startsWith("v1:") ? id.slice(3) : "";
  const lastColon = rest.lastIndexOf(":");
  if (lastColon <= 0) return undefined;
  const head = rest.slice(0, lastColon);
  const sizeColon = head.lastIndexOf(":");
  if (sizeColon <= 0) return undefined;
  const size = head.slice(sizeColon + 1);
  return /^\d+$/.test(size) ? size : undefined;
}

function sessionFingerprint(s: Session): string {
  const size = parseFileSize(s.entry.id) ?? "unknown";
  const teams = `${norm(s.a)}|${norm(s.b)}`;
  const chSig = s.chapters
    .map((c) => {
      const last = c.events.at(-1);
      const score = last ? `${last.left}-${last.right}` : "na";
      return `${c.map}:${c.mode}:${c.name ?? ""}:${score}`;
    })
    .join("|");
  return `${size}#${teams}#${chSig}`;
}

export function findDuplicateReviews(sessions: Session[]): {
  groups: DuplicateGroup[];
  duplicateIds: Set<string>;
} {
  const byFp = new Map<string, Session[]>();
  for (const s of sessions) {
    if (!s.entry.exists || s.entry.data.fast) continue;
    const fp = sessionFingerprint(s);
    const list = byFp.get(fp) ?? [];
    list.push(s);
    byFp.set(fp, list);
  }
  const groups: DuplicateGroup[] = [];
  const duplicateIds = new Set<string>();
  for (const list of byFp.values()) {
    if (list.length < 2) continue;
    // Prefer entry with manual edits, otherwise first
    const sorted = [...list].sort((a, b) => {
      const editsA = Object.keys(a.entry.data.edits ?? {}).length;
      const editsB = Object.keys(b.entry.data.edits ?? {}).length;
      if (editsB !== editsA) return editsB - editsA;
      return a.filename.localeCompare(b.filename);
    });
    const [primary, ...dups] = sorted;
    for (const d of dups) duplicateIds.add(d.entry.id);
    groups.push({
      primaryId: primary.entry.id,
      duplicateIds: dups.map((d) => d.entry.id),
      reason: "Same file size and chapter/score signature",
    });
  }
  return { groups, duplicateIds };
}

export function formatDateRange(dates: (string | undefined)[]): string {
  const valid = dates
    .filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (!valid.length) return "Undated";
  const first = valid[0];
  const last = valid[valid.length - 1];
  return first === last ? first : `${first} – ${last}`;
}

export function evidenceTier(
  sampleSize: number,
  readable: number,
  expected: number,
): EvidenceTier {
  if (sampleSize < 2) return "Insufficient";
  const cov = expected > 0 ? readable / expected : 0;
  if (cov < 0.5) return "Low";
  if (sampleSize >= 6 && cov >= 0.8) return "Higher";
  return "Moderate";
}

function mapLink(m: ReviewMap, detail: string, t = m.start ?? 0): LinkRef {
  return {
    sessionId: m.session.entry.id,
    filename: m.session.filename,
    map: m.map,
    arena: m.arena,
    mode: m.mode,
    t,
    detail,
    date: m.date,
    swapped: m.swapped,
  };
}

export function buildMatchupComparisons(maps: ReviewMap[]): MatchupSummary[] {
  const byOpp = new Map<string, ReviewMap[]>();
  for (const m of maps) {
    const list = byOpp.get(m.opponent) ?? [];
    list.push(m);
    byOpp.set(m.opponent, list);
  }
  return [...byOpp.entries()]
    .map(([opponent, list]) => {
      const vodIds = new Set(list.map((m) => m.session.entry.id));
      let wins = 0,
        losses = 0,
        undecided = 0,
        swappedMaps = 0,
        contradictoryMaps = 0,
        readable = 0,
        expected = 0;
      const modeMap = new Map<
        string,
        { mode: string; wins: number; losses: number; decided: number; maps: number }
      >();
      const links: LinkRef[] = [];
      for (const m of list) {
        if (m.swapped) swappedMaps++;
        if (m.contradictory) contradictoryMaps++;
        readable += m.coverage?.readable ?? 0;
        expected += m.coverage?.expected ?? 0;
        const mm = modeMap.get(m.mode) ?? {
          mode: m.mode,
          wins: 0,
          losses: 0,
          decided: 0,
          maps: 0,
        };
        mm.maps++;
        if (m.won === true) {
          wins++;
          mm.wins++;
          mm.decided++;
        } else if (m.won === false) {
          losses++;
          mm.losses++;
          mm.decided++;
        } else {
          undecided++;
        }
        modeMap.set(m.mode, mm);
        const outcome =
          m.won === true ? "Win" : m.won === false ? "Loss" : "Undecided";
        const sc = m.score ? ` ${m.score[0]}–${m.score[1]}` : "";
        links.push(
          mapLink(
            m,
            `M${m.map} ${m.arena} (${m.mode}) · ${outcome}${sc}` +
              (m.swapped ? " · Side swap" : "") +
              (m.contradictory ? " · Contradictory scores" : ""),
          ),
        );
      }
      const decided = wins + losses;
      return {
        opponent,
        vods: vodIds.size,
        maps: list.length,
        decided,
        wins,
        losses,
        undecided,
        winRate: decided > 0 ? wins / decided : null,
        swappedMaps,
        contradictoryMaps,
        dateRange: formatDateRange(list.map((m) => m.date)),
        readable,
        expected,
        tier: evidenceTier(decided, readable, expected),
        byMode: [...modeMap.values()].sort((a, b) =>
          a.mode.localeCompare(b.mode),
        ),
        links: links.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.map - b.map),
      };
    })
    .sort((a, b) => b.maps - a.maps || a.opponent.localeCompare(b.opponent));
}

export function buildPlayerReportCards(
  maps: ReviewMap[],
  perspective: "ours" | "opponent",
): PlayerReportCard[] {
  const groups = new Map<
    string,
    {
      label: string;
      uncertainIdentity: boolean;
      slot?: number;
      vods: Set<string>;
      maps: Set<string>;
      swappedMaps: Set<string>;
      dates: (string | undefined)[];
      events: (PlayerDeathObservation & LinkRef)[];
      readable: number;
      expected: number;
      traded: number;
    }
  >();

  for (const m of maps) {
    for (const pe of m.playerEvents ?? []) {
      if (pe.perspective !== perspective) continue;
      const key = pe.uncertainIdentity
        ? `${perspective}:slot:${pe.slot}`
        : `${perspective}:name:${norm(pe.name)}`;
      const label = pe.uncertainIdentity
        ? `Unassigned slot #${pe.slot}`
        : pe.name!;
      const g = groups.get(key) ?? {
        label,
        uncertainIdentity: pe.uncertainIdentity,
        slot: pe.uncertainIdentity ? pe.slot : undefined,
        vods: new Set<string>(),
        maps: new Set<string>(),
        swappedMaps: new Set<string>(),
        dates: [],
        events: [],
        readable: 0,
        expected: 0,
        traded: 0,
      };
      const mapId = `${m.session.entry.id}#${m.map}`;
      g.vods.add(m.session.entry.id);
      g.maps.add(mapId);
      if (m.swapped) g.swappedMaps.add(mapId);
      g.dates.push(m.date);
      g.readable += pe.readable;
      g.expected += pe.expected;
      if (pe.traded) g.traded++;
      g.events.push({
        ...pe,
        ...mapLink(m, pe.detail, pe.t),
      });
      groups.set(key, g);
    }
  }

  return [...groups.entries()]
    .map(([key, g]) => {
      const deaths = g.events.length;
      const untraded = deaths - g.traded;
      const status: PlayerReportCard["status"] = g.uncertainIdentity
        ? "Uncertain identity"
        : deaths < 5
          ? "Low sample"
          : "Confirmed";
      return {
        key,
        label: g.label,
        perspective,
        uncertainIdentity: g.uncertainIdentity,
        slot: g.slot,
        deaths,
        traded: g.traded,
        untraded,
        tradeRate: deaths > 0 ? g.traded / deaths : null,
        status,
        vods: g.vods.size,
        maps: g.maps.size,
        swappedMaps: g.swappedMaps.size,
        dateRange: formatDateRange(g.dates),
        readable: g.readable,
        expected: g.expected,
        tier: evidenceTier(deaths, g.readable, g.expected),
        events: g.events,
      };
    })
    .sort((a, b) => {
      if (a.uncertainIdentity !== b.uncertainIdentity)
        return a.uncertainIdentity ? 1 : -1;
      return b.deaths - a.deaths || a.label.localeCompare(b.label);
    });
}

export function buildMapVeto(maps: ReviewMap[]): MapVetoEntry[] {
  const byKey = new Map<string, ReviewMap[]>();
  for (const m of maps) {
    if (!m.arena || m.arena === "Unknown map") continue;
    const key = `${m.arena}|${m.mode}`;
    const list = byKey.get(key) ?? [];
    list.push(m);
    byKey.set(key, list);
  }
  return [...byKey.entries()]
    .map(([key, list]) => {
      const { arena, mode } = list[0];
      let wins = 0,
        losses = 0,
        undecided = 0,
        swappedMaps = 0,
        contradictoryMaps = 0,
        readable = 0,
        expected = 0;
      const links: LinkRef[] = [];
      for (const m of list) {
        if (m.swapped) swappedMaps++;
        if (m.contradictory) contradictoryMaps++;
        readable += m.coverage?.readable ?? 0;
        expected += m.coverage?.expected ?? 0;
        if (m.won === true) wins++;
        else if (m.won === false) losses++;
        else undecided++;
        const outcome =
          m.won === true ? "Win" : m.won === false ? "Loss" : "Undecided";
        const sc = m.score ? ` ${m.score[0]}–${m.score[1]}` : "";
        links.push(
          mapLink(
            m,
            `${m.opponent} · ${outcome}${sc}` +
              (m.swapped ? " · Side swap" : "") +
              (m.contradictory ? " · Contradictory" : ""),
          ),
        );
      }
      const decided = wins + losses;
      const cov = expected > 0 ? readable / expected : 0;
      const winRate = decided > 0 ? wins / decided : null;
      let decision: MapVetoDecision;
      let reason: string;
      if (decided < 2) {
        decision = "Abstain (Low sample)";
        reason = `Only ${decided} decided map${decided === 1 ? "" : "s"} (minimum 2 required).`;
      } else if (expected > 0 && cov < 0.5) {
        decision = "Abstain (Low confidence)";
        reason = `Evidence coverage is ${Math.round(cov * 100)}% (below 50% threshold).`;
      } else if (winRate! >= 0.65) {
        decision = "Pick";
        reason = `${wins}/${decided} (${Math.round(winRate! * 100)}%) decided maps won.`;
      } else if (winRate! <= 0.35) {
        decision = "Ban";
        reason = `${wins}/${decided} (${Math.round(winRate! * 100)}%) decided maps won.`;
      } else {
        decision = "Neutral";
        reason = `${wins}/${decided} (${Math.round(winRate! * 100)}%) decided maps won.`;
      }
      return {
        key,
        arena,
        mode,
        played: list.length,
        decided,
        wins,
        losses,
        undecided,
        winRate,
        decision,
        reason,
        dateRange: formatDateRange(list.map((m) => m.date)),
        readable,
        expected,
        tier: evidenceTier(decided, readable, expected),
        swappedMaps,
        contradictoryMaps,
        links,
      };
    })
    .sort((a, b) => b.decided - a.decided || b.played - a.played || a.arena.localeCompare(b.arena));
}

export function buildPracticePriorities(
  maps: ReviewMap[],
  metrics: Metric[],
  drillFn: (label: string) => string,
): { priorities: PracticePriority[]; abstainedReason?: string } {
  const uniqueVods = new Set(maps.map((m) => m.session.entry.id));
  if (uniqueVods.size < 2) {
    return {
      priorities: [],
      abstainedReason:
        "Need at least 2 distinct standard-scan VODs in view to rank practice priorities without false precision.",
    };
  }
  const candidates = metrics
    .filter((m) => m.total >= 3 && m.weak >= 2 && m.rate < 0.5)
    .map((m) => {
      const dates = m.events.map((e) => e.source.date);
      const links: LinkRef[] = m.events
        .filter((e) => e.success < e.total)
        .slice(0, 6)
        .map((e) =>
          mapLink(e.source, e.detail, e.t),
        );
      return {
        rank: 0,
        label: m.label,
        rate: m.rate,
        success: m.success,
        total: m.total,
        weakVods: m.weak,
        totalVods: m.sessions,
        dateRange: formatDateRange(dates),
        readable: m.readable,
        expected: m.expected,
        tier: evidenceTier(m.total, m.readable, m.expected),
        drill: drillFn(m.label),
        links,
      };
    })
    .sort((a, b) => b.weakVods - a.weakVods || a.rate - b.rate || b.total - a.total);
  if (!candidates.length) {
    return {
      priorities: [],
      abstainedReason:
        "No metric is below 50% in at least 2 distinct VODs with 3+ observations.",
    };
  }
  return {
    priorities: candidates.map((c, i) => ({ ...c, rank: i + 1 })),
  };
}

export type IntelExportPayload = {
  exportedAt: string;
  team: string;
  sessionType: "match" | "scrim";
  filters: { mode: string; arena: string; opponent: string };
  dateRange: string;
  vodCount: number;
  mapCount: number;
  duplicatesExcluded: number;
  aliases: OpponentAlias[];
  metrics: {
    label: string;
    rate: number;
    success: number;
    total: number;
    coverage: string;
    vods: number;
  }[];
  matchups: MatchupSummary[];
  playersOurs: PlayerReportCard[];
  playersOpponent: PlayerReportCard[];
  veto: MapVetoEntry[];
  priorities: PracticePriority[];
  prioritiesAbstainedReason?: string;
};

export function buildIntelJson(payload: IntelExportPayload): string {
  return JSON.stringify(payload, null, 2);
}

const csvCell = (v: unknown): string => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};

export function buildIntelCsv(payload: IntelExportPayload): string {
  const rows: string[][] = [
    [
      "Section",
      "Team",
      "SessionType",
      "Name",
      "Mode",
      "Numerator",
      "Denominator",
      "Rate",
      "DecisionOrStatus",
      "SampleVODs",
      "DateRange",
      "Coverage",
      "ConfidenceTier",
      "Detail",
    ],
  ];
  for (const m of payload.metrics) {
    rows.push([
      "Metric",
      payload.team,
      payload.sessionType,
      m.label,
      payload.filters.mode || "All",
      String(m.success),
      String(m.total),
      `${Math.round(m.rate * 100)}%`,
      "",
      String(m.vods),
      payload.dateRange,
      m.coverage,
      "",
      "",
    ]);
  }
  for (const x of payload.matchups) {
    rows.push([
      "Matchup",
      payload.team,
      payload.sessionType,
      x.opponent,
      "All",
      String(x.wins),
      String(x.decided),
      x.winRate == null ? "—" : `${Math.round(x.winRate * 100)}%`,
      x.tier,
      String(x.vods),
      x.dateRange,
      confidence({ readable: x.readable, expected: x.expected }),
      x.tier,
      `${x.maps} maps, ${x.swappedMaps} swapped, ${x.contradictoryMaps} contradictory`,
    ]);
  }
  for (const v of payload.veto) {
    rows.push([
      "MapVeto",
      payload.team,
      payload.sessionType,
      v.arena,
      v.mode,
      String(v.wins),
      String(v.decided),
      v.winRate == null ? "—" : `${Math.round(v.winRate * 100)}%`,
      v.decision,
      "",
      v.dateRange,
      confidence({ readable: v.readable, expected: v.expected }),
      v.tier,
      v.reason,
    ]);
  }
  for (const p of [...payload.playersOurs, ...payload.playersOpponent]) {
    rows.push([
      p.perspective === "ours" ? "Player (Ours)" : "Player (Opponent)",
      payload.team,
      payload.sessionType,
      p.label,
      payload.filters.mode || "All",
      String(p.traded),
      String(p.deaths),
      p.tradeRate == null ? "—" : `${Math.round(p.tradeRate * 100)}%`,
      p.status,
      String(p.vods),
      p.dateRange,
      confidence({ readable: p.readable, expected: p.expected }),
      p.tier,
      `Traded ${p.traded}, Untraded ${p.untraded}`,
    ]);
  }
  for (const pr of payload.priorities) {
    rows.push([
      "Priority",
      payload.team,
      payload.sessionType,
      pr.label,
      payload.filters.mode || "All",
      String(pr.success),
      String(pr.total),
      `${Math.round(pr.rate * 100)}%`,
      `Rank ${pr.rank}`,
      `${pr.weakVods}/${pr.totalVods}`,
      pr.dateRange,
      confidence({ readable: pr.readable, expected: pr.expected }),
      pr.tier,
      pr.drill,
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}
