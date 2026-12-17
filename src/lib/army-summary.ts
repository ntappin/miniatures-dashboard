import { armyForFaction, projectsForArmy } from "./armies";
import type { Army, PaintedUnit, Project } from "./types";

export interface SummaryRow {
  /** Null when unknown: an army with no painted rows on its army tab. */
  units: number | null;
  models: number;
  pts: number;
}

export interface ArmySummary {
  /** Backlog rows on the in progress tab (no year). */
  inProgress: SummaryRow & { units: number };
  /**
   * Painted rows from the army tabs. Their points come from the 11th tab, which has the painted total but no per-unit points.
   * An army with no painted rows on any army tab falls back to the 11th tab for models too (its models minus the backlog's), with no unit count.
   */
  done: SummaryRow & { from: "army tabs" | "11th tab" };
  /** In progress plus done. */
  whole: SummaryRow;
  /** The 11th tab's own totals for the army, to check the rows against. */
  sheet: { models: number; pts: number };
}

/** The army page's in progress, done and whole army totals. */
export function armySummary(army: Army, projects: Project[], armies: Army[], painted: PaintedUnit[]): ArmySummary {
  const backlog = projectsForArmy(army, projects, armies).filter((u) => u.year === null);
  const done = painted.filter((p) => armyForFaction(p.tab, armies) === army);
  const inProgress = {
    units: backlog.length,
    models: backlog.reduce((s, u) => s + u.models, 0),
    pts: backlog.reduce((s, u) => s + u.pts, 0),
  };
  const doneRow = done.length
    ? { units: done.length, models: done.reduce((s, u) => s + u.models, 0), pts: army.paintedPts, from: "army tabs" as const }
    : { units: null, models: Math.max(0, army.models - inProgress.models), pts: army.paintedPts, from: "11th tab" as const };
  return {
    inProgress,
    done: doneRow,
    whole: {
      units: doneRow.units === null ? null : inProgress.units + doneRow.units,
      models: inProgress.models + doneRow.models,
      pts: inProgress.pts + doneRow.pts,
    },
    sheet: { models: army.models, pts: army.totalPts },
  };
}
