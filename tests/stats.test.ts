import { describe, expect, it } from "vitest";
import { armyModelSplit, fillYears, forecastNextYear, fullYearPace, hoursPerModel, outputByYear, torontoDate, yearVsBacklog } from "../src/lib/stats";
import type { Project, TimeLog } from "../src/lib/types";

const p = (year: number | null, faction: string, pts: number, models: number, unit = "u"): Project =>
  ({ year, faction, unit, state: "", pts, models });

describe("yearVsBacklog", () => {
  it("merges factions that differ only in case and splits this year from the backlog", () => {
    const rows = yearVsBacklog([p(2026, "tau", 90, 10), p(2026, "Tau", 85, 1), p(null, "tau", 50, 5), p(2025, "tau", 999, 99)], 2026);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ faction: "Tau", doneModels: 11, donePts: 175, backlogModels: 5, backlogPts: 50 });
  });
});

describe("outputByYear", () => {
  it("sums each year and leaves the backlog out", () => {
    expect(outputByYear([p(2025, "a", 10, 1), p(2023, "b", 5, 2), p(2025, "c", 1, 1), p(null, "d", 100, 100)])).toEqual([
      { year: 2023, pts: 5, models: 2 },
      { year: 2025, pts: 11, models: 2 },
    ]);
  });
});

describe("torontoDate", () => {
  it("changes year at midnight in Toronto, not in UTC", () => {
    expect(torontoDate("2027-01-01T01:05:34.317Z").toISOString()).toBe("2026-12-31T20:05:34.000Z");
    expect(torontoDate("2027-01-01T05:00:00Z").getUTCFullYear()).toBe(2027);
  });
});

describe("fullYearPace", () => {
  it("doubles a total read halfway through the year", () => {
    const mid = new Date(Date.UTC(2026, 0, 1) + (Date.UTC(2027, 0, 1) - Date.UTC(2026, 0, 1)) / 2);
    expect(fullYearPace(100, mid)).toBeCloseTo(200);
  });
});

describe("hoursPerModel", () => {
  it("weights by models painted rather than averaging projects", () => {
    const logs: TimeLog[] = [
      { project: "a", when: "", kind: "infantry", models: 100, hours: 25, source: "" },
      { project: "b", when: "", kind: "infantry", models: 10, hours: 10, source: "" },
    ];
    expect(hoursPerModel(logs)).toBeCloseTo(35 / 110);
  });
});

describe("fillYears", () => {
  it("fills gaps with zeros and runs up to this year", () => {
    expect(fillYears([{ year: 2023, pts: 5, models: 2 }, { year: 2025, pts: 11, models: 2 }], 2026).map((y) => [y.year, y.models])).toEqual([
      [2023, 2], [2024, 0], [2025, 2], [2026, 0],
    ]);
  });
});

describe("forecastNextYear", () => {
  const mid = new Date(Date.UTC(2026, 0, 1) + (Date.UTC(2027, 0, 1) - Date.UTC(2026, 0, 1)) / 2);
  it("averages the last 3 logged years, skipping gaps, with this year at its full-year pace", () => {
    const years = [
      { year: 2021, pts: 9999, models: 999 },
      { year: 2022, pts: 100, models: 10 },
      { year: 2024, pts: 300, models: 30 },
      { year: 2026, pts: 100, models: 10 },
    ];
    // 2022: 100, 2024: 300, 2026: 100 at mid-year -> 200 → avg 200; 2021 and the empty 2025 don't count
    expect(forecastNextYear(years, mid)).toEqual({ year: 2027, pts: 200, models: 20 });
  });
  it("uses this year's pace alone when it's the only year", () => {
    expect(forecastNextYear([{ year: 2026, pts: 100, models: 10 }], mid)).toEqual({ year: 2027, pts: 200, models: 20 });
  });
  it("keeps forecasting the new year until something is logged in it", () => {
    const years = [{ year: 2025, pts: 100, models: 10 }, { year: 2026, pts: 300, models: 30 }];
    const jan = new Date(Date.UTC(2027, 0, 2));
    expect(forecastNextYear(years, jan)).toEqual({ year: 2027, pts: 200, models: 20 });
    expect(forecastNextYear([...years, { year: 2027, pts: 1, models: 1 }], jan)?.year).toBe(2028);
  });
  it("returns null with nothing logged", () => {
    expect(forecastNextYear([], mid)).toBeNull();
  });
});

describe("armyModelSplit", () => {
  const armies = [
    { group: "eldar", army: "Harlequins", totalPts: 1975, paintedPts: 1140, unpaintedPts: 835, models: 61, source: "" },
    { group: "imperial", army: "Agents", totalPts: 6335, paintedPts: 875, unpaintedPts: 5460, models: 10, source: "" },
  ];
  const p = (year: number | null, faction: string, models: number) => ({ year, faction, unit: "u", state: "", pts: 0, models });
  const projects = [p(null, "Harlequin", 7), p(null, "harlequins", 3), p(2026, "Harlequin", 25), p(null, "Imperial Agents", 40)];

  it("counts the army's backlog rows as unpainted and the rest as painted", () => {
    expect(armyModelSplit(armies[0], armies, projects)).toEqual({ painted: 51, unpainted: 10 });
  });
  it("never counts more unpainted models than the army has", () => {
    expect(armyModelSplit(armies[1], armies, projects)).toEqual({ painted: 0, unpainted: 10 });
  });
  it("counts everything as painted with no backlog", () => {
    expect(armyModelSplit(armies[0], armies, [])).toEqual({ painted: 61, unpainted: 0 });
  });
});
