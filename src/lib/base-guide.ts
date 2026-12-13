/**
 * Parses GW's Warhammer 40,000 Base Size Guide (part of the Chapter Approved Tournament Companion PDF).
 *
 * How the guide is laid out (checked 2026-12-12, "LAST UPDATED: JULY 2025"): the first pages are
 * tournament rules. Then comes a "BASE SIZE GUIDE" page with "LAST UPDATED: <month year>" and a
 * contents list. After that, each faction starts with its name in capitals and a "UNIT BASE SIZE"
 * header line, then one line per unit: the unit name followed by its base. A faction that runs onto
 * the next page repeats only the "UNIT BASE SIZE" line. Sub-headings like IMPERIAL ARMOUR or DAEMONS
 * sit inside a faction. Each page ends with a bare page number.
 *
 * This takes the text of each page (one string per page, lines split by "\n") and does no I/O.
 * The guide itself is GW's content: only the private sheet gets a copy, never this repo.
 */

export type BaseKind = "round" | "oval" | "flying-small" | "flying-large" | "hull" | "unique";

export interface BaseRow {
  /** As headed in the guide, in title case, e.g. "Aeldari". */
  faction: string;
  /** As written, e.g. "Starweaver" or "Repentia Squad: Sister Repentia". */
  unit: string;
  /** As written, e.g. "32mm", "75x42mm Oval Base", "Large Flying Base". */
  base: string;
  kind: BaseKind;
  /** Round: diameter. Oval: long side. Otherwise not set. */
  widthMm?: number;
  /** Oval: short side. Otherwise not set. */
  depthMm?: number;
}

export interface BaseGuide {
  /** The guide's "last updated" text, e.g. "July 2025". */
  version: string;
  rows: BaseRow[];
  /** Lines that weren't a heading, a page number or a unit with a base. Non-empty means the layout may have changed. */
  problems: string[];
}

const ROUND = /^(\d+(?:\.\d+)?)mm$/i;
const OVAL = /^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)mm Oval Base$/i;
/** A unit line: the name, a space, then one of the base forms at the end. */
const UNIT_LINE =
  /^(.+?)\s+(\d+(?:\.\d+)?mm|\d+(?:\.\d+)?\s*x\s*\d+(?:\.\d+)?mm Oval Base|Hull|Large Flying Base|Small Flying Base|Unique)$/i;
const HEADER = /^UNIT\s+BASE\s+SIZE$/i;
const PAGE_NUMBER = /^\d{1,3}$/;
/** A line in capitals with no lower-case letters: a faction heading or a sub-heading. */
const CAPS = /^[^a-z]*[A-Z][^a-z]*$/;

const clean = (s: string) => s.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** "EMPEROR'S CHILDREN" → "Emperor's Children", "LEAGUES OF VOTANN" → "Leagues of Votann". */
export function titleCase(caps: string): string {
  return caps
    .toLowerCase()
    .split(" ")
    .map((w, i) => (i > 0 && ["of", "the", "and"].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Reads a base as written into its kind and size. Returns null for anything it doesn't know. */
export function readBase(base: string): Pick<BaseRow, "kind" | "widthMm" | "depthMm"> | null {
  const b = clean(base);
  let m = b.match(ROUND);
  if (m) return { kind: "round", widthMm: Number(m[1]) };
  m = b.match(OVAL);
  if (m) {
    const [x, y] = [Number(m[1]), Number(m[2])];
    return { kind: "oval", widthMm: Math.max(x, y), depthMm: Math.min(x, y) };
  }
  switch (b.toLowerCase()) {
    case "hull":
      return { kind: "hull" };
    case "large flying base":
      return { kind: "flying-large" };
    case "small flying base":
      return { kind: "flying-small" };
    case "unique":
      return { kind: "unique" };
  }
  return null;
}

/** All unit rows in the guide, from the text of every page of the PDF. */
export function parseBaseGuide(pages: string[]): BaseGuide {
  // Start after the last "BASE SIZE GUIDE / LAST UPDATED" page; everything before it is tournament rules.
  let start = -1;
  let version = "";
  pages.forEach((text, i) => {
    const lines = text.split("\n").map(clean).filter(Boolean);
    const updated = lines.slice(0, 5).map((l) => l.match(/^LAST UPDATED:?\s*(.+)$/i)).find(Boolean);
    if (/^BASE SIZE GUIDE$/i.test(lines[0] ?? "") && updated) {
      start = i + 1;
      version = titleCase(updated[1]);
    }
  });
  if (start < 0) throw new Error('No "BASE SIZE GUIDE / LAST UPDATED" page found; the PDF layout may have changed.');

  const rows: BaseRow[] = [];
  const problems: string[] = [];
  let faction = "";

  for (let p = start; p < pages.length; p++) {
    const lines = pages[p].split("\n").map(clean).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (HEADER.test(line) || PAGE_NUMBER.test(line)) continue;
      // A capitals line straight before "UNIT BASE SIZE" is a new faction. Any other capitals line
      // with no base on it is a sub-heading (IMPERIAL ARMOUR, DAEMONS) and the faction carries on.
      const unit = line.match(UNIT_LINE);
      if (!unit && CAPS.test(line)) {
        if (HEADER.test(lines[i + 1] ?? "")) faction = titleCase(line);
        continue;
      }
      const base = unit && readBase(unit[2]);
      if (!unit || !base || !faction) {
        problems.push(`page ${p + 1}: ${faction ? "" : "(no faction yet) "}"${line}"`);
        continue;
      }
      rows.push({ faction, unit: unit[1], base: unit[2], ...base });
    }
  }
  return { version, rows, problems };
}

/* ---------- sheet layout ---------- */

export const BASES_TAB = "bases";
export const EXTRA_BASES_TAB = "extra bases";

export const BASES_HEADER = [
  "faction",
  "unit",
  "base",
  "kind",
  "width_mm",
  "depth_mm",
  "guide_version",
  "imported_at",
] as const;

/** The `extra bases` tab has the first six columns; Nathan fills it in by hand. */
export const EXTRA_BASES_HEADER = BASES_HEADER.slice(0, 6);

/** Header plus one row per unit for the `bases` tab, sorted by faction then unit. */
export function toSheetRows(guide: Pick<BaseGuide, "version" | "rows">, importedAt: string): (string | number)[][] {
  const sorted = [...guide.rows].sort((a, b) => a.faction.localeCompare(b.faction) || a.unit.localeCompare(b.unit));
  return [
    [...BASES_HEADER],
    ...sorted.map((r) => [
      r.faction,
      r.unit,
      r.base,
      r.kind,
      r.widthMm ?? "",
      r.depthMm ?? "",
      guide.version,
      importedAt,
    ]),
  ];
}
