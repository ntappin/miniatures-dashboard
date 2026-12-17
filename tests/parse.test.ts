import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findArmyTabUnit, isKnownState, parseArmies, parseArmyTab, parseArmyTabPainted, parseCsv, gunplaStage, parseGunpla, parseRoughDate, parseProjects, parseProjectsDetailed, targetHours } from "../src/lib/parse";

const fixture = (name: string) => parseCsv(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("parseArmies", () => {
  const armies = parseArmies(fixture("eleventh.csv"));

  it("reads every army in the faction table and stops at the first blank row", () => {
    expect(armies.map((a) => a.army)).toEqual([
      "craftworlds", "Harlequins", "Drukhari", "First Born night lords", "Mystical mechanicus",
      "heresy imperial knights", "custodes", "Agents", "Night Goblins", "Votann",
    ]);
  });

  it("reads points, models and source as given", () => {
    expect(armies[7]).toEqual({
      group: "imperial", army: "Agents", totalPts: 4820, paintedPts: 905, unpaintedPts: 3915, models: 214, source: "mix",
    });
  });

  it("matches the totals the sheet shows in its first row", () => {
    expect(armies.reduce((s, a) => s + a.totalPts, 0)).toBe(52324);
    expect(armies.reduce((s, a) => s + a.paintedPts, 0)).toBe(37613);
    expect(armies.reduce((s, a) => s + a.models, 0)).toBe(1597);
  });

  it("says what is wrong when the header is missing", () => {
    expect(() => parseArmies([["faction", "totals"]])).toThrow(/header/);
  });
});

describe("parseProjects", () => {
  const projects = parseProjects(fixture("in-progress.csv"));

  it("keeps rows that name a unit and skips helper rows", () => {
    expect(projects.map((p) => p.unit)).toEqual([
      "Voidweaver", "all", "windriders", "breachers", "devilfish", "howling banshees", "ministorum priest", "venoms",
    ]);
  });

  it("treats a blank year as backlog", () => {
    const priest = projects.find((p) => p.unit === "ministorum priest");
    expect(priest).toMatchObject({ year: null, faction: "imperial agents", pts: 0, models: 2 });
  });

  it("reads numbers with thousands separators", () => {
    expect(projects.find((p) => p.unit === "venoms")?.pts).toBe(1200);
  });

  it("reads the year, state and size of a finished unit", () => {
    expect(projects.find((p) => p.unit === "breachers")).toEqual({
      year: 2026, faction: "tau", unit: "breachers", state: "done", pts: 90, models: 10,
    });
  });
});

describe("army tab standard block", () => {
  // The four-column block every army tab now starts with: unit (GW name), models, base size, status.
  it("reads the unit name and model count from the standard block", () => {
    const units = parseArmyTab("Night Lords", [
      ["unit (GW name)", "models", "base size", "status"],
      ["", "", "", ""],
      ["Contemptor-Achillus Dreadnought", "2", "60mm", "painted"],
      ["Dreadnought", "5", "60mm", ""],
      ["Hand of the Archon", "0", "", "unpainted"],
    ]);
    expect(units).toEqual([
      { tab: "Night Lords", unit: "Contemptor-Achillus Dreadnought", models: 2 },
      { tab: "Night Lords", unit: "Dreadnought", models: 5 },
    ]);
  });
});

describe("filling gaps from the army tabs", () => {
  // Rows and tab entries as they are on the real sheet.
  const units = [
    ...parseArmyTab("Harlequin", [
      ["", "count", "game role"],
      ["troupe master", "1", "HQ"],
      ["solitaire", "1", "Elite"],
      ["death jesters", "1", "Elite"],
    ]),
    ...parseArmyTab("big knights", [
      ["model", "model count", "unit cost"],
      ["Cerastus Knight Atrapos", "1", "420"],
      ["Canis Rex", "1", "415"],
      ["Armiger Moirax", "6", "150"],
    ]),
    ...parseArmyTab("Imperial Agents", [
      ["model", "model count"],
      ["Vindicare Assassin", "1"],
      ["Imperial Rhino", "1"],
      ["Stormraven Gunship", "1"],
    ]),
  ];
  const grid = [
    ["year completed", "faction", "unit", "current state", "pts in the works", "model count"],
    ["2024", "Harlequin", "death jesters", "done", "70", "Elite"],
    ["2024", "", "Canis Rex", "", "375", "1"],
    ["2024", "", "vindicaire", "", "0", ""],
    ["2026", "chaos", "Possessed", "playable", "", "5"],
    ["9263", "imperial agents", "rhino", "primed", "80", "1"],
    ["281", "imperial agents", "grey knight Stormraven Gunship", "partially primed", "280", "1"],
    ["notes", "craftworld", "something odd", "", "", "1"],
    ["2024", "", "mystery unit", "", "10", "1"],
  ];
  const { projects, warnings } = parseProjectsDetailed(grid, units);

  it("reads model counts and names from columns A and B only", () => {
    expect(units.map((u) => u.unit)).toContain("Armiger Moirax");
    expect(units.find((u) => u.unit === "Armiger Moirax")?.models).toBe(6);
    expect(units.some((u) => /model|count/i.test(u.unit))).toBe(false);
  });

  it("takes a missing faction and model count from the tab the unit is listed on", () => {
    expect(projects.find((p) => p.unit === "death jesters")).toMatchObject({ faction: "Harlequin", models: 1, pts: 70 });
    expect(projects.find((p) => p.unit === "Canis Rex")).toMatchObject({ faction: "big knights", models: 1, pts: 375 });
    expect(projects.find((p) => p.unit === "vindicaire")).toMatchObject({ faction: "Imperial Agents", models: 1, pts: 0 });
  });

  it("keeps what the in progress tab says when it says something", () => {
    expect(projects.find((p) => p.unit === "Possessed")).toMatchObject({ faction: "chaos", pts: 0, models: 5 });
  });

  it("leaves out rows whose year isn't a year and says so", () => {
    expect(projects.some((p) => p.unit === "rhino" || p.unit.includes("Stormraven"))).toBe(false);
    expect(warnings.some((w) => w.includes('"9263"'))).toBe(true);
    expect(warnings.some((w) => w.includes('"281"'))).toBe(true);
  });

  it("skips text in the year column quietly, and flags units it can't place", () => {
    expect(warnings.some((w) => w.includes("something odd"))).toBe(false);
    expect(warnings.some((w) => w.startsWith("mystery unit"))).toBe(true);
    expect(projects.some((p) => p.unit === "mystery unit")).toBe(false);
  });

  it("only matches one entry, allowing a one-letter typo", () => {
    expect(findArmyTabUnit("vindicaire", units)?.unit).toBe("Vindicare Assassin");
    const lancer = { tab: "big knights", unit: "Cerastus Knight Lancer", models: 1 };
    expect(findArmyTabUnit("cerastus knight", [...units, lancer])).toBeUndefined();
  });

  it("works the same through parseProjects", () => {
    expect(parseProjects(grid, units)).toEqual(projects);
  });
});

describe("parseGunpla", () => {
  // Rows as they are on the gunpla tab.
  const grid = [
    ["", "", "", "", "", "", "", ""],
    ["40k unit", "scale", "series", "count", "status", "gunplay fandom", "release year", "next steps"],
    ["Barbatos", "MGSD", "IBO", "1", "painted", "", "2023", "dissassemble, panel line"],
    ["gusion", "hg", "IBO", "1", "done", "", "2015", "done"],
    ["RX-93 Gundam 7-Eleven", "EG", "UC", "1", "built and stickered", "", "2020", ""],
    ["Jesta Cannon Clear", "MG", "Unicorn", "1", "unbuilt", "", "2015", ""],
    ["RMS-108 Marasai", "hg", "UC", "1", "given away", "", "2005", ""],
    ["YM-02 Kenbu", "1/144", "AMAIM", "1", "built", "", "2021", "paint"],
    ["", "", "", "", "", "left/top", "", ""],
  ];
  const kits = parseGunpla(grid);

  it("reads every kit row below the header", () => {
    expect(kits.map((k) => k.name)).toEqual(["Barbatos", "gusion", "RX-93 Gundam 7-Eleven", "Jesta Cannon Clear", "RMS-108 Marasai", "YM-02 Kenbu"]);
  });
  it("tidies grades and keeps scales as written", () => {
    expect(kits.map((k) => k.grade)).toEqual(["MGSD", "HG", "EG", "MG", "HG", "1/144"]);
  });
  it("reads the status as a stage", () => {
    expect(kits.map((k) => k.stage)).toEqual(["painted", "painted", "built", "unbuilt", "gone", "built"]);
  });
  it("returns nothing without a header", () => {
    expect(parseGunpla([["a", "b"]])).toEqual([]);
  });
});

describe("parseRoughDate", () => {
  it("reads years, months and full dates", () => {
    expect(parseRoughDate("2024")).toBe("2024-01-01");
    expect(parseRoughDate("2024", true)).toBe("2024-12-31");
    expect(parseRoughDate("Mar 2025")).toBe("2025-03-01");
    expect(parseRoughDate("march 2025", true)).toBe("2025-03-31");
    expect(parseRoughDate("2025-02", true)).toBe("2025-02-28");
    expect(parseRoughDate("2025-03-14")).toBe("2025-03-14");
    expect(parseRoughDate("3/14/2025")).toBe("2025-03-14");
  });
  it("reads Sheets date serials", () => {
    expect(parseRoughDate("45730")).toBe("2025-03-14");
  });
  it("ignores text that isn't a date", () => {
    expect(parseRoughDate("")).toBeUndefined();
    expect(parseRoughDate("hold")).toBeUndefined();
    expect(parseRoughDate("2019/2018")).toBeUndefined();
  });
});

describe("parseGunpla build dates", () => {
  it("reads the date built and date painted columns", () => {
    const kits = parseGunpla([
      ["40k unit", "scale", "series", "count", "status", "date built", "date painted", "", "gunplay fandom", "release year"],
      ["Barbatos", "MGSD", "IBO", "1", "painted", "Jul 15, 2025", "Jul 15, 2025", "", "", "2023"],
      ["gusion", "hg", "IBO", "1", "painted", "Dec 25 2024", "March 4, 2025", "", "", "2015"],
      ["Cup Noodle", "1:1", "ramen", "1", "built", "April 5 2025", "", "", "", "2021"],
      ["rx78 v3", "MG", "UC", "1", "built", "45669", "", "", "", "2013"],
      ["vf-21", "hg", "macross", "1", "built", "", "", "", "", "2024"],
    ]);
    expect(kits.map((k) => [k.built, k.painted])).toEqual([
      ["2025-07-15", "2025-07-15"],
      ["2024-12-25", "2025-03-04"],
      ["2025-04-05", undefined],
      ["2025-01-12", undefined],
      [undefined, undefined],
    ]);
    expect(kits[0].release).toBe("2023");
  });
});

describe("gunplaStage", () => {
  it("reads the in-progress steps between unbuilt, built and painted", () => {
    expect(["unbuilt", "building", "built", "built and stickered", "painting", "painted", "done", "given away", ""].map(gunplaStage)).toEqual([
      "unbuilt", "building", "built", "built", "painting", "painted", "painted", "gone", "unbuilt",
    ]);
  });
});

describe("backlog targets and states", () => {
  const units = parseArmyTab("Indomitus kill team", [
    ["model", "model count"],
    ["Aggressors", "3"],
    ["Eradicators", "3"],
  ]);
  const grid = [
    ["year completed", "faction", "unit", "current state", "pts in the works", "model count", "next step", "time estimate", "minutes/model"],
    ["", "craftworld", "wraithguard", "primed", "170", "5", "", "6", "72"],
    ["", "imperial agents", "Grey knight characters", "Built", "300", "4", "", "78.0", ""],
    ["", "drukhari", "wracks", "", "50", "5", "", "0", ""],
    ["", "drukhari", "venoms", "base coated", "130", "2", "", "soon", ""],
    ["", "Indomitus kill team", "intercessor sergeant", "Aggressors", "", "1", "", "", ""],
    ["", "Indomitus kill team", "lieutenant", "heavy intercessors", "", "1", "", "", ""],
    ["2025", "craftworld", "windriders", "done", "480", "18", "done", "1h", "20"],
  ];
  const { projects, warnings } = parseProjectsDetailed(grid, units);
  const find = (u: string) => projects.find((p) => p.unit === u);

  it("reads column H as hours when it's a sensible number", () => {
    expect(find("wraithguard")?.targetHours).toBe(6);
  });

  it("warns about a target that doesn't look like hours, and leaves it off", () => {
    expect(find("Grey knight characters")?.targetHours).toBeUndefined();
    expect(warnings).toContain('Grey knight characters: target "78.0" in column H doesn\'t look like hours');
    expect(warnings).toContain('wracks: target "0" in column H doesn\'t look like hours');
    expect(warnings).toContain('venoms: target "soon" in column H doesn\'t look like hours');
  });

  it("only reads targets on backlog rows", () => {
    expect(find("windriders")?.targetHours).toBeUndefined();
    expect(warnings.some((w) => w.startsWith("windriders"))).toBe(false);
  });

  it("accepts known states in any case, and a blank state", () => {
    expect(warnings.some((w) => /wraithguard: state|Grey knight characters: state|wracks: state|venoms: state/.test(w))).toBe(false);
  });

  it("warns when the state column holds a unit name", () => {
    expect(warnings).toContain('intercessor sergeant: state "Aggressors" looks like a unit name, not a state');
    expect(warnings).toContain('lieutenant: state "heavy intercessors" isn\'t one the time estimate knows (is it a unit name?)');
    expect(find("lieutenant")?.state).toBe("heavy intercessors");
  });
});

describe("targetHours and isKnownState", () => {
  it("keeps numbers above 0 and up to 40", () => {
    expect([targetHours("2.5"), targetHours("40"), targetHours("40.5"), targetHours("0"), targetHours(""), targetHours("-1")]).toEqual([
      2.5, 40, undefined, undefined, undefined, undefined,
    ]);
  });
  it("knows the states the estimate uses", () => {
    expect(["", "Primed", "paint  armour", "playable", "done", "pastel/blue"].map(isKnownState)).toEqual([true, true, true, true, false, false]);
  });
});

describe("parseArmyTabPainted", () => {
  it("keeps only painted rows with a model count, and reads the base", () => {
    const grid = [
      ["unit (GW name)", "models", "base size", "status"],
      ["Scourges", "14", "32mm", "painted"],
      ["Haemonculus", "0", "25mm", "painted"],
      ["Archon", "2", "25mm", "unpainted"],
      ["Voidraven Bomber", "1", "120x92mm Oval Base", "painted"],
    ];
    expect(parseArmyTabPainted("Dark Eldar", grid)).toEqual([
      { tab: "Dark Eldar", unit: "Scourges", models: 14, base: "32mm" },
      { tab: "Dark Eldar", unit: "Voidraven Bomber", models: 1, base: "120x92mm Oval Base" },
    ]);
  });

  it("treats 'complete' as painted, as the Craftworld tab does", () => {
    const grid = [
      ["unit (GW name)", "models", "base size", "status"],
      ["The Yncarne", "1", "80mm", "complete"],
      ["Avatar of Khaine", "1", "80mm", "playable"],
    ];
    expect(parseArmyTabPainted("Craftworld", grid)).toEqual([
      { tab: "Craftworld", unit: "The Yncarne", models: 1, base: "80mm" },
    ]);
  });

  it("reads the Votann layout from its header row (models in C, status in E, base in F)", () => {
    const grid = [
      ["", "", "28"],
      ["", "model", "model count", "496", "current status", "base size", "next steps"],
      ["Exo-Suit Guard", "EINHYR HEARTHGUARD", "5", "75", "painted", "32", "base"],
      ["Dwarf Champion", "EINHYR champion", "1", "52", "printed", "40", "assemble and paint"],
      ["Berserkers", "CTHONIAN BESERKS", "5", "75", "painted", "28+50", "base"],
    ];
    expect(parseArmyTabPainted("Votann", grid)).toEqual([
      { tab: "Votann", unit: "Exo-Suit Guard", models: 5, base: "32" },
      { tab: "Votann", unit: "Berserkers", models: 5, base: "28+50" },
    ]);
  });
});
