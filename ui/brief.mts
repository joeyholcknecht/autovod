import { analyzeCombat } from "./combat.mts";
import { analyzeHardpoint } from "./hardpoint.mts";
import { buildHeatmap } from "./minimap.mts";
import { analyzeHijack, analyzeSnD } from "./modes.mts";
import type { Cut } from "./reel.mts";
import { seriesScore, type Chapter, type SeriesTeams } from "./series.mts";

const fmtTime = (s: number) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

export function buildCoachingBrief(
  chapters: Chapter[],
  ranges: Cut[],
  replays: Set<Cut>,
  seriesTeams?: SeriesTeams,
  matchType?: "match" | "scrim",
  fast = false,
): string {
  if (!chapters.length) return "No analyzed map chapters.";
  const lines: string[] = [];
  const labelA = seriesTeams?.a?.trim() || "Team A";
  const labelB = seriesTeams?.b?.trim() || "Team B";
  const { winsA, winsB } = seriesScore(chapters);
  lines.push(
    `autovod COACHING BRIEF (${matchType === "scrim" ? "Scrim" : "Match"})`,
    `Series: ${labelA} ${winsA} – ${winsB} ${labelB}`,
    "",
  );

  for (const ch of chapters) {
    const leftName = ch.teams?.[0] || "Left";
    const rightName = ch.teams?.[1] || "Right";
    lines.push(
      `Map ${ch.map}: ${ch.name ?? "Unknown"} (${ch.mode}) @ ${fmtTime(ch.start)}`,
    );

    if (ch.mode === "Hardpoint") {
      const hp = analyzeHardpoint(ch, ranges, replays, fast);
      lines.push(
        `  Score attributed (${leftName} – ${rightName}): ${hp.totalLeft} – ${hp.totalRight} (${Math.round(hp.coverage * 100)}% cov, ${fast ? "quick estimate" : hp.totalContestedSeconds + "s contested"})`,
      );
      for (const h of hp.hills) {
        if (h.breakTime !== undefined)
          lines.push(`  ${h.label} @ ${fmtTime(h.breakTime)} · ${h.brokenBy === "left" ? leftName : rightName} broke after ${h.timeToBreak}s from first point`);
      }
      const eff = hp.efficiency;
      if (eff.leftFirsts > 0 || eff.rightFirsts > 0) {
        const rate = (n: number, d: number) =>
          d > 0 ? `${n}/${d} (${Math.round((n / d) * 100)}%)` : "—";
        lines.push(
          `  ${leftName}: Hold ${rate(eff.leftHolds, eff.leftFirsts)}, Break ${rate(eff.leftBreaks, eff.rightFirsts)}${eff.avgCaptureLeft !== undefined ? `, Avg first point ${eff.avgCaptureLeft.toFixed(1)}s` : ""}`,
        );
        lines.push(
          `  ${rightName}: Hold ${rate(eff.rightHolds, eff.rightFirsts)}, Break ${rate(eff.rightBreaks, eff.leftFirsts)}${eff.avgCaptureRight !== undefined ? `, Avg first point ${eff.avgCaptureRight.toFixed(1)}s` : ""}`,
        );
      }
    } else if (ch.mode === "Search & Destroy") {
      const snd = analyzeSnD(ch, ranges, replays);
      if (snd.finalScore) {
        lines.push(
          `  S&D (${leftName} – ${rightName}): ${snd.finalScore[0]} – ${snd.finalScore[1]} (${snd.rounds.length} rounds observed)`,
        );
      }
    } else if (ch.mode === "Hijack") {
      const hij = analyzeHijack(ch, ranges, replays);
      lines.push(
        `  Hijack attributed (${leftName} – ${rightName}): ${hij.totalLeft} – ${hij.totalRight} (${Math.round(hij.coverage * 100)}% cov)`,
      );
    }

    const combat = analyzeCombat(ch, ranges, replays);
    if (combat.deathsL > 0 || combat.deathsR > 0) {
      const pct = (n: number, d: number) =>
        d > 0 ? `${n}/${d} (${Math.round((n / d) * 100)}%)` : "0/0";
      lines.push(
        `  Trades: ${leftName} ${pct(combat.tradedL, combat.deathsL)}, ${rightName} ${pct(combat.tradedR, combat.deathsR)}`,
      );
    }

    const hm = buildHeatmap(ch, ranges, replays);
    if (hm.leftProfile) {
      lines.push(
        `  Minimap (${leftName}): ${hm.leftProfile.style} · Top ${hm.leftProfile.topPct}% / Mid ${hm.leftProfile.midPct}% / Bot ${hm.leftProfile.botPct}%`,
      );
    }
    if (hm.rightProfile) {
      lines.push(
        `  Minimap (${rightName}): ${hm.rightProfile.style} · Top ${hm.rightProfile.topPct}% / Mid ${hm.rightProfile.midPct}% / Bot ${hm.rightProfile.botPct}%`,
      );
    }
    if (hm.flips.length > 0) {
      lines.push(
        `  Spawn/lane flips: ${hm.flips.map((f) => `${f.side === "left" ? leftName : rightName} ${f.from}->${f.to}@${fmtTime(f.t)}`).join(", ")}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

function csvCell(v: string | number) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function buildHardpointCsv(
  chapters: Chapter[],
  ranges: Cut[],
  replays: Set<Cut>,
  fast = false,
): string {
  const rows: string[] = [
    "Map,Arena,LeftTeam,RightTeam,Hill,Rotation,StartSec,EndSec,LeftPoints,RightPoints,Outcome,ContestedSec,NeutralSec,CoveragePct,FirstScoringSide,FirstPointSec,BreakSide,BreakVideoSec,TimeToBreakSec,HoldStreak,Scan",
  ];
  for (const ch of chapters) {
    if (ch.mode !== "Hardpoint") continue;
    const hp = analyzeHardpoint(ch, ranges, replays, fast);
    const lName = ch.teams?.[0] || "Left";
    const rName = ch.teams?.[1] || "Right";
    for (const h of hp.hills) {
      rows.push(
        [
          ch.map,
          ch.name ?? "Unknown",
          lName,
          rName,
          h.label,
          h.rotation ?? "",
          h.start,
          h.end,
          h.leftPoints,
          h.rightPoints,
          h.outcome,
          fast ? "" : h.contestedSeconds,
          fast ? "" : h.neutralSeconds,
          Math.round(h.coverage * 100),
          h.firstCapture ?? "",
          h.timeToCapture ?? "",
          h.brokenBy ?? "",
          h.breakTime ?? "",
          h.timeToBreak ?? "",
          h.holdStreak ?? "",
          fast ? "quick" : "standard",
        ]
          .map(csvCell)
          .join(","),
      );
    }
  }
  return rows.join("\n");
}
