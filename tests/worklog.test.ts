import { describe, expect, it } from "vitest";
import { workableUnits } from "../src/lib/worklog";
import type { Army, Project } from "../src/lib/types";

const army = (name: string): Army => ({ group: "", army: name, totalPts: 0, paintedPts: 0, unpaintedPts: 0, models: 0, source: "" });
const armies = [army("Agents"), army("craftworlds")];
const p = (year: number | null, faction: string, unit: string, state = ""): Project => ({ year, faction, unit, state, pts: 10, models: 1 });

describe("workableUnits", () => {
  it("keeps the backlog and this year's unfinished units for the army only", () => {
    const projects = [
      p(2026, "imperial agents", "rhino", "assembled"),
      p(null, "imperial agents", "ministorum priest"),
      p(2026, "imperial agents", "calidus", "done"),
      p(2025, "imperial agents", "old thing", "primed"),
      p(null, "craftworld", "wave serpent"),
    ];
    expect(workableUnits(armies[0], projects, armies, 2026).map((u) => u.unit)).toEqual(["ministorum priest", "rhino"]);
  });
});
