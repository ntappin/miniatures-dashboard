import { describe, expect, it } from "vitest";
import { attachBases, buildBaseLookup, matchBase, nameWords, parseBasesTab } from "../src/lib/bases";
import type { Project } from "../src/lib/types";

// A few rows shaped like the bases tab, not a copy of the guide.
const bases = [
  ["faction", "unit", "base", "kind", "width_mm", "depth_mm", "guide_version", "imported_at"],
  ["Drukhari", "Wracks", "28.5mm", "round", "28.5", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Drukhari", "Kabalite Warriors", "28.5mm", "round", "28.5", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Necrons", "Necron Warriors", "32mm", "round", "32", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Aeldari", "Starweaver", "Large Flying Base", "flying-large", "", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Aeldari", "Skyweavers", "75x42mm Oval", "oval", "75", "42", "July 2025", "2026-12-12T00:00:00Z"],
  ["Aeldari", "Rangers", "28.5mm", "round", "28.5", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Imperial Knights", "Knight Paladin", "Hull", "hull", "", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Space Marines", "Rhino", "Hull", "hull", "", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Chaos Space Marines", "Rhino", "Hull", "hull", "", "", "July 2025", "2026-12-12T00:00:00Z"],
  ["Aeldari", "Mystery Row", "", "round", "32", "", "July 2025", ""],
];
const extra = [
  ["faction", "unit", "base", "kind", "width_mm", "depth_mm"],
  ["Aeldari", "Exodite Raptor Riders", "60x35mm Oval", "oval", "60", "35"],
  ["Aeldari", "Rangers", "32mm", "round", "32", ""],
];
const lookup = buildBaseLookup(bases, extra);
const unit = (u: string, faction = "craftworld"): Pick<Project, "faction" | "unit"> => ({ faction, unit: u });

describe("parseBasesTab", () => {
  it("reads each row's base and skips the header and rows without a base", () => {
    const rows = parseBasesTab(bases, "guide");
    expect(rows).toHaveLength(9);
    expect(rows.find((r) => r.unit === "Skyweavers")?.base).toEqual({ kind: "oval", label: "75x42mm Oval", widthMm: 75, depthMm: 42, from: "guide" });
    expect(rows.find((r) => r.unit === "Starweaver")?.base).toEqual({ kind: "flying-large", label: "Large Flying Base", from: "guide" });
  });
  it("puts extra bases first", () => {
    expect(lookup.entries[0].base.from).toBe("extra");
    expect(lookup.entries).toHaveLength(11);
  });
});

describe("nameWords", () => {
  it("drops case, punctuation and plurals", () => {
    expect(nameWords("Kabalite Warriors")).toEqual(["kabalite", "warrior"]);
    expect(nameWords("Wracks")).toEqual(["wrack"]);
    expect(nameWords("Raptor-Riders'")).toEqual(["raptor", "rider"]);
  });
});

describe("matchBase", () => {
  it("matches an exact name", () => {
    expect(matchBase(unit("Starweaver"), lookup)?.kind).toBe("flying-large");
  });
  it("ignores case and plurals", () => {
    expect(matchBase(unit("wrack", "drukhari"), lookup)?.label).toBe("28.5mm");
    expect(matchBase(unit("skyweaver"), lookup)?.label).toBe("75x42mm Oval");
    expect(matchBase(unit("starweavers"), lookup)?.label).toBe("Large Flying Base");
  });
  it("allows a one-letter typo per word", () => {
    expect(matchBase(unit("starwever"), lookup)?.label).toBe("Large Flying Base");
    expect(matchBase(unit("kabalite warrirs", "drukhari"), lookup)?.label).toBe("28.5mm");
  });
  it("uses the faction to break a tie", () => {
    expect(matchBase(unit("warriors", "drukhari"), lookup)?.label).toBe("28.5mm");
    expect(matchBase(unit("warriors", "necrons"), lookup)?.label).toBe("32mm");
    expect(matchBase(unit("warriors", "tau"), lookup)).toBeUndefined();
  });
  it("treats ties with the same base as one match", () => {
    expect(matchBase(unit("rhino", "imperial agents"), lookup)?.kind).toBe("hull");
  });
  it("lets extra bases win over the guide", () => {
    expect(matchBase(unit("rangers"), lookup)).toEqual({ kind: "round", label: "32mm", widthMm: 32, from: "extra" });
    expect(matchBase(unit("Exodite raptor riders"), lookup)?.from).toBe("extra");
  });
  it("returns nothing for a name it can't find", () => {
    expect(matchBase(unit("Aggressors"), lookup)).toBeUndefined();
    expect(matchBase(unit(""), lookup)).toBeUndefined();
  });
});

describe("attachBases", () => {
  const projects: Project[] = [
    { year: null, faction: "craftworld", unit: "skyweavers", state: "", pts: 190, models: 2 },
    { year: null, faction: "Indomitus kill team", unit: "Aggressors", state: "", pts: 0, models: 3 },
    { year: 2025, faction: "craftworld", unit: "rangers", state: "done", pts: 55, models: 5 },
  ];
  const { projects: out, unmatchedUnits } = attachBases(projects, lookup);
  it("gives backlog units their base", () => {
    expect(out[0].base?.label).toBe("75x42mm Oval");
  });
  it("leaves done units alone", () => {
    expect(out[2]).toBe(projects[2]);
  });
  it("lists backlog units it couldn't match", () => {
    expect(out[1].base).toBeUndefined();
    expect(unmatchedUnits).toEqual([{ faction: "Indomitus kill team", unit: "Aggressors" }]);
  });
});
