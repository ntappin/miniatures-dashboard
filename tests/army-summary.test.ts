import { describe, expect, it } from "vitest";
import { armySummary } from "../src/lib/army-summary";
import type { Army, PaintedUnit, Project } from "../src/lib/types";

const drukhari: Army = { group: "eldar", army: "Drukhari", totalPts: 1000, paintedPts: 700, unpaintedPts: 300, models: 40, source: "" };
const row = (unit: string, year: number | null, pts: number, models: number): Project => ({ year, faction: "drukhari", unit, state: "", pts, models });
const projects = [row("Kabalites", null, 120, 10), row("Archon", null, 60, 2), row("Wyches", 2026, 100, 10)];
const painted: PaintedUnit[] = [
  { tab: "Dark Eldar", unit: "Wyches", models: 10, base: "25mm" },
  { tab: "Dark Eldar", unit: "Raider", models: 1, base: "" },
  { tab: "Craftworld", unit: "Avatar", models: 1, base: "" },
];

describe("armySummary", () => {
  const s = armySummary(drukhari, projects, [drukhari], painted);

  it("counts only backlog rows as in progress", () => {
    expect(s.inProgress).toEqual({ units: 2, models: 12, pts: 180 });
  });

  it("counts this army's painted rows from the army tabs, with the 11th tab's painted points", () => {
    expect(s.done).toEqual({ units: 2, models: 11, pts: 700, from: "army tabs" });
  });

  it("adds them up for the whole army and keeps the 11th tab totals to compare", () => {
    expect(s.whole).toEqual({ units: 4, models: 23, pts: 880 });
    expect(s.sheet).toEqual({ models: 40, pts: 1000 });
  });

  it("falls back to the 11th tab when the army has no painted rows on an army tab", () => {
    const none = armySummary(drukhari, projects, [drukhari], []);
    expect(none.done).toEqual({ units: null, models: 28, pts: 700, from: "11th tab" });
    expect(none.whole).toEqual({ units: null, models: 40, pts: 880 });
  });
});
