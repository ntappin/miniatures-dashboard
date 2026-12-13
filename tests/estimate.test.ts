import { describe, expect, it } from "vitest";
import {
  closenessWeight,
  doneShare,
  estimateUnit,
  footprint,
  nextStep,
  parseBaseLabel,
  recencyWeight,
  sampleWeight,
  samplesFromTimeLogs,
  stateBand,
  sumEstimates,
  type Estimate,
  type TimeSample,
} from "../src/lib/estimate";
import type { Project, TimeLog, UnitBase } from "../src/lib/types";

const NOW = new Date(2026, 5, 1);

const round = (mm: number): UnitBase => ({ kind: "round", label: `${mm}mm`, widthMm: mm, from: "guide" });
const fp32 = footprint(round(32));

const unit = (over: Partial<Project> = {}): Project => ({
  year: null,
  faction: "Aeldari",
  unit: "Guardians",
  state: "",
  pts: 100,
  models: 10,
  base: round(32),
  ...over,
});

const sample = (minutesPerModel: number, over: Partial<TimeSample> = {}): TimeSample => ({
  label: `s${minutesPerModel}`,
  year: 2026,
  models: 10,
  minutesPerModel,
  footprint: fp32,
  source: "time-log",
  ...over,
});

/** The real time-logs.json entries, with base/year/averagesOnly filled as spec section 3 says. */
const REAL_LOGS: TimeLog[] = [
  { project: "Mechanicus first push", when: "Feb 2023", kind: "infantry", models: 121, hours: 30.25, source: "", base: "32mm", year: 2023 },
  { project: "Custodes block painting", when: "Jun–Jul", kind: "infantry", models: 39, hours: 20, source: "", base: "40mm" },
  { project: "Craftworld infantry batch", when: "2025", kind: "infantry", models: 67, hours: 18.5, source: "", base: "32mm", year: 2025 },
  { project: "Stormtoads batch", when: "2025", kind: "infantry", models: 35, hours: 11.83, source: "", base: "40mm", year: 2025 },
  { project: "Night Goblins army", when: "2026", kind: "infantry", models: 271, hours: 23.5, source: "", base: "25mm", year: 2026, averagesOnly: true },
  { project: "Knights (3 knights, 8 armigers)", when: "Nov–Dec 2023", kind: "knight", models: 11, hours: 39, source: "", base: "Hull", year: 2023 },
];

describe("doneShare, stateBand and nextStep", () => {
  const table: [string, number, string, string][] = [
    ["", 0, "not-started", "Build"],
    ["unbuilt", 0, "not-started", "Build"],
    ["printed", 0, "not-started", "Build"],
    ["built", 0.1, "built-primed", "Prime"],
    ["primed", 0.2, "built-primed", "Airbrush"],
    ["airbrush", 0.2, "built-primed", "Airbrush"],
    ["airbrushed", 0.35, "airbrushed-basecoated", "Paint armour / base coat"],
    ["paint armour", 0.35, "airbrushed-basecoated", "Paint armour / base coat"],
    ["base coated", 0.4, "airbrushed-basecoated", "Ink"],
    ["inked", 0.55, "detailing", "Detail"],
    ["painted", 0.85, "painted", "Finish"],
    ["playable", 0.85, "painted", "Finish"],
  ];
  it.each(table)("%j → share %d, band %s, next %s", (state, share, band, next) => {
    expect(doneShare(state)).toBe(share);
    expect(stateBand(state)).toBe(band);
    expect(nextStep(state)).toBe(next);
  });

  it("ignores case and extra spaces", () => {
    expect(doneShare("  Paint  Armour ")).toBe(0.35);
    expect(stateBand("INKED")).toBe("detailing");
  });

  it("treats an unknown state as not started", () => {
    expect(doneShare("Ultramarines")).toBe(0);
    expect(stateBand("Ultramarines")).toBe("not-started");
    expect(nextStep("Ultramarines")).toBe("Build");
  });
});

describe("footprint", () => {
  it("uses π·r² for round bases", () => {
    expect(footprint(round(32))).toBeCloseTo(Math.PI * 16 * 16);
  });
  it("uses π·a·b/4 for ovals", () => {
    expect(footprint({ kind: "oval", label: "75x42mm Oval", widthMm: 75, depthMm: 42, from: "guide" })).toBeCloseTo((Math.PI * 75 * 42) / 4);
  });
  it("uses the stand-ins for classes without a size", () => {
    const f = (kind: UnitBase["kind"]) => footprint({ kind, label: kind, from: "guide" });
    expect(f("flying-small")).toBe(2000);
    expect(f("flying-large")).toBe(6000);
    expect(f("hull")).toBe(8000);
    expect(f("unique")).toBe(40000);
  });
});

describe("parseBaseLabel", () => {
  it("reads round, oval, hull and flying labels", () => {
    expect(parseBaseLabel("32mm")).toMatchObject({ kind: "round", widthMm: 32 });
    expect(parseBaseLabel("60x35mm")).toMatchObject({ kind: "oval", widthMm: 60, depthMm: 35 });
    expect(parseBaseLabel("75x42mm Oval")).toMatchObject({ kind: "oval", widthMm: 75, depthMm: 42 });
    expect(parseBaseLabel("Hull")).toMatchObject({ kind: "hull" });
    expect(parseBaseLabel("Large Flying Base")).toMatchObject({ kind: "flying-large" });
    expect(parseBaseLabel("Small Flying Base")).toMatchObject({ kind: "flying-small" });
    expect(parseBaseLabel("")).toBeUndefined();
  });
});

describe("samplesFromTimeLogs", () => {
  const samples = samplesFromTimeLogs(REAL_LOGS);

  it("splits the Knights log into big knights and armigers", () => {
    const knights = samples.filter((s) => s.label.startsWith("Knights"));
    expect(knights).toHaveLength(2);
    const [big, armigers] = knights;
    expect(big).toMatchObject({ models: 3, minutesPerModel: 480, footprint: (Math.PI * 170 * 109) / 4, year: 2023 });
    expect(armigers).toMatchObject({ models: 8 });
    expect(armigers.footprint).toBeCloseTo(Math.PI * 50 * 50);
    expect(armigers.minutesPerModel).toBeCloseTo((39 * 60 - 3 * 480) / 8);
    expect(big.label).toMatch(/split/);
    expect(armigers.label).toMatch(/split/);
    // No time lost or gained in the split.
    expect(big.models * big.minutesPerModel + armigers.models * armigers.minutesPerModel).toBeCloseTo(39 * 60);
  });

  it("reads bases, years and the averages-only flag from the real logs", () => {
    expect(samples).toHaveLength(7);
    const mech = samples.find((s) => s.label === "Mechanicus first push")!;
    expect(mech).toMatchObject({ year: 2023, models: 121, footprint: fp32 });
    expect(mech.minutesPerModel).toBeCloseTo((30.25 * 60) / 121);
    expect(samples.find((s) => s.label === "Custodes block painting")!.year).toBeNull();
    expect(samples.find((s) => s.label === "Night Goblins army")!.averagesOnly).toBe(true);
  });

  it("reads a year from `when` when there is no year field, and gives no-base logs footprint 0", () => {
    const [s] = samplesFromTimeLogs([{ project: "x", when: "Mar 2024", kind: "infantry", models: 10, hours: 5, source: "" }]);
    expect(s).toMatchObject({ year: 2024, footprint: 0, minutesPerModel: 30 });
  });

  it("gives every model the same share when a knights log is too short for 480 min each", () => {
    const [big, arm] = samplesFromTimeLogs([{ project: "Knights (2 knights, 2 armigers)", when: "", kind: "knight", models: 4, hours: 10, source: "" }]);
    expect(big.minutesPerModel).toBe(150);
    expect(arm.minutesPerModel).toBe(150);
  });
});

describe("estimateUnit", () => {
  it("returns null for a unit with no base", () => {
    expect(estimateUnit(unit({ base: undefined }), [sample(10)], NOW)).toBeNull();
  });

  it("uses the median of close matches and scales by models and state", () => {
    const e = estimateUnit(unit({ state: "primed", targetHours: 3 }), [sample(10), sample(20), sample(30)], NOW)!;
    expect(e.minutesPerModel).toBe(20);
    expect(e.fullHours).toBeCloseTo((20 * 10) / 60);
    expect(e.remainingHours).toBeCloseTo(e.fullHours * 0.8);
    expect(e.remainingLow).toBeCloseTo(e.lowHours * 0.8);
    expect(e.remainingHigh).toBeCloseTo(e.highHours * 0.8);
    expect(e.doneShare).toBe(0.2);
    expect(e.lowHours).toBeLessThan(e.fullHours);
    expect(e.highHours).toBeGreaterThan(e.fullHours);
    expect(e.confidence).toBe("ok");
    expect(e.sizeLabel).toBe("32mm");
    expect(e.targetHours).toBe(3);
    expect(e.matches).toHaveLength(3);
  });

  it("never lets the target change the estimate", () => {
    const s = [sample(10), sample(20), sample(30)];
    const a = estimateUnit(unit(), s, NOW)!;
    const b = estimateUnit(unit({ targetHours: 40 }), s, NOW)!;
    expect(b.fullHours).toBe(a.fullHours);
  });

  it("lets newer samples pull the median their way", () => {
    const same = [sample(10, { year: 2026 }), sample(20, { year: 2026 }), sample(30, { year: 2026 })];
    const oldHigh = [sample(10, { year: 2026 }), sample(20, { year: 2016 }), sample(30, { year: 2016 })];
    const evenMedian = estimateUnit(unit(), same, NOW)!.minutesPerModel;
    const weightedMedian = estimateUnit(unit(), oldHigh, NOW)!.minutesPerModel;
    expect(evenMedian).toBe(20);
    expect(weightedMedian).toBe(10);
  });

  it("lets samples closer in size pull the median their way", () => {
    const near = footprint(round(40)); // about 1.56× a 32mm base, so within the match ratio
    const e = estimateUnit(unit(), [sample(10), sample(12), sample(30, { footprint: near }), sample(40, { footprint: near })], NOW)!;
    // With equal weights the median would be (12 + 30) / 2 = 21. The two 32mm samples count about double, so 12 wins.
    expect(e.minutesPerModel).toBe(12);
  });

  it("counts an unknown year as 3 years old", () => {
    const a = estimateUnit(unit(), [sample(10), sample(20), sample(30, { year: null })], NOW)!;
    const b = estimateUnit(unit(), [sample(10), sample(20), sample(30, { year: 2023 })], NOW)!;
    expect(a.minutesPerModel).toBeCloseTo(b.minutesPerModel);
  });

  it("skips averagesOnly samples for matching", () => {
    const e = estimateUnit(unit(), [sample(10), sample(20), sample(30), sample(999, { averagesOnly: true })], NOW)!;
    expect(e.minutesPerModel).toBe(20);
    expect(e.matches.some((m) => m.averagesOnly)).toBe(false);
  });

  it("falls back to the overall average of every sample, averagesOnly included, when none have a size", () => {
    const e = estimateUnit(
      unit(),
      [sample(10, { footprint: 0, models: 10 }), sample(40, { averagesOnly: true, models: 30 })],
      NOW,
    )!;
    expect(e.minutesPerModel).toBeCloseTo((10 * 10 + 40 * 30) / 40);
    expect(e.lowHours).toBeCloseTo(e.fullHours * 0.7);
    expect(e.highHours).toBeCloseTo(e.fullHours * 1.4);
    expect(e.confidence).toBe("low");
  });

  it("is low confidence with fewer than 3 matches within 1.7×, and tops up with the next closest", () => {
    const far = footprint(round(60)); // more than 1.7× a 32mm base
    const e = estimateUnit(unit(), [sample(10), sample(20), sample(90, { footprint: far }), sample(99, { footprint: far * 10 })], NOW)!;
    expect(e.confidence).toBe("low");
    expect(e.matches.map((m) => m.minutesPerModel)).toEqual([10, 20, 90]);
  });

  it("uses ×0.7 and ×1.4 when there are fewer than 3 samples in all", () => {
    const e = estimateUnit(unit(), [sample(10), sample(20)], NOW)!;
    expect(e.minutesPerModel).toBe(15);
    expect(e.lowHours).toBeCloseTo(e.fullHours * 0.7);
    expect(e.highHours).toBeCloseTo(e.fullHours * 1.4);
    expect(e.confidence).toBe("low");
  });

  it("uses ×0.7 and ×1.4 when fewer than 3 samples are within 1.7×, even after topping up to 3", () => {
    const far = footprint(round(60));
    const e = estimateUnit(unit(), [sample(10), sample(20), sample(90, { footprint: far })], NOW)!;
    expect(e.matches).toHaveLength(3);
    expect(e.lowHours).toBeCloseTo(e.fullHours * 0.7);
    expect(e.highHours).toBeCloseTo(e.fullHours * 1.4);
  });

  it("uses the weighted 25th and 75th percentiles when 3 or more samples are within 1.7×", () => {
    const e = estimateUnit(unit({ models: 60 }), [sample(10), sample(20), sample(30), sample(40)], NOW)!;
    expect(e.minutesPerModel).toBe(25);
    expect(e.lowHours).toBeCloseTo((15 * 60) / 60);
    expect(e.highHours).toBeCloseTo((35 * 60) / 60);
  });

  it("counts 25mm and 32mm as close", () => {
    const e = estimateUnit(unit({ base: round(25) }), [sample(10), sample(20), sample(30)], NOW)!;
    expect(e.confidence).toBe("ok");
    expect(e.matches).toHaveLength(3);
  });

  it("includes every sample tied with the last top-up, whatever order the logs are in", () => {
    const far = footprint(round(60));
    const list = [sample(10), sample(20), sample(90, { footprint: far }), sample(50, { footprint: far })];
    const a = estimateUnit(unit(), list, NOW)!;
    const b = estimateUnit(unit(), [...list].reverse(), NOW)!;
    expect(a.matches).toHaveLength(4);
    expect(b.minutesPerModel).toBe(a.minutesPerModel);
    expect(b.matches.map((m) => m.minutesPerModel).sort()).toEqual(a.matches.map((m) => m.minutesPerModel).sort());
  });

  it("gives the same estimates with the real logs reversed", () => {
    const fwd = samplesFromTimeLogs(REAL_LOGS);
    const rev = samplesFromTimeLogs([...REAL_LOGS].reverse());
    const bases: UnitBase[] = [round(25), round(32), round(40), round(60), round(100), { kind: "hull", label: "Hull", from: "guide" }, { kind: "flying-large", label: "Large Flying Base", from: "guide" }];
    for (const base of bases) {
      const a = estimateUnit(unit({ base }), fwd, NOW)!;
      const b = estimateUnit(unit({ base }), rev, NOW)!;
      expect([b.fullHours, b.lowHours, b.highHours]).toEqual([a.fullHours, a.lowHours, a.highHours]);
    }
  });

  it("doesn't put a 1-model Hull unit on the big-knight 480 min sample", () => {
    const hull: UnitBase = { kind: "hull", label: "Hull", from: "guide" };
    const e = estimateUnit(unit({ models: 1, base: hull }), samplesFromTimeLogs(REAL_LOGS), NOW)!;
    expect(e.minutesPerModel).toBeLessThan(480);
    expect(e.minutesPerModel).toBeLessThan(200);
  });

  it("is low confidence when the closest sample is more than 2× away", () => {
    const big = fp32 * 2.5;
    const e = estimateUnit(unit(), [sample(10, { footprint: big }), sample(20, { footprint: big }), sample(30, { footprint: big })], NOW)!;
    expect(e.confidence).toBe("low");
  });

  it("returns null when there are no samples at all", () => {
    expect(estimateUnit(unit(), [], NOW)).toBeNull();
  });

  it("puts a Questoris-size knight near the logged 480 min per model", () => {
    const questoris: UnitBase = { kind: "oval", label: "170x109mm Oval Base", widthMm: 170, depthMm: 109, from: "guide" };
    const e = estimateUnit(unit({ models: 1, base: questoris }), samplesFromTimeLogs(REAL_LOGS), NOW)!;
    expect(e.minutesPerModel).toBeGreaterThan(400);
    expect(e.minutesPerModel).toBeLessThanOrEqual(480);
    expect(e.confidence).toBe("low"); // only one sample within 1.7×
  });

  it("matches 32mm infantry to the real infantry logs, not knights or Night Goblins", () => {
    const e = estimateUnit(unit({ state: "primed" }), samplesFromTimeLogs(REAL_LOGS), NOW)!;
    expect(e.confidence).toBe("ok");
    expect(e.matches.map((m) => m.label).sort()).toEqual(
      ["Craftworld infantry batch", "Custodes block painting", "Mechanicus first push", "Stormtoads batch"].sort(),
    );
  });
});

describe("weights", () => {
  it("halves recency every 2 years and treats no year as 3 years old", () => {
    expect(recencyWeight(2026, 2026)).toBe(1);
    expect(recencyWeight(2024, 2026)).toBe(0.5);
    expect(recencyWeight(null, 2026)).toBeCloseTo(0.5 ** 1.5);
  });

  it("halves closeness at every 1.7× step, bigger or smaller", () => {
    expect(closenessWeight(1000, 1000)).toBe(1);
    expect(closenessWeight(1000, 1700)).toBeCloseTo(0.5);
    expect(closenessWeight(1700, 1000)).toBeCloseTo(0.5);
    expect(closenessWeight(1000, 2890)).toBeCloseTo(0.25);
  });

  it("multiplies recency and closeness", () => {
    expect(sampleWeight(sample(10, { year: 2024, footprint: 1700 }), 1000, 2026)).toBeCloseTo(0.25);
  });
});

describe("sumEstimates", () => {
  it("adds each figure up", () => {
    const e = (full: number, low: number, high: number, remaining: number, remainingLow: number, remainingHigh: number) =>
      ({ fullHours: full, lowHours: low, highHours: high, remainingHours: remaining, remainingLow, remainingHigh }) as Estimate;
    expect(sumEstimates([e(10, 7, 14, 5, 3, 7), e(2, 1, 3, 2, 1, 3)])).toEqual({ full: 12, low: 8, high: 17, remaining: 7, remainingLow: 4, remainingHigh: 10 });
    expect(sumEstimates([])).toEqual({ full: 0, low: 0, high: 0, remaining: 0, remainingLow: 0, remainingHigh: 0 });
  });
});
