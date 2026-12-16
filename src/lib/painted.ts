import type { Project } from "./types";

/** Painted units are the ones logged with a year. Backlog units have no year. */
export function paintedUnits(units: Project[]): Project[] {
  return units.filter((u) => u.year !== null);
}

/** Years present in the painted units, newest first. */
export function paintedYears(units: Project[]): number[] {
  return [...new Set(units.map((u) => u.year).filter((y): y is number => y !== null))].sort((a, b) => b - a);
}

export type PaintedSort = "unit" | "models" | "pts" | "year";

/** Keeps units whose name contains the query (case ignored) and, when given, whose year matches. */
export function filterPainted(units: Project[], query: string, year: number | null): Project[] {
  const q = query.trim().toLowerCase();
  return units.filter((u) => (year === null || u.year === year) && (!q || u.unit.toLowerCase().includes(q)));
}

/** Sorts by one column. Ties fall back to the unit name, so the order is stable. */
export function sortPainted(units: Project[], key: PaintedSort, desc: boolean): Project[] {
  const dir = desc ? -1 : 1;
  const value = (u: Project): number | string => {
    switch (key) {
      case "unit": return u.unit.toLowerCase();
      case "models": return u.models;
      case "pts": return u.pts;
      case "year": return u.year ?? 0;
    }
  };
  return [...units].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    const c = va < vb ? -1 : va > vb ? 1 : 0;
    return c * dir || a.unit.localeCompare(b.unit);
  });
}
