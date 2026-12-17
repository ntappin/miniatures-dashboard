import { describe, expect, it } from "vitest";
import { filterPainted, sortPainted } from "../src/lib/painted";
import type { PaintedUnit } from "../src/lib/types";

const unit = (name: string, models: number, base: string): PaintedUnit => ({ tab: "Dark Eldar", unit: name, models, base });
const units = [
  unit("Scourges", 14, "32mm"),
  unit("Bomber", 1, "120x92mm Oval Base"),
  unit("Raider", 5, "Large Flying Base"),
];

describe("painted list", () => {
  it("filters by name, ignoring case and spaces", () => {
    expect(filterPainted(units, "  RAID ").map((u) => u.unit)).toEqual(["Raider"]);
    expect(filterPainted(units, "").length).toBe(3);
  });

  it("sorts by a column, with the name as the tie-break", () => {
    expect(sortPainted(units, "unit", false).map((u) => u.unit)).toEqual(["Bomber", "Raider", "Scourges"]);
    expect(sortPainted(units, "models", true).map((u) => u.unit)).toEqual(["Scourges", "Raider", "Bomber"]);
    expect(sortPainted(units, "base", false).map((u) => u.base)).toEqual(["120x92mm Oval Base", "32mm", "Large Flying Base"]);
  });
});
