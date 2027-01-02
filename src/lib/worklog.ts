import { armyForFaction } from "./armies";
import type { Army, Project } from "./types";

/** A unit that can still be worked on. Work sessions themselves are private: see src/lib/plan.ts. */
export interface WorkableUnit {
  unit: string;
  state: string;
  pts: number;
  models: number;
  year: number | null;
}

const isFinished = (state: string) => /^(done|complete|completed|finished)$/i.test(state.trim());

/**
 * Units for an army that still need work: everything in the backlog (no year)
 * plus this year's units that aren't marked done.
 */
export function workableUnits(army: Army, projects: Project[], armies: Army[], year: number): WorkableUnit[] {
  return projects
    .filter((p) => armyForFaction(p.faction, armies) === army)
    .filter((p) => p.year === null || (p.year === year && !isFinished(p.state)))
    .map((p) => ({ unit: p.unit, state: p.state, pts: p.pts, models: p.models, year: p.year }))
    .sort((a, b) => a.unit.localeCompare(b.unit));
}
