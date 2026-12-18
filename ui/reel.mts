import type { Reading } from "./series.mts";
export type Cut = {
  a: number;
  b: number;
  label: string;
  evidence: string;
  clocks?: [number, number][];
  readings?: Reading[];
  note?: string;
  cropX?: number;
  legacy?: Record<string, unknown>;
};
export function parseClips(raw: string, d: number, existing: Cut[]): Cut[] {
  const parsed = JSON.parse(raw);
  const items = Array.isArray(parsed) ? parsed : parsed?.clips;
  if (!Array.isArray(items) || !items.length || items.length > 1000)
    throw Error("Expected a session or reel with 1–1000 clips.");
  const result = [...existing];
  for (const c of items) {
    if (
      !c ||
      !Number.isFinite(c.a) ||
      !Number.isFinite(c.b) ||
      c.a < 0 ||
      c.a >= c.b ||
      c.b > d
    )
      throw Error("Clip times fall outside this recording.");
    const label = typeof c.name === "string" && c.name.trim() ? c.name : "Clip";
    const note = typeof c.notes === "string" ? c.notes : "";
    if (
      !result.some(
        (x) =>
          x.a === c.a && x.b === c.b && x.label === label && x.note === note,
      )
    )
      result.push({
        a: c.a,
        b: c.b,
        label,
        note,
        evidence: "Imported",
        legacy: c,
        cropX: Number.isInteger(c.cropX) && c.cropX>=0 && c.cropX<=100 ? c.cropX : undefined,
      });
  }
  return result.sort((x, y) => x.a - y.a);
}
export function toReel(clips: Cut[]) {
  return clips.map((c) => ({
    map: "",
    mode: "",
    type: "",
    result: "",
    source: "Local",
    ...c.legacy,
    ...(c.cropX != null ? {cropX:c.cropX} : {}),
    a: c.a,
    b: c.b,
    name: c.label,
    notes: c.note ?? "",
  }));
}
