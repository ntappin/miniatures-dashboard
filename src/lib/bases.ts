/**
 * Base sizes for backlog units, from two tabs on the 40k datasource sheet:
 * `bases` (GW's Base Size Guide) and `extra bases` (Nathan's own rows for
 * units the guide lacks). Rows on `extra bases` win.
 *
 * Both tabs have the same first six columns:
 * faction | unit | base | kind | width_mm | depth_mm
 */
import { distance, num, type Grid } from "./parse";
import type { Project, UnitBase } from "./types";

const KINDS: UnitBase["kind"][] = ["round", "oval", "flying-small", "flying-large", "hull", "unique"];

/** One row from a bases tab. */
export interface BaseEntry {
  faction: string;
  unit: string;
  base: UnitBase;
}

/** Every base row, extra bases first. Build it with buildBaseLookup. */
export interface BaseLookup {
  entries: BaseEntry[];
}

const cell = (row: string[] | undefined, i: number): string => (row?.[i] ?? "").toString().trim();

/** A size in mm, or undefined when the cell is blank or not a positive number. */
const mm = (text: string): number | undefined => {
  const n = num(text);
  return text && n > 0 ? n : undefined;
};

/**
 * Reads a `bases` or `extra bases` tab. Skips the header row and any row
 * without a unit, a base or a known kind.
 */
export function parseBasesTab(grid: Grid, from: UnitBase["from"]): BaseEntry[] {
  const out: BaseEntry[] = [];
  for (const row of grid) {
    const faction = cell(row, 0);
    const unit = cell(row, 1);
    const label = cell(row, 2);
    const kind = cell(row, 3).toLowerCase() as UnitBase["kind"];
    if (!unit || !label || !KINDS.includes(kind)) continue;
    const base: UnitBase = { kind, label, from };
    const width = mm(cell(row, 4));
    const depth = mm(cell(row, 5));
    if (width !== undefined) base.widthMm = width;
    if (depth !== undefined) base.depthMm = depth;
    out.push({ faction, unit, base });
  }
  return out;
}

/** Puts both tabs into one lookup. Either grid can be empty. */
export function buildBaseLookup(bases: Grid, extra: Grid = []): BaseLookup {
  return { entries: [...parseBasesTab(extra, "extra"), ...parseBasesTab(bases, "guide")] };
}

/** "Skyweavers" → "skyweaver", "Wracks" → "wrack", "Bodies" → "body". Short words and "-ss" words stay. */
const singular = (w: string): string => {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
};

/** A name as lower-case singular words, without punctuation: "Kabalite Warriors" → ["kabalite", "warrior"]. */
export const nameWords = (s: string): string[] =>
  s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean).map(singular);

/**
 * Toy list faction names that don't share a word with the guide's faction
 * headings. Only used to break ties between units with the same name.
 */
const FACTION_HINTS: Record<string, string[]> = {
  craftworld: ["aeldari"],
  harlequin: ["aeldari"],
  stormtoad: ["custodes"],
  custode: ["custodes"],
  mechanicus: ["mechanicus"],
  knight: ["knights"],
  "night lord": ["chaos space marines"],
  agent: ["imperial agents"],
  "imperial agent": ["imperial agents"],
};

/** True when a guide faction heading looks like the toy list's faction. */
function sameFaction(toyList: string, guide: string): boolean {
  const mine = nameWords(toyList);
  const theirs = nameWords(guide);
  if (mine.some((w) => theirs.includes(w))) return true;
  const hints = FACTION_HINTS[mine.join(" ")] ?? [];
  return hints.some((h) => nameWords(h).every((w) => theirs.includes(w)));
}

const sameBase = (a: UnitBase, b: UnitBase) =>
  a.kind === b.kind && a.label.toLowerCase() === b.label.toLowerCase() && a.widthMm === b.widthMm && a.depthMm === b.depthMm;

/**
 * Picks one entry from several hits: extra bases first, then the unit's
 * faction. Hits that all have the same base count as one. Undefined when it's
 * still ambiguous.
 */
function pick(hits: BaseEntry[], faction: string): UnitBase | undefined {
  if (!hits.length) return undefined;
  const extra = hits.filter((h) => h.base.from === "extra");
  let left = extra.length ? extra : hits;
  if (left.length > 1) {
    const mine = left.filter((h) => sameFaction(faction, h.faction));
    if (mine.length) left = mine;
  }
  return left.every((h) => sameBase(h.base, left[0].base)) ? left[0].base : undefined;
}

/**
 * The base for a unit on the toy list. Names are compared without case,
 * punctuation or plurals. An exact name match comes first; failing that,
 * every word of the toy list name must be in the guide's name, allowing a
 * one-letter typo in words over four letters ("starwever"). When several
 * units match, the faction breaks the tie. Undefined when nothing matches
 * or it's still ambiguous, so the unit can be listed for renaming.
 */
export function matchBase(project: Pick<Project, "faction" | "unit">, lookup: BaseLookup): UnitBase | undefined {
  const target = nameWords(project.unit);
  if (!target.length) return undefined;
  const key = target.join(" ");
  const exact = lookup.entries.filter((e) => nameWords(e.unit).join(" ") === key);
  if (exact.length) return pick(exact, project.faction);
  const close = (a: string, b: string) => a === b || (a.length > 4 && distance(a, b) <= 1);
  const loose = lookup.entries.filter((e) => {
    const have = nameWords(e.unit);
    return target.every((w) => have.some((h) => close(w, h)));
  });
  return pick(loose, project.faction);
}

/**
 * Gives every backlog project (no year) its base, and lists the backlog
 * units no base was found for. Done projects are left as they are.
 */
export function attachBases(projects: Project[], lookup: BaseLookup): {
  projects: Project[];
  unmatchedUnits: { faction: string; unit: string }[];
} {
  const unmatchedUnits: { faction: string; unit: string }[] = [];
  const out = projects.map((p) => {
    if (p.year !== null) return p;
    const base = matchBase(p, lookup);
    if (!base) {
      unmatchedUnits.push({ faction: p.faction, unit: p.unit });
      return p;
    }
    return { ...p, base };
  });
  return { projects: out, unmatchedUnits };
}
