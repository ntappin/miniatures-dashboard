import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BASES_HEADER, EXTRA_BASES_HEADER, parseBaseGuide, readBase, titleCase, toSheetRows } from "../src/lib/base-guide";
import { pdfPages } from "../scripts/pdf-pages";

// Made-up pages in the guide's layout. Not GW's text.
const pages = [
  "TOURNAMENT RULES\nSome rules about 32mm bases\n3",
  "BASE SIZE GUIDE\nLAST UPDATED: MARCH 2030\nWelcome to the guide.\nCONTENTS\nTest Faction ........ 14\n13",
  [
    "TEST FACTION",
    "UNIT BASE SIZE",
    "Test Squad 32mm",
    "Test Squad: Test Sergeant 28.5mm",
    "Test Walker 60x35.5mm Oval Base",
    "Test Tank Hull",
    "Test Jet Small Flying Base",
    "14",
  ].join("\n"),
  [
    "UNIT BASE SIZE",
    "Test Bomber Large Flying Base",
    "IMPERIAL ARMOUR",
    "Test Titan Unique",
    "Test Lander 170x109mm Oval Base",
    "15",
  ].join("\n"),
  ["EMPEROR’S TEST LEAGUES OF THE STARS", "UNIT BASE SIZE", "Test Lord’s Guard 40mm", "16"].join("\n"),
];

describe("parseBaseGuide", () => {
  const guide = parseBaseGuide(pages);
  const find = (unit: string) => guide.rows.find((r) => r.unit === unit);

  it("reads the version and skips the pages before the guide", () => {
    expect(guide.version).toBe("March 2030");
    expect(guide.rows.some((r) => r.unit.startsWith("Some rules"))).toBe(false);
    expect(guide.problems).toEqual([]);
    expect(guide.rows).toHaveLength(9);
  });

  it("reads each base form", () => {
    expect(find("Test Squad")).toEqual({ faction: "Test Faction", unit: "Test Squad", base: "32mm", kind: "round", widthMm: 32 });
    expect(find("Test Walker")).toMatchObject({ kind: "oval", widthMm: 60, depthMm: 35.5, base: "60x35.5mm Oval Base" });
    expect(find("Test Tank")).toEqual({ faction: "Test Faction", unit: "Test Tank", base: "Hull", kind: "hull" });
    expect(find("Test Jet")?.kind).toBe("flying-small");
    expect(find("Test Bomber")?.kind).toBe("flying-large");
    expect(find("Test Titan")?.kind).toBe("unique");
  });

  it("keeps the whole 'Unit: Model' text as the unit", () => {
    expect(find("Test Squad: Test Sergeant")).toMatchObject({ base: "28.5mm", widthMm: 28.5 });
  });

  it("carries the faction onto the next page and past sub-headings", () => {
    expect(find("Test Bomber")?.faction).toBe("Test Faction");
    expect(find("Test Lander")).toMatchObject({ faction: "Test Faction", widthMm: 170, depthMm: 109 });
  });

  it("starts a new faction at a heading, in title case with straight apostrophes", () => {
    expect(find("Test Lord's Guard")?.faction).toBe("Emperor's Test Leagues of the Stars");
  });

  it("ignores page numbers and reports lines it can't read", () => {
    const odd = parseBaseGuide([...pages, "UNIT BASE SIZE\nTest Thing on a big rock\n17"]);
    expect(odd.problems).toEqual(['page 6: "Test Thing on a big rock"']);
    expect(odd.rows).toHaveLength(9);
  });

  it("throws when there's no guide page", () => {
    expect(() => parseBaseGuide(["TEST FACTION\nUNIT BASE SIZE\nTest Squad 32mm"])).toThrow(/BASE SIZE GUIDE/);
  });
});

describe("readBase and titleCase", () => {
  it("puts the long side of an oval first", () => {
    expect(readBase("35.5x60mm Oval Base")).toEqual({ kind: "oval", widthMm: 60, depthMm: 35.5 });
    expect(readBase("on a rock")).toBeNull();
  });
  it("title-cases headings", () => {
    expect(titleCase("T'AU EMPIRE")).toBe("T'au Empire");
  });
});

describe("toSheetRows", () => {
  it("writes the header and one sorted row per unit, blanks for missing sizes", () => {
    const grid = toSheetRows(parseBaseGuide(pages), "2030-03-01T00:00:00.000Z");
    expect(grid[0]).toEqual([...BASES_HEADER]);
    expect(grid).toHaveLength(10);
    expect(grid.find((r) => r[1] === "Test Tank")).toEqual([
      "Test Faction", "Test Tank", "Hull", "hull", "", "", "March 2030", "2030-03-01T00:00:00.000Z",
    ]);
    expect(grid[1][0]).toBe("Emperor's Test Leagues of the Stars");
    expect(EXTRA_BASES_HEADER).toEqual(["faction", "unit", "base", "kind", "width_mm", "depth_mm"]);
  });
});

// The real guide PDF saved locally in tests/fixtures/real/ (git-ignored: GW content, never committed).
// Skipped when it isn't there, e.g. in CI.
const realPdf = resolve(__dirname, "fixtures", "real", "base-size-guide.pdf");

describe.skipIf(!existsSync(realPdf))("real Base Size Guide (local only)", async () => {
  // Vitest still runs this body when the suite is skipped, so don't read a file that isn't there.
  if (!existsSync(realPdf)) return;
  const guide = parseBaseGuide(await pdfPages(new Uint8Array(readFileSync(realPdf))));
  const find = (faction: string, unit: string) => guide.rows.find((r) => r.faction === faction && r.unit === unit);

  it("reads every line", () => {
    expect(guide.problems).toEqual([]);
    expect(guide.rows.length).toBeGreaterThan(600);
    expect(guide.version).toBe("July 2025");
  });

  it("spot checks", () => {
    expect(find("Drukhari", "Wracks")).toMatchObject({ kind: "round", widthMm: 25 });
    expect(find("Aeldari", "Starweaver")?.kind).toBe("flying-large");
    expect(find("Imperial Knights", "Questoris Knight Styrix")).toMatchObject({ kind: "oval", widthMm: 170, depthMm: 109 });
    expect(find("Adeptus Custodes", "Vertus Praetors")).toMatchObject({ kind: "oval", widthMm: 75, depthMm: 42 });
    expect(find("Grey Knights", "Grey Knights Thunderhawk Gunship")?.kind).toBe("unique");
  });
});
