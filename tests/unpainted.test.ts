import { describe, expect, it } from "vitest";
import { backlogTime, STEP_ORDER } from "../src/lib/backlog-time";
import { filterUnpainted, sortUnpainted, STEP_LABELS, stepChecks, unpaintedByArmy, unpaintedByStage } from "../src/lib/unpainted";
import type { Army, Project, TimeLog, UnitBase } from "../src/lib/types";

const base: UnitBase = { kind: "round", label: "32mm", widthMm: 32, from: "guide" };
const army = (name: string): Army => ({ group: "g", army: name, totalPts: 0, paintedPts: 0, unpaintedPts: 0, models: 0, source: "" });
const unit = (over: Partial<Project>): Project => ({ year: null, faction: "drukhari", unit: "u", state: "", pts: 100, models: 10, base, ...over });
const logs: TimeLog[] = [{ project: "A", when: "2025", kind: "infantry", models: 10, hours: 2, source: "", year: 2025, base: "32mm" }];

const units = backlogTime(
  {
    generatedAt: "2026-06-01T00:00:00Z",
    origin: "sheet",
    armies: [army("Drukhari"), army("craftworlds")],
    projects: [
      unit({ unit: "wyches", state: "primed", models: 20 }),
      unit({ unit: "archon", state: "built", models: 2, base: undefined }),
      unit({ unit: "guardians", faction: "craftworld", state: "inked", models: 10 }),
      unit({ unit: "raider", models: 1 }),
      unit({ unit: "old", year: 2025 }),
    ],
  },
  logs,
  new Date(2026, 5, 1),
).units;
const names = (us: typeof units) => us.map((u) => u.project.unit);

describe("unpainted charts", () => {
  it("adds up models and points per army, most models first", () => {
    const rows = unpaintedByArmy(units);
    expect(rows.map((g) => [g.label, g.units, g.models, g.pts])).toEqual([["Drukhari", 3, 23, 300], ["craftworlds", 1, 10, 100]]);
    expect(rows[0].byBand["built-primed"]).toEqual({ units: 2, models: 22, pts: 200 });
  });

  it("lists every stage in work order, and both charts add up to the whole backlog", () => {
    const stages = unpaintedByStage(units);
    expect(stages.map((g) => [g.key, g.models])).toEqual([["not-started", 1], ["built-primed", 22], ["airbrushed-basecoated", 0], ["detailing", 10], ["painted", 0]]);
    const total = (gs: { models: number; pts: number }[]) => [gs.reduce((n, g) => n + g.models, 0), gs.reduce((n, g) => n + g.pts, 0)];
    expect(total(stages)).toEqual([33, 400]);
    expect(total(unpaintedByArmy(units))).toEqual([33, 400]);
  });
});

describe("step checklist", () => {
  it("ticks every step before the next one", () => {
    const by = (name: string) => stepChecks(units.find((u) => u.project.unit === name)!);
    expect(STEP_LABELS).toHaveLength(STEP_ORDER.length);
    expect(by("raider")).toEqual(["next", "todo", "todo", "todo", "todo", "todo", "todo"]);
    expect(by("wyches")).toEqual(["done", "done", "next", "todo", "todo", "todo", "todo"]);
    expect(by("guardians")).toEqual(["done", "done", "done", "done", "done", "next", "todo"]);
  });
});

describe("unpainted table", () => {
  it("filters by search, army and state together", () => {
    const all = { query: "", army: "", band: "" } as const;
    expect(filterUnpainted(units, all)).toHaveLength(4);
    expect(names(filterUnpainted(units, { ...all, query: " WYCH " }))).toEqual(["wyches"]);
    expect(names(filterUnpainted(units, { ...all, query: "craft" }))).toEqual(["guardians"]);
    expect(names(filterUnpainted(units, { ...all, army: "Drukhari", band: "built-primed" }))).toEqual(["wyches", "archon"]);
  });

  it("keeps units with no estimate at the bottom in both directions", () => {
    expect(names(sortUnpainted(units, "left", true))).toEqual(["wyches", "guardians", "raider", "archon"]);
    expect(names(sortUnpainted(units, "left", false))).toEqual(["raider", "guardians", "wyches", "archon"]);
  });

  it("ranks the closest to finished first, with fewer hours left breaking ties", () => {
    const primed = units.map((u) => ({ ...u, project: { ...u.project, state: "primed" } }));
    expect(names(sortUnpainted(units, "done", true))).toEqual(["guardians", "wyches", "archon", "raider"]);
    // Same state all round: hours left decide, and no estimate goes last.
    expect(names(sortUnpainted(primed, "done", true))).toEqual(["raider", "guardians", "wyches", "archon"]);
  });

  it("sorts states in the order the work goes", () => {
    expect(names(sortUnpainted(units, "state", false))).toEqual(["raider", "archon", "wyches", "guardians"]);
  });
});
