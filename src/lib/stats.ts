import { projectsForArmy } from "./armies";
import type { Army, Project, TimeLog } from "./types";

const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + f(r), 0);

/** Sheet faction names vary in case ("tau", "Tau"); this gives one key and one label per faction. */
export const factionKey = (name: string) => name.trim().toLowerCase();
export const factionLabel = (name: string) => name.trim().replace(/\b\p{L}/gu, (c) => c.toUpperCase());

export function collectionTotals(armies: Army[]) {
  const totalPts = sum(armies, (a) => a.totalPts);
  const paintedPts = sum(armies, (a) => a.paintedPts);
  return {
    totalPts,
    paintedPts,
    unpaintedPts: sum(armies, (a) => a.unpaintedPts),
    models: sum(armies, (a) => a.models),
    paintedShare: totalPts ? paintedPts / totalPts : 0,
  };
}

/**
 * Painted and unpainted model counts for an army. The 11th tab only has a
 * total model count, so the unpainted count is the models in the army's
 * backlog rows on the in progress tab (units with no year), capped at the
 * army's total; the rest count as painted.
 */
export function armyModelSplit(army: Army, armies: Army[], projects: Project[]): { painted: number; unpainted: number } {
  const unpainted = Math.min(
    army.models,
    sum(projectsForArmy(army, projects.filter((p) => p.year === null), armies), (p) => p.models),
  );
  return { painted: army.models - unpainted, unpainted };
}

export function biggestPile(armies: Army[]): Army | undefined {
  return armies.reduce<Army | undefined>((m, a) => (!m || a.unpaintedPts > m.unpaintedPts ? a : m), undefined);
}

export interface FactionProgress {
  faction: string;
  doneModels: number;
  donePts: number;
  backlogModels: number;
  backlogPts: number;
  units: { unit: string; state: string }[];
}

/** Units worked on in `year` against the backlog (rows with no year), by faction. */
export function yearVsBacklog(projects: Project[], year: number): FactionProgress[] {
  const by = new Map<string, FactionProgress>();
  const get = (name: string) => {
    const k = factionKey(name);
    let f = by.get(k);
    if (!f) {
      f = { faction: factionLabel(name), doneModels: 0, donePts: 0, backlogModels: 0, backlogPts: 0, units: [] };
      by.set(k, f);
    }
    return f;
  };
  for (const p of projects) {
    if (p.year === year) {
      const f = get(p.faction);
      f.doneModels += p.models;
      f.donePts += p.pts;
      f.units.push({ unit: p.unit, state: p.state });
    } else if (p.year === null) {
      const f = get(p.faction);
      f.backlogModels += p.models;
      f.backlogPts += p.pts;
    }
  }
  return [...by.values()];
}

export interface YearOutput {
  year: number;
  pts: number;
  models: number;
}

export function outputByYear(projects: Project[]): YearOutput[] {
  const by = new Map<number, YearOutput>();
  for (const p of projects) {
    if (p.year === null) continue;
    const y = by.get(p.year) ?? { year: p.year, pts: 0, models: 0 };
    y.pts += p.pts;
    y.models += p.models;
    by.set(p.year, y);
  }
  return [...by.values()].sort((a, b) => a.year - b.year);
}

/**
 * Every year from the first one logged up to `thisYear`, with zeros for
 * years where nothing was logged, so gaps show as empty columns.
 */
export function fillYears(years: YearOutput[], thisYear: number): YearOutput[] {
  if (!years.length) return [];
  const by = new Map(years.map((y) => [y.year, y]));
  const first = Math.min(years[0].year, thisYear);
  const last = Math.max(years[years.length - 1].year, thisYear);
  const out: YearOutput[] = [];
  for (let y = first; y <= last; y++) out.push(by.get(y) ?? { year: y, pts: 0, models: 0 });
  return out;
}

/**
 * The sync time as a Toronto calendar date, held in the UTC fields, so the
 * year changes at midnight in Toronto rather than at 7 pm on December 31.
 */
export function torontoDate(iso: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Toronto", hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date(iso));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")));
}

/** How many recent years the forecast averages over. */
export const FORECAST_WINDOW = 3;

/**
 * Forecast for the next year without any output: the year after `asOf`, or
 * `asOf`'s own year while nothing is logged in it yet, so a new year keeps its
 * forecast until the first unit is finished. It's the average full-year output of the
 * last few logged years up to and including this one, with this year scaled
 * up to its full-year pace. Years with nothing logged are skipped rather than
 * counted as zero, since a gap is more likely missing data than no painting.
 */
export function forecastNextYear(years: YearOutput[], asOf: Date, window = FORECAST_WINDOW): YearOutput | null {
  const thisYear = asOf.getUTCFullYear();
  const recent = years
    .filter((y) => y.year <= thisYear)
    .slice(-window)
    .map((y) => (y.year === thisYear ? { ...y, pts: fullYearPace(y.pts, asOf), models: fullYearPace(y.models, asOf) } : y));
  if (!recent.length) return null;
  const avg = (f: (y: YearOutput) => number) => Math.round(sum(recent, f) / recent.length);
  const started = years.some((y) => y.year === thisYear);
  return { year: started ? thisYear + 1 : thisYear, pts: avg((y) => y.pts), models: avg((y) => y.models) };
}

/** Scales a part-year total up to a full year, from the date the data was read. */
export function fullYearPace(value: number, asOf: Date): number {
  const start = Date.UTC(asOf.getUTCFullYear(), 0, 1);
  const end = Date.UTC(asOf.getUTCFullYear() + 1, 0, 1);
  const elapsed = (asOf.getTime() - start) / (end - start);
  return elapsed > 0 ? value / elapsed : value;
}

export function minutesPerModel(log: TimeLog): number {
  return (log.hours * 60) / log.models;
}

/** Hours per model across a set of logs, weighted by models painted. */
export function hoursPerModel(logs: TimeLog[]): number {
  const models = sum(logs, (l) => l.models);
  return models ? sum(logs, (l) => l.hours) / models : 0;
}
