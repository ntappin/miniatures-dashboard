import { armyForFaction, armySlug } from "./armies";
import { estimateUnit, nextStep, samplesFromTimeLogs, stateBand, sumEstimates, type Estimate, type StateBand, type TimeSample } from "./estimate";
import type { Army, Collection, Project, TimeLog } from "./types";

/** The five state bands in order, from not started to painted, with the words the page shows. */
export const BANDS: { band: StateBand; label: string }[] = [
  { band: "not-started", label: "Not started" },
  { band: "built-primed", label: "Built / primed" },
  { band: "airbrushed-basecoated", label: "Airbrushed / base coated" },
  { band: "detailing", label: "Detailing" },
  { band: "painted", label: "Painted" },
];

/** The order next steps come in, so ties sort the way the work goes. */
export const STEP_ORDER = ["Build", "Prime", "Airbrush", "Paint armour / base coat", "Ink", "Detail", "Finish"];

export type BandHours = Record<StateBand, number>;
const noHours = (): BandHours => ({ "not-started": 0, "built-primed": 0, "airbrushed-basecoated": 0, detailing: 0, painted: 0 });

/** One backlog unit with its army, state band, next step and estimate (null when it has no base yet). */
export interface UnitTime {
  project: Project;
  /** The army it belongs to, or undefined when its faction isn't one of the armies. */
  army?: Army;
  /** The army's name, or the faction as typed when there's no army. */
  armyName: string;
  /** For #army/<slug> links; undefined when there's no army. */
  slug?: string;
  band: StateBand;
  next: string;
  estimate: Estimate | null;
}

/** Hours added up for a group of units. Units with no base count in models and points but not in hours. */
export interface TimeTotals {
  units: number;
  models: number;
  pts: number;
  /** Units with an estimate. */
  estimated: number;
  /** Units with no base yet, so no hours. */
  noBase: number;
  full: number;
  low: number;
  high: number;
  remaining: number;
  remainingLow: number;
  remainingHigh: number;
  /** Share of the full estimate already done, from 0 to 1 (0 when nothing is estimated). */
  doneShare: number;
  /** Hours left, split by where each unit is now. */
  remainingByBand: BandHours;
  /** Nathan's own targets (column H), added up. Never part of the estimate. */
  targetHours: number;
  /** How many units have a target. */
  targetCount: number;
}

export interface ArmyTime extends TimeTotals {
  name: string;
  slug?: string;
  army?: Army;
  unitTimes: UnitTime[];
}

/** One row of "Backlog by state". */
export interface StateRow {
  band: StateBand;
  label: string;
  units: number;
  models: number;
  /** Share of all backlog models, 0 to 1. */
  share: number;
  hoursLeft: number;
}

/** One "Up next, by task" card: every unit whose state leads to this step. */
export interface NextGroup {
  step: string;
  units: UnitTime[];
  models: number;
  hoursLeft: number;
  noBase: number;
}

export interface BacklogTime {
  samples: TimeSample[];
  units: UnitTime[];
  /** Look-up from a project row to its unit time, for the army page. */
  byProject: Map<Project, UnitTime>;
  totals: TimeTotals;
  /** Armies (and stray factions) with backlog, most hours left first. */
  armies: ArmyTime[];
  byState: StateRow[];
  upNext: NextGroup[];
  /** Backlog units with no base, so Nathan can see what's left out of the hours. */
  noBase: UnitTime[];
}

/** Adds up a group of units. */
export function totalsFor(units: UnitTime[]): TimeTotals {
  const ests = units.map((u) => u.estimate).filter((e): e is Estimate => e !== null);
  const sum = sumEstimates(ests);
  const remainingByBand = noHours();
  for (const u of units) if (u.estimate) remainingByBand[u.band] += u.estimate.remainingHours;
  const targets = units.filter((u) => u.project.targetHours !== undefined);
  return {
    units: units.length,
    models: units.reduce((n, u) => n + u.project.models, 0),
    pts: units.reduce((n, u) => n + u.project.pts, 0),
    estimated: ests.length,
    noBase: units.length - ests.length,
    ...sum,
    doneShare: sum.full > 0 ? 1 - sum.remaining / sum.full : 0,
    remainingByBand,
    targetHours: targets.reduce((n, u) => n + (u.project.targetHours ?? 0), 0),
    targetCount: targets.length,
  };
}

const hoursLeft = (u: UnitTime) => u.estimate?.remainingHours ?? -1;

/**
 * Everything the backlog time views need, worked out once from the
 * collection and the time logs. The backlog is every unit with no year.
 * Units with no base are counted in models and points, listed as "no base
 * yet", and left out of every hours figure.
 */
export function backlogTime(data: Collection, logs: TimeLog[], now: Date = new Date()): BacklogTime {
  const samples = samplesFromTimeLogs(logs);
  const units: UnitTime[] = data.projects
    .filter((p) => p.year === null)
    .map((p) => {
      const army = armyForFaction(p.faction, data.armies);
      return {
        project: p,
        ...(army ? { army, slug: armySlug(army.army) } : {}),
        armyName: army?.army ?? p.faction,
        band: stateBand(p.state),
        next: nextStep(p.state),
        estimate: estimateUnit(p, samples, now),
      };
    });

  // Per army. Factions with no army (e.g. a typo on the sheet) get their own row without a link.
  const groups = new Map<string, UnitTime[]>();
  for (const u of units) {
    const key = u.slug ?? `faction:${u.armyName.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), u]);
  }
  const armies: ArmyTime[] = [...groups.values()]
    .map((us) => ({ name: us[0].armyName, slug: us[0].slug, army: us[0].army, unitTimes: us, ...totalsFor(us) }))
    .sort((a, b) => b.remaining - a.remaining || b.models - a.models || a.name.localeCompare(b.name));

  const totals = totalsFor(units);
  const byState: StateRow[] = BANDS.map(({ band, label }) => {
    const us = units.filter((u) => u.band === band);
    const models = us.reduce((n, u) => n + u.project.models, 0);
    return {
      band,
      label,
      units: us.length,
      models,
      share: totals.models ? models / totals.models : 0,
      hoursLeft: us.reduce((n, u) => n + (u.estimate?.remainingHours ?? 0), 0),
    };
  });

  const steps = new Map<string, UnitTime[]>();
  for (const u of units) steps.set(u.next, [...(steps.get(u.next) ?? []), u]);
  const upNext: NextGroup[] = [...steps.entries()]
    .map(([step, us]) => ({
      step,
      // Biggest jobs first; units with no base go to the bottom.
      units: [...us].sort((a, b) => hoursLeft(b) - hoursLeft(a) || b.project.models - a.project.models || a.project.unit.localeCompare(b.project.unit)),
      models: us.reduce((n, u) => n + u.project.models, 0),
      hoursLeft: us.reduce((n, u) => n + (u.estimate?.remainingHours ?? 0), 0),
      noBase: us.filter((u) => !u.estimate).length,
    }))
    .sort((a, b) => b.hoursLeft - a.hoursLeft || b.models - a.models || STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step));

  return {
    samples,
    units,
    byProject: new Map(units.map((u) => [u.project, u])),
    totals,
    armies,
    byState,
    upNext,
    noBase: units.filter((u) => !u.estimate),
  };
}

/** Hours for display: whole hours from 10 up, one decimal below that. */
export function hoursText(h: number): string {
  if (!Number.isFinite(h)) return "—";
  return h >= 10 ? Math.round(h).toLocaleString("en") : String(Math.round(h * 10) / 10);
}
