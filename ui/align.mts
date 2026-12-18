// POV alignment model. A POV time is master time plus an offset that can change
// linearly when two recordings run at slightly different clock rates.

export type Method = "manual" | "audio" | "clock";
export type Confidence = "high" | "medium" | "low";
export type Point = {
  at: number; // master time where the offset was measured
  offset: number;
  method: Method;
  uncertainty?: number;
  confidence?: Confidence;
};
export type PovAlign = {
  offset: number; // offset at `ref`
  drift: number; // seconds of offset change per master second
  ref: number;
  method: Method;
  uncertainty?: number;
  confidence?: Confidence;
  points: Point[];
};
export type Clock = {
  created?: number | null;
  modified: number;
  duration: number;
};

export const MAX_DRIFT = 0.002; // 2000 ppm. Larger values suggest a cut or variable frame rate.
export const MIN_SPAN = 60; // seconds between anchors before drift is estimated

export function fromLegacy(offset?: number): PovAlign {
  const o = Number.isFinite(offset) ? (offset as number) : 0;
  return { offset: o, drift: 0, ref: 0, method: "manual", points: [] };
}
/** Accepts saved data from any version and falls back to the v0.12 number. */
export function readAlign(saved: unknown, legacy?: number): PovAlign {
  const a = saved as PovAlign;
  const n = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (
    a &&
    n(a.offset) &&
    n(a.drift) &&
    n(a.ref) &&
    Math.abs(a.drift) <= MAX_DRIFT &&
    ["manual", "audio", "clock"].includes(a.method)
  )
    return {
      offset: a.offset,
      drift: a.drift,
      ref: a.ref,
      method: a.method,
      uncertainty: n(a.uncertainty) ? a.uncertainty : undefined,
      confidence: ["high", "medium", "low"].includes(a.confidence as string)
        ? a.confidence
        : undefined,
      points: Array.isArray(a.points)
        ? a.points.filter((p) => n(p?.at) && n(p?.offset)).slice(-2)
        : [],
    };
  return fromLegacy(legacy);
}
export function povTime(a: PovAlign, master: number) {
  return master + a.offset + a.drift * (master - a.ref);
}
export function offsetAt(a: PovAlign, master: number) {
  return a.offset + a.drift * (master - a.ref);
}
/** v0.12 stores a constant offset. Keep it close to the current alignment. */
export function legacyOffset(a: PovAlign, master = a.ref) {
  return Number(offsetAt(a, master).toFixed(3));
}
/** Where the POV playhead belongs, or undefined when the POV has no footage there. */
export function target(a: PovAlign, master: number, povDuration: number) {
  const t = povTime(a, master);
  return t >= 0 && t <= povDuration ? t : undefined;
}

/**
 * Adds a measured anchor. Two anchors far enough apart define drift. A new anchor
 * replaces the closest existing one so the pair stays as widely spaced as possible.
 */
export function addPoint(a: PovAlign, p: Point): PovAlign {
  let points = [...a.points];
  if (points.length >= 2) {
    const far =
      Math.abs(points[0].at - p.at) > Math.abs(points[1].at - p.at)
        ? points[0]
        : points[1];
    points = [far];
  }
  points = points.filter((x) => Math.abs(x.at - p.at) >= 1);
  points.push(p);
  points.sort((x, y) => x.at - y.at);
  const weakest = (list: Point[]) =>
    list.some((x) => x.confidence === "low")
      ? "low"
      : list.some((x) => x.confidence === "medium")
        ? "medium"
        : list.every((x) => x.confidence === "high")
          ? "high"
          : undefined;
  if (points.length === 2 && points[1].at - points[0].at >= MIN_SPAN) {
    const [p0, p1] = points;
    const drift = (p1.offset - p0.offset) / (p1.at - p0.at);
    if (Math.abs(drift) <= MAX_DRIFT)
      return {
        offset: p1.offset,
        ref: p1.at,
        drift,
        method: p0.method === p1.method ? p1.method : "manual",
        uncertainty:
          Math.max(p0.uncertainty ?? 0, p1.uncertainty ?? 0) || undefined,
        confidence: weakest(points),
        points,
      };
    // Implausible drift: the newest measurement wins and drift is cleared.
    points = [p];
  }
  return {
    offset: p.offset,
    ref: p.at,
    drift: points.length === 2 ? a.drift : 0,
    method: p.method,
    uncertainty: p.uncertainty,
    confidence: p.confidence,
    points,
  };
}
export function nudge(a: PovAlign, master: number, delta: number): PovAlign {
  return addPoint(
    { ...a, points: a.points.filter((p) => Math.abs(p.at - master) >= 1) },
    {
      at: master,
      offset: offsetAt(a, master) + delta,
      method: "manual",
    },
  );
}
export function resetDrift(a: PovAlign, master: number): PovAlign {
  return {
    ...a,
    offset: offsetAt(a, master),
    ref: master,
    drift: 0,
    points: [],
  };
}

/**
 * Estimates an offset from container creation times, falling back to modification
 * time minus duration. Device clocks are unverified, so uncertainty stays wide.
 */
export function clockGuess(main: Clock, pov: Clock) {
  const both = main.created && pov.created;
  const start = (c: Clock) =>
    both ? (c.created as number) : c.modified - c.duration;
  const offset = start(main) - start(pov);
  if (!Number.isFinite(offset) || Math.abs(offset) > 6 * 3600) return;
  return {
    offset: Number(offset.toFixed(3)),
    uncertainty: both ? 2 : 5,
    source: both ? ("creation" as const) : ("modified" as const),
  };
}
/** Window to search for audio evidence around the current estimate. */
export function searchWindow(a: PovAlign) {
  if (a.method === "audio" && (a.uncertainty ?? 1) < 0.5) return 10;
  if (a.method === "clock")
    return Math.min(120, Math.max(20, (a.uncertainty ?? 5) * 6));
  return a.points.length || a.offset ? 30 : 120;
}
/** Two measurement times inside the overlap, for an automatic drift check. */
export function driftProbes(
  a: PovAlign,
  masterDuration: number,
  povDuration: number,
  window = 20,
) {
  const lo = Math.max(0, -offsetAt(a, 0)) + window;
  const hi =
    Math.min(masterDuration, povDuration - offsetAt(a, masterDuration)) -
    window;
  if (hi - lo < MIN_SPAN) return;
  return [lo + (hi - lo) * 0.1, lo + (hi - lo) * 0.9];
}
export function describeAlign(a: PovAlign) {
  const unc =
    a.uncertainty === undefined
      ? ""
      : a.uncertainty < 1
        ? ` ±${Math.max(1, Math.round(a.uncertainty * 1000))} ms`
        : ` ±${a.uncertainty.toFixed(0)} s`;
  const conf = a.confidence ? ` · ${a.confidence}` : "";
  const drift = a.drift ? ` · drift ${(a.drift * 1e6).toFixed(0)} ppm` : "";
  const label = { manual: "Manual", audio: "Audio", clock: "Clock" }[a.method];
  return `${label}${unc}${conf}${drift}`;
}
