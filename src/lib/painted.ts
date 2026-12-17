import type { PaintedUnit } from "./types";

export type PaintedSort = "unit" | "base" | "models";

/** Keeps units whose name contains the query (case and spacing ignored). */
export function filterPainted(units: PaintedUnit[], query: string): PaintedUnit[] {
  const q = query.trim().toLowerCase();
  return units.filter((u) => !q || u.unit.toLowerCase().includes(q));
}

/** Sorts by one column. Ties fall back to the unit name, so the order is stable. */
export function sortPainted(units: PaintedUnit[], key: PaintedSort, desc: boolean): PaintedUnit[] {
  const dir = desc ? -1 : 1;
  const value = (u: PaintedUnit): number | string => (key === "models" ? u.models : key === "base" ? u.base.toLowerCase() : u.unit.toLowerCase());
  return [...units].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    const c = va < vb ? -1 : va > vb ? 1 : 0;
    return c * dir || a.unit.localeCompare(b.unit);
  });
}
