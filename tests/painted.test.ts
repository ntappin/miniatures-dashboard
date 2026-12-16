import { describe, expect, it } from "vitest";
import { filterPainted, paintedUnits, paintedYears, sortPainted } from "../src/lib/painted";
import type { Project } from "../src/lib/types";

const unit = (name: string, year: number | null, models: number, pts: number): Project => ({
  year, faction: "Drukhari", unit: name, state: "", pts, models,
});
const units = [
  unit("scourges", 2024, 10, 240),
  unit("bomber", 2025, 1, 235),
  unit("kabalite warriors", null, 30, 220),
  unit("Raider", 2025, 1, 180),
];

describe("painted units", () => {
  it("keeps only units with a year", () => {
    expect(paintedUnits(units).map((u) => u.unit)).toEqual(["scourges", "bomber", "Raider"]);
  });

  it("lists years newest first, once each", () => {
    expect(paintedYears(paintedUnits(units))).toEqual([2025, 2024]);
  });

  it("filters by name, ignoring case and spaces", () => {
    expect(filterPainted(paintedUnits(units), "  RAID ", null).map((u) => u.unit)).toEqual(["Raider"]);
  });

  it("filters by year", () => {
    expect(filterPainted(paintedUnits(units), "", 2024).map((u) => u.unit)).toEqual(["scourges"]);
  });

  it("sorts by a column, with the name as the tie-break", () => {
    const rows = paintedUnits(units);
    expect(sortPainted(rows, "year", true).map((u) => u.unit)).toEqual(["bomber", "Raider", "scourges"]);
    expect(sortPainted(rows, "pts", false).map((u) => u.unit)).toEqual(["Raider", "bomber", "scourges"]);
    expect(sortPainted(rows, "unit", false).map((u) => u.unit)).toEqual(["bomber", "Raider", "scourges"]);
  });
});
