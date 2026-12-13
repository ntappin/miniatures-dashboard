import { describe, expect, it } from "vitest";
import { backlogTime, BANDS, hoursText, totalsFor } from "../src/lib/backlog-time";
import { estimateUnit, samplesFromTimeLogs } from "../src/lib/estimate";
import type { Army, Collection, Project, TimeLog, UnitBase } from "../src/lib/types";

const NOW = new Date(2026, 5, 1);
const round = (mm: number): UnitBase => ({ kind: "round", label: `${mm}mm`, widthMm: mm, from: "guide" });

const army = (name: string): Army => ({ group: "g", army: name, totalPts: 0, paintedPts: 0, unpaintedPts: 0, models: 0, source: "" });
const unit = (over: Partial<Project>): Project => ({ year: null, faction: "drukhari", unit: "u", state: "", pts: 100, models: 10, ...over });

const logs: TimeLog[] = [
  { project: "A", when: "2025", kind: "infantry", models: 10, hours: 2, source: "", year: 2025, base: "32mm" },
  { project: "B", when: "2025", kind: "infantry", models: 10, hours: 3, source: "", year: 2025, base: "32mm" },
  { project: "C", when: "2024", kind: "infantry", models: 10, hours: 4, source: "", year: 2024, base: "40mm" },
];

const data = (projects: Project[]): Collection => ({
  generatedAt: "2026-06-01T00:00:00Z",
  origin: "sheet",
  armies: [army("Drukhari"), army("craftworlds")],
  projects,
});

describe("backlogTime", () => {
  const wyches = unit({ unit: "wyches", state: "primed", models: 20, base: round(32), targetHours: 6 });
  const raider = unit({ unit: "raider", state: "", models: 1, base: round(32) });
  const venom = unit({ unit: "venom", state: "inked", models: 2, base: round(32), targetHours: 1.5 });
  const noBase = unit({ unit: "archon", state: "built", models: 3, pts: 80 });
  const guardians = unit({ faction: "craftworld", unit: "guardians", state: "base coated", models: 10, base: round(32) });
  const stray = unit({ faction: "night lord", unit: "terminators", state: "", models: 5, base: round(40) });
  const done = unit({ unit: "old", year: 2025, state: "painted", base: round(32) });
  const bt = backlogTime(data([wyches, raider, venom, noBase, guardians, stray, done]), logs, NOW);
  const samples = samplesFromTimeLogs(logs);
  const est = (p: Project) => estimateUnit(p, samples, NOW)!;

  it("estimates only backlog units, and only those with a base", () => {
    expect(bt.units.map((u) => u.project.unit)).toEqual(["wyches", "raider", "venom", "archon", "guardians", "terminators"]);
    expect(bt.byProject.get(wyches)?.estimate).toEqual(est(wyches));
    expect(bt.byProject.get(noBase)?.estimate).toBeNull();
    expect(bt.byProject.has(done)).toBe(false);
    expect(bt.noBase.map((u) => u.project.unit)).toEqual(["archon"]);
  });

  it("counts units with no base in models and points but not hours", () => {
    expect(bt.totals.units).toBe(6);
    expect(bt.totals.models).toBe(20 + 1 + 2 + 3 + 10 + 5);
    expect(bt.totals.pts).toBe(5 * 100 + 80);
    expect(bt.totals.estimated).toBe(5);
    expect(bt.totals.noBase).toBe(1);
    const full = [wyches, raider, venom, guardians, stray].reduce((n, p) => n + est(p).fullHours, 0);
    expect(bt.totals.full).toBeCloseTo(full);
  });

  it("works out the done share from remaining and full hours", () => {
    expect(bt.totals.doneShare).toBeCloseTo(1 - bt.totals.remaining / bt.totals.full);
    expect(bt.totals.doneShare).toBeGreaterThan(0);
  });

  it("groups by army, with stray factions in their own unlinked row, most hours left first", () => {
    const names = bt.armies.map((a) => a.name);
    expect(names).toContain("Drukhari");
    expect(names).toContain("craftworlds");
    expect(names).toContain("night lord");
    expect(bt.armies.find((a) => a.name === "night lord")?.slug).toBeUndefined();
    expect(bt.armies.find((a) => a.name === "Drukhari")?.slug).toBe("drukhari");
    for (let i = 1; i < bt.armies.length; i++) expect(bt.armies[i - 1].remaining).toBeGreaterThanOrEqual(bt.armies[i].remaining);
  });

  it("splits an army's hours left by state band, and adds up targets", () => {
    const d = bt.armies.find((a) => a.name === "Drukhari")!;
    expect(d.remainingByBand["built-primed"]).toBeCloseTo(est(wyches).remainingHours);
    expect(d.remainingByBand["not-started"]).toBeCloseTo(est(raider).remainingHours);
    expect(d.remainingByBand.detailing).toBeCloseTo(est(venom).remainingHours);
    const bands = Object.values(d.remainingByBand).reduce((n, h) => n + h, 0);
    expect(bands).toBeCloseTo(d.remaining);
    expect(d.targetHours).toBe(7.5);
    expect(d.targetCount).toBe(2);
    expect(d.noBase).toBe(1);
    expect(d.models).toBe(26);
    expect(d.remainingLow).toBeLessThanOrEqual(d.remaining);
    expect(d.remainingHigh).toBeGreaterThanOrEqual(d.remaining);
  });

  it("gives backlog by state in band order, with model shares adding to 1", () => {
    expect(bt.byState.map((r) => r.band)).toEqual(BANDS.map((b) => b.band));
    expect(bt.byState.reduce((n, r) => n + r.share, 0)).toBeCloseTo(1);
    const ns = bt.byState.find((r) => r.band === "not-started")!;
    expect(ns.units).toBe(2);
    expect(ns.models).toBe(6);
    const bp = bt.byState.find((r) => r.band === "built-primed")!;
    // The archon (built, no base) counts in models but adds no hours.
    expect(bp.models).toBe(23);
    expect(bp.hoursLeft).toBeCloseTo(est(wyches).remainingHours);
  });

  it("groups up next by step, biggest first, with no-base units last", () => {
    const steps = bt.upNext.map((g) => g.step);
    expect(new Set(steps)).toEqual(new Set(["Airbrush", "Build", "Detail", "Prime", "Ink"]));
    for (let i = 1; i < bt.upNext.length; i++) expect(bt.upNext[i - 1].hoursLeft).toBeGreaterThanOrEqual(bt.upNext[i].hoursLeft);
    const build = bt.upNext.find((g) => g.step === "Build")!;
    expect(build.units.map((u) => u.project.unit)).toEqual(["terminators", "raider"]);
    const prime = bt.upNext.find((g) => g.step === "Prime")!;
    expect(prime.noBase).toBe(1);
    expect(prime.hoursLeft).toBe(0);
  });

  it("handles an empty backlog", () => {
    const empty = backlogTime(data([done]), logs, NOW);
    expect(empty.units).toEqual([]);
    expect(empty.totals.full).toBe(0);
    expect(empty.totals.doneShare).toBe(0);
    expect(empty.byState.every((r) => r.share === 0)).toBe(true);
    expect(empty.upNext).toEqual([]);
    expect(totalsFor([]).remaining).toBe(0);
  });
});

describe("hoursText", () => {
  it("rounds to whole hours from 10 up and one decimal below", () => {
    expect(hoursText(176.4)).toBe("176");
    expect(hoursText(1234.6)).toBe("1,235");
    expect(hoursText(7.46)).toBe("7.5");
    expect(hoursText(0)).toBe("0");
  });
});
