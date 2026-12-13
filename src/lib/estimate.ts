import type { Project, TimeLog, UnitBase } from "./types";

/** The five groups the dashboard colours states by. */
export type StateBand = "not-started" | "built-primed" | "airbrushed-basecoated" | "detailing" | "painted";

interface StateInfo {
  share: number;
  band: StateBand;
  next: string;
}

/**
 * Every state the estimate knows, keyed by the state as typed on the sheet
 * (lower case, trimmed). The sheet's own words are here too: "airbrush" means
 * the unit is primed and ready for the airbrush, "paint armour" means the
 * airbrush is done and armour is next.
 */
const STATES: Record<string, StateInfo> = {
  "": { share: 0, band: "not-started", next: "Build" },
  unbuilt: { share: 0, band: "not-started", next: "Build" },
  printed: { share: 0, band: "not-started", next: "Build" },
  built: { share: 0.1, band: "built-primed", next: "Prime" },
  primed: { share: 0.2, band: "built-primed", next: "Airbrush" },
  airbrush: { share: 0.2, band: "built-primed", next: "Airbrush" },
  airbrushed: { share: 0.35, band: "airbrushed-basecoated", next: "Paint armour / base coat" },
  "paint armour": { share: 0.35, band: "airbrushed-basecoated", next: "Paint armour / base coat" },
  "paint armor": { share: 0.35, band: "airbrushed-basecoated", next: "Paint armour / base coat" },
  "base coated": { share: 0.4, band: "airbrushed-basecoated", next: "Ink" },
  basecoated: { share: 0.4, band: "airbrushed-basecoated", next: "Ink" },
  inked: { share: 0.55, band: "detailing", next: "Detail" },
  painted: { share: 0.85, band: "painted", next: "Finish" },
  playable: { share: 0.85, band: "painted", next: "Finish" },
};

/** Looks a state up, ignoring case and extra spaces. Unknown states come back undefined. */
const stateInfo = (state: string): StateInfo | undefined => STATES[(state ?? "").trim().toLowerCase().replace(/\s+/g, " ")];

/** True when the estimate knows this state. The sync warns about the rest. */
export const knownState = (state: string): boolean => stateInfo(state) !== undefined;

/** Share of the painting done at a state, from 0 to 1. Unknown states count as not started. */
export function doneShare(state: string): number {
  return stateInfo(state)?.share ?? 0;
}

/** Which colour group a state falls in. Unknown states count as not started. */
export function stateBand(state: string): StateBand {
  return stateInfo(state)?.band ?? "not-started";
}

/** The next task a state leads to. Unknown states start at "Build". */
export function nextStep(state: string): string {
  return stateInfo(state)?.next ?? "Build";
}

/** Stand-in sizes, in mm², for base classes that have no measurements. */
export const CLASS_FOOTPRINT = {
  "flying-small": 2000,
  "flying-large": 6000,
  hull: 8000, // roughly a Rhino-size hull, well under a Questoris knight's 170x109mm oval
  unique: 40000,
} as const;

/**
 * How much table a base covers, in mm², so units can be compared by size.
 * Round bases use their diameter, ovals their two sides. Flying bases, hulls
 * and unique models get fixed stand-ins (see CLASS_FOOTPRINT). A round or oval
 * base with no width gives 0, which means "size unknown".
 */
export function footprint(base: UnitBase): number {
  switch (base.kind) {
    case "round":
      return base.widthMm ? Math.PI * (base.widthMm / 2) ** 2 : 0;
    case "oval":
      return base.widthMm ? (Math.PI * base.widthMm * (base.depthMm ?? base.widthMm)) / 4 : 0;
    default:
      return CLASS_FOOTPRINT[base.kind] ?? 0;
  }
}

/**
 * Reads a base label as written on a time log or in the guide: "32mm",
 * "60x35mm", "75x42mm Oval", "Hull", "Large Flying Base", "Small Flying Base".
 * Returns undefined when the label can't be read.
 */
export function parseBaseLabel(label: string): UnitBase | undefined {
  const text = label.trim();
  const lower = text.toLowerCase();
  const base = (b: Omit<UnitBase, "label" | "from">): UnitBase => ({ ...b, label: text, from: "extra" });
  if (!text) return undefined;
  if (lower.includes("flying")) return base({ kind: lower.includes("small") ? "flying-small" : "flying-large" });
  if (lower.includes("hull")) return base({ kind: "hull" });
  if (lower.includes("unique")) return base({ kind: "unique" });
  const oval = lower.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*mm/);
  if (oval) {
    const [a, b] = [Number(oval[1]), Number(oval[2])];
    return base({ kind: "oval", widthMm: Math.max(a, b), depthMm: Math.min(a, b) });
  }
  const round = lower.match(/(\d+(?:\.\d+)?)\s*mm/);
  if (round) return base({ kind: "round", widthMm: Number(round[1]) });
  return undefined;
}

/** One batch of painting with a known time, ready to compare against a unit. */
export interface TimeSample {
  label: string;            // "Craftworld infantry batch"
  year: number | null;
  models: number;
  minutesPerModel: number;
  footprint: number;
  source: "time-log" | "work-log";
  averagesOnly?: boolean;
}

/** Minutes a big knight takes, used to split a mixed knights log. */
export const BIG_KNIGHT_MINUTES = 480;

/** Real bases from GW's Base Size Guide (July 2025), used for the knights split. */
export const QUESTORIS_BASE: UnitBase = { kind: "oval", label: "170x109mm Oval Base", widthMm: 170, depthMm: 109, from: "guide" };
export const ARMIGER_BASE: UnitBase = { kind: "round", label: "100mm", widthMm: 100, from: "guide" };

/** The year a log covers: its `year` field, or else the last 4-digit year in `when`. */
function logYear(log: TimeLog): number | null {
  if (log.year != null) return log.year;
  const years = log.when.match(/\b(19|20)\d{2}\b/g);
  return years ? Number(years[years.length - 1]) : null;
}

/**
 * Turns the hand-kept time logs into samples. Each log's base label becomes a
 * footprint; a log with no readable base gets footprint 0, so it is skipped
 * for size matching but still counts in the overall average.
 *
 * A log named like "Knights (3 knights, 8 armigers)" mixes two sizes, so it is
 * split in two: the big knights at about 480 minutes each (on the guide's
 * 170x109mm oval, like Questoris and Cerastus knights) and the armigers with
 * the time left over (on the guide's 100mm round). The log's own base label is
 * ignored for the split. If the log is too short for 480 minutes a knight, the
 * time is shared evenly per model.
 */
export function samplesFromTimeLogs(logs: TimeLog[]): TimeSample[] {
  const out: TimeSample[] = [];
  for (const log of logs) {
    if (!(log.models > 0) || !(log.hours > 0)) continue;
    const year = logYear(log);
    const totalMinutes = log.hours * 60;
    const parsed = log.base ? parseBaseLabel(log.base) : undefined;
    const common = { year, source: "time-log" as const, ...(log.averagesOnly ? { averagesOnly: true } : {}) };

    const split = log.project.match(/(\d+)\s+(?:big\s+)?knights?\s*,\s*(\d+)\s+armigers?/i);
    if (split) {
      const knights = Number(split[1]);
      const armigers = Number(split[2]);
      // When the log is long enough each big knight gets 480 min; otherwise everyone gets the same share.
      const bigEach = totalMinutes > knights * BIG_KNIGHT_MINUTES ? BIG_KNIGHT_MINUTES : totalMinutes / (knights + armigers);
      const armigerEach = armigers ? (totalMinutes - bigEach * knights) / armigers : 0;
      if (knights > 0)
        out.push({
          ...common,
          label: `${log.project}: big knights (split, about ${Math.round(bigEach)} min each)`,
          models: knights,
          minutesPerModel: bigEach,
          footprint: footprint(QUESTORIS_BASE),
        });
      if (armigers > 0)
        out.push({
          ...common,
          label: `${log.project}: armigers (split, the time left after the big knights)`,
          models: armigers,
          minutesPerModel: armigerEach,
          footprint: footprint(ARMIGER_BASE),
        });
      continue;
    }

    out.push({
      ...common,
      label: log.project,
      models: log.models,
      minutesPerModel: totalMinutes / log.models,
      footprint: parsed ? footprint(parsed) : 0,
    });
  }
  return out;
}

/** A unit's time estimate, with what it was based on. */
export interface Estimate {
  fullHours: number;
  lowHours: number;
  highHours: number;
  remainingHours: number;   // fullHours × (1 − doneShare(state))
  remainingLow: number;     // lowHours × (1 − doneShare(state))
  remainingHigh: number;    // highHours × (1 − doneShare(state))
  doneShare: number;
  minutesPerModel: number;
  sizeLabel: string;        // the unit's base label
  matches: TimeSample[];    // what it was compared to, for the size-match panel
  confidence: "ok" | "low";
  targetHours?: number;     // passed through, never used in the maths
}

/** Samples within this size ratio count as a match. */
const MATCH_RATIO = 1.7;
/** The fewest samples an estimate is based on, when that many exist. */
const MIN_MATCHES = 3;
/** Closest sample further than this ratio away makes the estimate low confidence. */
const FAR_RATIO = 2;
/** Age given to a sample with no year. */
const UNKNOWN_AGE = 3;

/** Recency weight: halves every 2 years. Unknown years count as 3 years old. */
export function recencyWeight(year: number | null, thisYear: number): number {
  const age = year == null ? UNKNOWN_AGE : Math.max(0, thisYear - year);
  return 0.5 ** (age / 2);
}

/**
 * How much a sample counts for its size: 1 at the same size, half at 1.7×
 * bigger or smaller, a quarter at 1.7² (about 2.9×), and so on.
 */
export function closenessWeight(unitFootprint: number, sampleFootprint: number): number {
  return 0.5 ** (Math.abs(Math.log(unitFootprint / sampleFootprint)) / Math.log(MATCH_RATIO));
}

/** How much a sample counts towards a unit's estimate: recency × size closeness. */
export function sampleWeight(sample: TimeSample, unitFootprint: number, thisYear: number): number {
  return recencyWeight(sample.year, thisYear) * closenessWeight(unitFootprint, sample.footprint);
}

/**
 * Weighted percentile (q from 0 to 1). Sorts the values, adds up their weights
 * in order, and returns the first value whose running total passes q of the
 * whole. If the running total lands exactly on q, it takes the midpoint with
 * the next value, so two equal-weight values give their average as the median.
 */
export function weightedQuantile(items: { value: number; weight: number }[], q: number): number {
  const rows = items.filter((r) => r.weight > 0).sort((a, b) => a.value - b.value);
  if (!rows.length) return NaN;
  const total = rows.reduce((s, r) => s + r.weight, 0);
  const target = q * total;
  const eps = total * 1e-9;
  let run = 0;
  for (let i = 0; i < rows.length; i++) {
    run += rows[i].weight;
    if (Math.abs(run - target) <= eps && i + 1 < rows.length) return (rows[i].value + rows[i + 1].value) / 2;
    if (run > target) return rows[i].value;
  }
  return rows[rows.length - 1].value;
}

/**
 * Estimates how long a unit takes to paint, from the samples closest to it in
 * base size.
 *
 * - No base (or a base with no size) → null; the page shows "no base yet".
 * - Matches are samples within 1.7× the unit's footprint (so 25mm and 32mm
 *   count as close), topped up with the next closest until there are 3. A
 *   top-up includes every sample tied with the last one picked, so the
 *   result doesn't depend on the order of the time logs. Night Goblins-style `averagesOnly`
 *   samples are never matched.
 * - Each match is weighted by recency × size closeness: the weight halves
 *   every 2 years and every 1.7× step in size, so far-off top-ups barely count.
 * - Minutes per model is the weighted median; low and high are the weighted
 *   25th and 75th percentiles. With fewer than 3 samples within 1.7×, the
 *   range is ×0.7 and ×1.4 of the estimate instead.
 * - Confidence is low with fewer than 3 samples within 1.7×, or when the
 *   closest sample is more than 2× away.
 * - No sample has a size at all → the overall average of every sample, low
 *   confidence. No samples at all → null.
 * - The unit's target hours are passed through and never used here.
 */
export function estimateUnit(p: Project, samples: TimeSample[], now: Date = new Date()): Estimate | null {
  if (!p.base) return null;
  const unitFp = footprint(p.base);
  if (!(unitFp > 0)) return null;
  const thisYear = now.getFullYear();
  const share = doneShare(p.state);

  const finish = (minutesPerModel: number, low: number, high: number, matches: TimeSample[], confidence: Estimate["confidence"]): Estimate => {
    const fullHours = (minutesPerModel * p.models) / 60;
    const lowHours = (low * p.models) / 60;
    const highHours = (high * p.models) / 60;
    return {
      fullHours,
      lowHours,
      highHours,
      remainingHours: fullHours * (1 - share),
      remainingLow: lowHours * (1 - share),
      remainingHigh: highHours * (1 - share),
      doneShare: share,
      minutesPerModel,
      sizeLabel: p.base!.label,
      matches,
      confidence,
      ...(p.targetHours !== undefined ? { targetHours: p.targetHours } : {}),
    };
  };

  const candidates = samples
    .filter((s) => !s.averagesOnly && s.footprint > 0 && s.models > 0)
    .map((s) => ({ s, closeness: Math.abs(Math.log(unitFp / s.footprint)) }))
    .sort((a, b) => a.closeness - b.closeness);

  if (!candidates.length) {
    const all = samples.filter((s) => s.models > 0);
    const models = all.reduce((n, s) => n + s.models, 0);
    if (!models) return null;
    const avg = all.reduce((n, s) => n + s.minutesPerModel * s.models, 0) / models;
    return finish(avg, avg * 0.7, avg * 1.4, all, "low");
  }

  const within = candidates.filter((c) => c.closeness <= Math.log(MATCH_RATIO));
  let chosen = within;
  if (within.length < MIN_MATCHES) {
    // Top up to 3 with the next closest, plus any sample tied with the last one picked.
    const last = candidates[Math.min(MIN_MATCHES, candidates.length) - 1].closeness;
    chosen = candidates.filter((c, i) => i < MIN_MATCHES || Math.abs(c.closeness - last) < 1e-9);
  }
  const weighted = chosen.map((c) => ({ value: c.s.minutesPerModel, weight: sampleWeight(c.s, unitFp, thisYear) }));

  const median = weightedQuantile(weighted, 0.5);
  const [low, high] =
    within.length >= MIN_MATCHES ? [weightedQuantile(weighted, 0.25), weightedQuantile(weighted, 0.75)] : [median * 0.7, median * 1.4];
  const confidence = within.length < MIN_MATCHES || candidates[0].closeness > Math.log(FAR_RATIO) ? "low" : "ok";
  return finish(median, low, high, chosen.map((c) => c.s), confidence);
}

/** Adds up a list of estimates, in hours. */
export function sumEstimates(es: Estimate[]): {
  full: number;
  low: number;
  high: number;
  remaining: number;
  remainingLow: number;
  remainingHigh: number;
} {
  return es.reduce(
    (t, e) => ({
      full: t.full + e.fullHours,
      low: t.low + e.lowHours,
      high: t.high + e.highHours,
      remaining: t.remaining + e.remainingHours,
      remainingLow: t.remainingLow + e.remainingLow,
      remainingHigh: t.remainingHigh + e.remainingHigh,
    }),
    { full: 0, low: 0, high: 0, remaining: 0, remainingLow: 0, remainingHigh: 0 },
  );
}
