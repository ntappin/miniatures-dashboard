import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  diffRows,
  gridToPrior,
  parseFactionPage,
  parseFactions,
  parseVersion,
  unitsToGrid,
  UNITS_HEADER,
} from "../src/lib/mfm";

const fixture = (name: string) => readFileSync(resolve(__dirname, "fixtures", name), "utf8");
const page = fixture("mfm-faction.html");

describe("parseFactions", () => {
  it("reads slug and name for each faction once, ignoring other links", () => {
    expect(parseFactions(fixture("mfm-home.html"))).toEqual([
      { slug: "dark-angels", name: "Dark Angels" },
      { slug: "death-guard", name: "Death Guard" },
      { slug: "emperors-children", name: "Emperor's Children" },
    ]);
  });
});

describe("parseFactionPage", () => {
  const { version, rows, problems } = parseFactionPage(page, "Death Guard");
  const find = (unit: string) => rows.filter((r) => r.unit === unit);

  it("reads the version", () => {
    expect(version).toBe("v1.6");
    expect(parseVersion(fixture("mfm-home.html"))).toBe("v1.6");
  });

  it("has no problems on a well-formed page", () => {
    expect(problems).toEqual([]);
  });

  it("stitches streamed names and prices back in", () => {
    expect(find("BIOLOGUS PUTRIFIER")).toEqual([
      {
        faction: "Death Guard",
        unit: "BIOLOGUS PUTRIFIER",
        models: 1,
        points: 60,
        baseTierLabel: "YOUR UNIT COSTS",
        legends: false,
        mfmDelta: 0,
      },
    ]);
  });

  it("keeps only the base tier", () => {
    expect(find("PLAGUE MARINES").map((r) => [r.models, r.points, r.baseTierLabel])).toEqual([
      [3, 115, "YOUR 1ST TO 2ND UNITS COST"],
      [5, 185, "YOUR 1ST TO 2ND UNITS COST"],
      [10, 370, "YOUR 1ST TO 2ND UNITS COST"],
    ]);
  });

  it("reads the current price, not the change, on repriced units", () => {
    expect(find("DEATHSHROUD TERMINATORS").map((r) => [r.models, r.points, r.mfmDelta])).toEqual([
      [3, 150, 60],
      [6, 305, 90],
    ]);
    expect(find("EMPEROR'S CHILDREN TEST UNIT").map((r) => [r.points, r.mfmDelta])).toEqual([[80, -10]]);
  });

  it("flags Legends units", () => {
    expect(find("DEATH GUARD CHAOS LORD").map((r) => [r.points, r.legends])).toEqual([[65, true]]);
    expect(rows.filter((r) => r.legends)).toHaveLength(1);
  });

  it("ignores detachments and enhancements", () => {
    expect(rows.some((r) => r.unit.includes("CHAMPIONS") || r.unit.includes("Cornucophagus"))).toBe(false);
  });

  it("drops repeated identical cards", () => {
    expect(find("CHAOS SPAWN")).toHaveLength(1);
  });

  it("does not take the leader list as a unit", () => {
    expect(rows.filter((r) => r.unit === "PLAGUE MARINES")).toHaveLength(3);
  });

  it("reports a problem when the placeholders can't be filled", () => {
    const broken = page.replace(/<div hidden id="S:3">.*?<\/div><\/div>/s, "");
    expect(parseFactionPage(broken, "Death Guard").problems.length).toBeGreaterThan(0);
  });

  it("throws when there's no version", () => {
    expect(() => parseFactionPage("<html></html>", "X")).toThrow(/version/);
  });
});

describe("sheet rows", () => {
  const { rows } = parseFactionPage(page, "Death Guard");

  it("writes a header and one row per unit and model count", () => {
    const grid = unitsToGrid(rows, "v1.6", "2026-11-13T00:00:00Z");
    expect(grid[0]).toEqual([...UNITS_HEADER]);
    expect(grid).toHaveLength(rows.length + 1);
    // Legends sort after regular units.
    expect(grid[grid.length - 1][1]).toBe("DEATH GUARD CHAOS LORD");
    expect(grid[grid.length - 1][5]).toBe("TRUE");
  });

  it("round-trips through the sheet and diffs", () => {
    const grid = unitsToGrid(rows, "v1.6", "t0").map((r) => r.map(String));
    const prior = gridToPrior(grid);
    expect(diffRows(prior, rows, "v1.6", "t1")).toEqual([]);

    const next = rows
      .filter((r) => r.unit !== "CHAOS SPAWN")
      .map((r) => (r.unit === "BIOLOGUS PUTRIFIER" ? { ...r, points: 70 } : r))
      .concat({ ...rows[0], unit: "NEW UNIT" });
    expect(diffRows(prior, next, "v1.7", "t1")).toEqual([
      ["v1.7", "t1", "Death Guard", "BIOLOGUS PUTRIFIER", 1, "changed", 60, 70],
      ["v1.7", "t1", "Death Guard", "NEW UNIT", rows[0].models, "added", "", rows[0].points],
      ["v1.7", "t1", "Death Guard", "CHAOS SPAWN", 2, "removed", 80, ""],
    ]);
  });

  it("treats a missing or empty units tab as no prior data", () => {
    expect(gridToPrior([])).toEqual([]);
    expect(gridToPrior([["something", "else"]])).toEqual([]);
  });
});

// Real MFM pages saved locally in tests/fixtures/real/ (git-ignored: GW content, never committed).
// Skipped when they aren't there, e.g. in CI.
const realDir = resolve(__dirname, "fixtures", "real");
const hasReal = (() => {
  try {
    readFileSync(resolve(realDir, "death-guard.html"));
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasReal)("real MFM pages (local only)", () => {
  const real = (n: string) => readFileSync(resolve(realDir, n), "utf8");

  it("reads every faction from the homepage", () => {
    expect(parseFactions(real("home.html")).length).toBeGreaterThanOrEqual(30);
  });

  it.each(["death-guard", "adeptus-custodes", "imperial-agents"])("parses %s cleanly", (slug) => {
    const p = parseFactionPage(real(`${slug}.html`), slug);
    expect(p.problems).toEqual([]);
    expect(p.rows.length).toBeGreaterThan(20);
    expect(p.rows.every((r) => r.points > 0 && r.models > 0)).toBe(true);
    expect(p.rows.some((r) => r.legends)).toBe(true);
  });

  it("reads current points on repriced units", () => {
    const allarus = parseFactionPage(real("adeptus-custodes.html"), "Adeptus Custodes").rows.filter(
      (r) => r.unit === "ALLARUS CUSTODIANS",
    );
    expect(allarus.map((r) => [r.models, r.points])).toEqual([
      [2, 180],
      [3, 270],
    ]);
  });
});
