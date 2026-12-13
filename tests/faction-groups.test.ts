import { describe, expect, it } from "vitest";
import { backlogTime } from "../src/lib/backlog-time";
import { factionGroups } from "../src/lib/faction-groups";
import type { Army, Collection, Project, UnitBase } from "../src/lib/types";

const round = (mm: number): UnitBase => ({ kind: "round", label: `${mm}mm`, widthMm: mm, from: "guide" });
const army = (group: string, name: string, total: number, painted: number, models: number): Army => ({
  group, army: name, totalPts: total, paintedPts: painted, unpaintedPts: total - painted, models, source: "",
});
const unit = (over: Partial<Project>): Project => ({ year: null, faction: "drukhari", unit: "u", state: "", pts: 100, models: 10, ...over });

const data: Collection = {
  generatedAt: "2026-06-01T00:00:00Z",
  origin: "sheet",
  armies: [
    army("eldar", "craftworlds", 1000, 800, 50),
    army("eldar", "Drukhari", 500, 300, 40),
    army("imperial", "Agents", 2000, 500, 60),
    army("fantasy", "Night Goblins", 400, 350, 100),
    army("votann", "Votann", 100, 50, 10),
  ],
  projects: [
    unit({ faction: "drukhari", unit: "wyches", pts: 120, models: 20, base: round(25) }),
    unit({ faction: "craftworld", unit: "guardians", pts: 80, models: 10 }),
    unit({ faction: "imperial agents", unit: "breachers", pts: 90, models: 10, base: round(25) }),
    unit({ faction: "votann", unit: "warriors", pts: 50, models: 5, base: round(28) }),
    unit({ faction: "drukhari", unit: "old", year: 2025, pts: 999, models: 9 }),
  ],
};
const logs = [{ project: "A", when: "2025", kind: "infantry" as const, models: 10, hours: 2, source: "", year: 2025, base: "28.5mm" }];

describe("factionGroups", () => {
  const groups = factionGroups(data, backlogTime(data, logs, new Date(2026, 5, 1)));

  it("groups armies by the 11th tab's group column, biggest first, and leaves Votann out", () => {
    expect(groups.map((g) => g.key)).toEqual(["imperial", "eldar", "fantasy"]);
  });

  it("names a one-army group after its army and a bigger group after the group", () => {
    expect(groups.map((g) => g.name)).toEqual(["Agents", "Eldar", "Night Goblins"]);
  });

  it("adds up points, painted share and backlog from rows with no year", () => {
    const eldar = groups.find((g) => g.key === "eldar")!;
    expect(eldar.totalPts).toBe(1500);
    expect(eldar.paintedShare).toBeCloseTo(1100 / 1500);
    expect(eldar.backlogPts).toBe(200);
    expect(eldar.backlogModels).toBe(30);
    expect(eldar.noBase).toBe(1);
    expect(eldar.hoursLeft).toBeGreaterThan(0);
  });

  it("gives a group with no backlog zeros, not gaps", () => {
    const gobbos = groups.find((g) => g.key === "fantasy")!;
    expect([gobbos.backlogPts, gobbos.backlogModels, gobbos.hoursLeft, gobbos.noBase]).toEqual([0, 0, 0, 0]);
  });
});
