import type { BacklogTime } from "./backlog-time";
import type { Collection } from "./types";

/**
 * Groups left out of the faction group row. Votann still counts in the top
 * totals; Nathan just doesn't want it shown as a group.
 */
export const HIDDEN_GROUPS = ["votann"];

/** Totals for one high level faction group (imperial, eldar...), from the "group" column on the 11th tab. */
export interface FactionGroup {
  /** The group as written on the sheet, e.g. "imperial". */
  key: string;
  /** What the card shows: "Imperial", or the army's own name when the group has just one army. */
  name: string;
  armies: string[];
  totalPts: number;
  paintedPts: number;
  /** Painted points ÷ total points, 0 to 1. */
  paintedShare: number;
  models: number;
  /** Points and models in the backlog: in progress rows with no year. */
  backlogPts: number;
  backlogModels: number;
  backlogUnits: number;
  /** Hours left, from the units that have an estimate. */
  hoursLeft: number;
  /** Backlog units with no base yet, so they aren't in hoursLeft. */
  noBase: number;
}

const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * Adds up each high level faction group. Armies come from the 11th tab's
 * group column, so a new army joins its group with no code change. Backlog
 * units are counted under their army's group; units whose faction isn't one
 * of the armies are left out. Biggest group by total points comes first.
 */
export function factionGroups(data: Collection, bt: BacklogTime): FactionGroup[] {
  const groups = new Map<string, FactionGroup>();
  for (const a of data.armies) {
    const key = a.group.trim().toLowerCase();
    if (!key || HIDDEN_GROUPS.includes(key)) continue;
    const g =
      groups.get(key) ??
      ({ key, name: "", armies: [], totalPts: 0, paintedPts: 0, paintedShare: 0, models: 0, backlogPts: 0, backlogModels: 0, backlogUnits: 0, hoursLeft: 0, noBase: 0 } as FactionGroup);
    g.armies.push(a.army);
    g.totalPts += a.totalPts;
    g.paintedPts += a.paintedPts;
    g.models += a.models;
    groups.set(key, g);
  }
  for (const u of bt.units) {
    const key = u.army?.group.trim().toLowerCase();
    const g = key ? groups.get(key) : undefined;
    if (!g) continue;
    g.backlogPts += u.project.pts;
    g.backlogModels += u.project.models;
    g.backlogUnits += 1;
    if (u.estimate) g.hoursLeft += u.estimate.remainingHours;
    else g.noBase += 1;
  }
  return [...groups.values()]
    .map((g) => ({
      ...g,
      name: g.armies.length === 1 ? g.armies[0] : titleCase(g.key),
      paintedShare: g.totalPts ? g.paintedPts / g.totalPts : 0,
    }))
    .sort((a, b) => b.totalPts - a.totalPts || a.name.localeCompare(b.name));
}
