import { BANDS, STEP_ORDER, type UnitTime } from "./backlog-time";
import { doneShare, type StateBand } from "./estimate";

export type UnpaintedSort = "unit" | "army" | "state" | "next" | "done" | "models" | "pts" | "left" | "full";

export interface UnpaintedFilter {
  /** Matches unit and army names; case and extra spaces ignored. */
  query: string;
  /** An army's name, or "" for all. */
  army: string;
  /** A state band, or "" for all. */
  band: StateBand | "";
}

/** Keeps backlog units that match every filter that's set. */
export function filterUnpainted(units: UnitTime[], f: UnpaintedFilter): UnitTime[] {
  const q = f.query.trim().toLowerCase();
  return units.filter(
    (u) =>
      (!f.army || u.armyName === f.army) &&
      (!f.band || u.band === f.band) &&
      (!q || `${u.project.unit} ${u.armyName}`.toLowerCase().includes(q)),
  );
}

/** The checklist columns in the table: what each step is called once it's done, in STEP_ORDER. */
export const STEP_LABELS = ["Built", "Primed", "Airbrushed", "Base coated", "Inked", "Detailed", "Finished"];

/** Where each step stands for a unit: everything before its next step is done. */
export function stepChecks(u: UnitTime): ("done" | "next" | "todo")[] {
  const at = STEP_ORDER.indexOf(u.next);
  return STEP_ORDER.map((_, i) => (i < at ? "done" : i === at ? "next" : "todo"));
}

/** One bar in the charts above the table: an army or a stage, with models and points split by stage. */
export interface UnpaintedGroup {
  /** The army's name or the state band: what the table filters by when the bar is clicked. */
  key: string;
  label: string;
  slug?: string;
  units: number;
  models: number;
  pts: number;
  byBand: Record<StateBand, { units: number; models: number; pts: number }>;
}

/** Adds up one group of units, in total and per stage. */
export function groupUnpainted(units: UnitTime[], key: string, label: string): UnpaintedGroup {
  const byBand = Object.fromEntries(BANDS.map((b) => [b.band, { units: 0, models: 0, pts: 0 }])) as UnpaintedGroup["byBand"];
  const g: UnpaintedGroup = { key, label, slug: units[0]?.slug, units: 0, models: 0, pts: 0, byBand };
  for (const u of units) {
    for (const t of [g, byBand[u.band]]) {
      t.units++;
      t.models += u.project.models;
      t.pts += u.project.pts;
    }
  }
  return g;
}

/** Backlog per army, most models first. */
export function unpaintedByArmy(units: UnitTime[]): UnpaintedGroup[] {
  return [...new Set(units.map((u) => u.armyName))]
    .map((name) => groupUnpainted(units.filter((u) => u.armyName === name), name, name))
    .sort((a, b) => b.models - a.models || b.pts - a.pts || a.label.localeCompare(b.label));
}

/** Backlog per stage, in the order the work goes. Stages with nothing in them stay in. */
export function unpaintedByStage(units: UnitTime[]): UnpaintedGroup[] {
  return BANDS.map((b) => groupUnpainted(units.filter((u) => u.band === b.band), b.band, b.label));
}

/** The value a column sorts by. undefined means "no estimate", which always sorts last. */
function sortValue(u: UnitTime, key: UnpaintedSort): string | number | undefined {
  switch (key) {
    case "unit": return u.project.unit.toLowerCase();
    case "army": return u.armyName.toLowerCase();
    // State and next step both follow the order the work goes in, not the alphabet.
    case "state":
    case "next":
    case "done": return doneShare(u.project.state);
    case "models": return u.project.models;
    case "pts": return u.project.pts;
    case "left": return u.estimate?.remainingHours;
    case "full": return u.estimate?.fullHours;
  }
}

/** How far along a unit is: these columns all sort by it. */
const PROGRESS: UnpaintedSort[] = ["state", "next", "done"];

/**
 * Sorts by one column. Units with no estimate stay at the bottom either way.
 * When units are equally far along, the one with fewer hours left counts as
 * closer to finished. Remaining ties fall back to the unit name.
 */
export function sortUnpainted(units: UnitTime[], key: UnpaintedSort, desc: boolean): UnitTime[] {
  const dir = desc ? -1 : 1;
  return [...units].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va === undefined || vb === undefined) {
      if (va !== vb) return va === undefined ? 1 : -1;
    } else if (va !== vb) return (va < vb ? -1 : 1) * dir;
    if (PROGRESS.includes(key)) {
      const ha = a.estimate?.remainingHours;
      const hb = b.estimate?.remainingHours;
      if (ha === undefined || hb === undefined) {
        if (ha !== hb) return ha === undefined ? 1 : -1;
      } else if (ha !== hb) return (ha < hb ? 1 : -1) * dir;
    }
    return a.project.unit.localeCompare(b.project.unit);
  });
}
