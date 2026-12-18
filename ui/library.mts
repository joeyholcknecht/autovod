import type { Correction } from "./hills.mts";
import type { Cut } from "./reel.mts";
import { series, seriesScore, type SeriesTeams } from "./series.mts";

export type SavedReviewData = {
  objectiveVersion?: number;
  edits?: Record<number, Correction>;
  seriesTeams?: SeriesTeams;
  matchType?: "match" | "scrim";
  fast?: boolean;
  ranges: Cut[];
  clips: Cut[];
};

export type SavedReviewEntry = {
  id: string;
  path: string;
  exists: boolean;
  data: SavedReviewData;
};

export type LibraryFilter = {
  query?: string;
  matchType?: "all" | "match" | "scrim";
  mode?: "all" | "Hardpoint" | "Search & Destroy" | "Hijack";
};

export type SessionSummary = {
  id: string;
  path: string;
  filename: string;
  exists: boolean;
  matchType: "match" | "scrim";
  teamA: string;
  teamB: string;
  winsA: number;
  winsB: number;
  clips: number;
  maps: {
    map: number;
    name?: string;
    mode: string;
    start: number;
    score?: [number, number];
    winner?: "a" | "b";
  }[];
};

export type MapAggregate = {
  key: string;
  name: string;
  mode: string;
  played: number;
  finished: number;
  focusWins: number;
  focusLosses: number;
  matches: number;
  scrims: number;
  recommendation?: "Pick" | "Veto" | "Neutral" | "Low sample";
};

export function summarizeLibrary(
  entries: SavedReviewEntry[],
  filter: LibraryFilter = {},
) {
  const q = filter.query?.trim().toLowerCase() ?? "";
  const sessions: SessionSummary[] = [];
  const aggMap = new Map<string, MapAggregate>();

  for (const e of entries) {
    const matchType = e.data.matchType ?? "match";
    if (filter.matchType && filter.matchType !== "all" && matchType !== filter.matchType)
      continue;

    const { chapters } = series(
      e.data.ranges ?? [],
      e.data.edits,
      e.data.seriesTeams,
    );
    const filename = e.path.split(/[\\/]/).pop() || e.path;
    const teamA = e.data.seriesTeams?.a?.trim() || "Left";
    const teamB = e.data.seriesTeams?.b?.trim() || "Right";
    const { winsA, winsB } = seriesScore(chapters);

    const maps = chapters
      .filter((ch) => !filter.mode || filter.mode === "all" || ch.mode === filter.mode)
      .map((ch) => {
        const last = ch.events.at(-1);
        const finished =
          !!last &&
          last.left !== last.right &&
          ((ch.mode === "Hardpoint" && Math.max(last.left, last.right) >= 250) ||
            (ch.mode === "Search & Destroy" &&
              Math.max(last.left, last.right) >= 6) ||
            (ch.mode === "Hijack" && ch.events.length >= 10));
        let winner: "a" | "b" | undefined;
        if (finished && last) {
          const leftWon = last.left > last.right;
          winner = ch.swapped ? (leftWon ? "b" : "a") : leftWon ? "a" : "b";
        }
        return {
          map: ch.map,
          name: ch.name,
          mode: ch.mode,
          start: ch.start,
          score: last ? ([last.left, last.right] as [number, number]) : undefined,
          winner,
        };
      });

    if (q) {
      const hay = [
        filename,
        teamA,
        teamB,
        ...maps.map((m) => (m.name ?? "") + " " + m.mode),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) continue;
    }

    if (filter.mode && filter.mode !== "all" && maps.length === 0) continue;

    sessions.push({
      id: e.id,
      path: e.path,
      filename,
      exists: e.exists,
      matchType,
      teamA,
      teamB,
      winsA,
      winsB,
      clips: e.data.clips?.length ?? 0,
      maps,
    });

    const focus = e.data.seriesTeams?.focus;
    for (const m of maps) {
      if (!m.name) continue;
      const key = `${m.name}|${m.mode}`;
      const agg = aggMap.get(key) ?? {
        key,
        name: m.name,
        mode: m.mode,
        played: 0,
        finished: 0,
        focusWins: 0,
        focusLosses: 0,
        matches: 0,
        scrims: 0,
      };
      agg.played++;
      if (matchType === "scrim") agg.scrims++;
      else agg.matches++;
      if (m.winner) {
        agg.finished++;
        if (focus) {
          if (m.winner === focus) agg.focusWins++;
          else agg.focusLosses++;
        }
      }
      aggMap.set(key, agg);
    }
  }

  const aggregates = [...aggMap.values()]
    .map((agg) => {
      const decided = agg.focusWins + agg.focusLosses;
      let recommendation: MapAggregate["recommendation"];
      if (decided > 0) {
        if (decided < 2) recommendation = "Low sample";
        else {
          const wr = agg.focusWins / decided;
          recommendation = wr >= 0.65 ? "Pick" : wr <= 0.35 ? "Veto" : "Neutral";
        }
      }
      return { ...agg, recommendation };
    })
    .sort((a, b) => b.played - a.played || a.name.localeCompare(b.name));

  return { sessions, aggregates };
}

export type LibraryClipResult = {
  reviewId: string;
  path: string;
  filename: string;
  exists: boolean;
  matchType: "match" | "scrim";
  teamA: string;
  teamB: string;
  clip: Cut;
};

export function searchLibraryClips(
  entries: SavedReviewEntry[],
  filter: LibraryFilter = {},
): LibraryClipResult[] {
  const q = filter.query?.trim().toLowerCase() ?? "";
  const out: LibraryClipResult[] = [];
  for (const e of entries) {
    const matchType = e.data.matchType ?? "match";
    if (
      filter.matchType &&
      filter.matchType !== "all" &&
      matchType !== filter.matchType
    )
      continue;
    const filename = e.path.split(/[\\/]/).pop() || e.path;
    const teamA = e.data.seriesTeams?.a?.trim() || "Left";
    const teamB = e.data.seriesTeams?.b?.trim() || "Right";
    for (const clip of e.data.clips ?? []) {
      if (q) {
        const hay = [filename, teamA, teamB, clip.label, clip.note ?? ""]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push({
        reviewId: e.id,
        path: e.path,
        filename,
        exists: e.exists,
        matchType,
        teamA,
        teamB,
        clip,
      });
    }
  }
  return out;
}
