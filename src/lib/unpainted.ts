import type { UnitTime } from "./backlog-time";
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
