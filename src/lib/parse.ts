import { knownState } from "./estimate";
import type { Army, PaintedUnit, Project, GunplaKit, GunplaStage } from "./types";

/** A sheet tab as rows of cell text, the shape both the Sheets API and a CSV export give. */
export type Grid = string[][];

const cell = (row: string[] | undefined, i: number): string => (row?.[i] ?? "").toString().trim();

/** Parses a number cell, tolerating thousands separators and blanks (which become 0). */
export const num = (v: string): number => {
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Reads the faction table on the "11th" tab: the rows under the
 * "total | painted | unpainted | model count" header, down to the first blank row.
 */
export function parseArmies(grid: Grid): Army[] {
  const header = grid.findIndex((r) => cell(r, 2).toLowerCase() === "total" && cell(r, 3).toLowerCase() === "painted");
  if (header < 0) throw new Error('Couldn\'t find the "total | painted | unpainted" header on the 11th tab');
  const armies: Army[] = [];
  for (const row of grid.slice(header + 1)) {
    const group = cell(row, 0);
    const army = cell(row, 1);
    if (!group || !army) break;
    armies.push({
      group,
      army,
      totalPts: num(cell(row, 2)),
      paintedPts: num(cell(row, 3)),
      unpaintedPts: num(cell(row, 4)),
      models: num(cell(row, 5)),
      source: cell(row, 6),
    });
  }
  if (!armies.length) throw new Error("The faction table on the 11th tab has no rows");
  return armies;
}

/** A unit listed on one of the army tabs, used to fill gaps in the in progress tab. */
export interface ArmyTabUnit {
  /** The tab it was found on, e.g. "big knights". */
  tab: string;
  unit: string;
  models: number;
}

const HEADER_WORDS = /^(unit|model|models|total|totals|name)$/i;

/** Status words that mean a model is finished. Some tabs say "complete" instead of "painted". */
const PAINTED_STATUS = new Set(["painted", "complete"]);

/**
 * Painted rows from an army tab's standard block: unit in column A, models in
 * B, base size in C, and status in D. Only rows marked "painted" (or "complete")
 * are kept.
 *
 * The Votann tab has its own layout: its header row has "model count" in C,
 * "current status" in E and "base size" in F, so those columns are read when
 * the header row is found.
 */
export function parseArmyTabPainted(tab: string, grid: Grid): PaintedUnit[] {
  const layout = { unit: 0, models: 1, base: 2, status: 3 };
  const norm = (c: string) => (c ?? "").toString().trim().toLowerCase();
  const header = grid.find((r) => r.some((c) => norm(c) === "current status"));
  if (header) {
    const at = (name: string) => header.findIndex((c) => norm(c) === name);
    const models = at("model count");
    const base = at("base size");
    const status = at("current status");
    if (models >= 0 && base >= 0 && status >= 0) Object.assign(layout, { models, base, status });
  }
  const out: PaintedUnit[] = [];
  for (const row of grid) {
    const unit = cell(row, layout.unit);
    const count = cell(row, layout.models);
    if (!unit || HEADER_WORDS.test(unit) || !/[a-z]/i.test(unit)) continue;
    if (!PAINTED_STATUS.has(cell(row, layout.status).toLowerCase())) continue;
    if (!/^\d+$/.test(count) || Number(count) <= 0) continue;
    out.push({ tab, unit, models: Number(count), base: cell(row, layout.base) });
  }
  return out;
}

/**
 * Reads unit names and model counts from an army tab: every row with a name
 * in column A and a model count in column B. The tabs differ in their other
 * columns, so only these two are read.
 */
export function parseArmyTab(tab: string, grid: Grid): ArmyTabUnit[] {
  const out: ArmyTabUnit[] = [];
  for (const row of grid) {
    const unit = cell(row, 0);
    const count = cell(row, 1);
    if (!unit || HEADER_WORDS.test(unit) || !/[a-z]/i.test(unit)) continue;
    if (!/^\d+$/.test(count) || Number(count) <= 0) continue;
    out.push({ tab, unit, models: Number(count) });
  }
  return out;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

/** Edit distance, for spellings that differ by a letter ("vindicaire" vs "vindicare"). */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/**
 * The army tab entry for a unit name: an exact name match first, then one
 * where every word of the name is in the entry's name, allowing a typo of
 * one letter per word. Returns nothing unless exactly one entry matches.
 */
export function findArmyTabUnit(unit: string, units: ArmyTabUnit[]): ArmyTabUnit | undefined {
  const target = words(unit);
  if (!target.length) return undefined;
  const key = target.join(" ");
  const exact = units.filter((u) => words(u.unit).join(" ") === key);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const close = (a: string, b: string) => a === b || (a.length > 4 && distance(a, b) <= 1);
  const loose = units.filter((u) => {
    const have = words(u.unit);
    return target.every((w) => have.some((h) => close(w, h)));
  });
  return loose.length === 1 ? loose[0] : undefined;
}

export interface ParsedProjects {
  projects: Project[];
  /** Rows left out or filled in, for the dashboard to point out so the sheet can be fixed. */
  warnings: string[];
}

const isNumber = (v: string) => v !== "" && Number.isFinite(Number(v.replace(/,/g, "")));

/** The most hours a single unit's target can sensibly be; bigger numbers are probably minutes or points. */
export const MAX_TARGET_HOURS = 40;

/**
 * Reads column H (Nathan's time target, in hours). Returns the hours when the
 * cell is a number above 0 and up to 40, otherwise undefined.
 */
export function targetHours(text: string): number | undefined {
  if (!isNumber(text)) return undefined;
  const n = num(text);
  return n > 0 && n <= MAX_TARGET_HOURS ? n : undefined;
}

/**
 * True when the backlog time estimate understands a state (blank means not
 * started). Any other state on a backlog row gets a warning so it can be fixed
 * on the sheet. The list lives in estimate.ts so the two can't drift apart.
 */
export const isKnownState = (state: string): boolean => knownState(state);

/**
 * Reads unit rows from the "in progress" tab, below the "year completed" header.
 * A row counts when it names a unit; a blank year means the unit is in the backlog.
 *
 * The in progress tab is the source for when things were done. When a row is
 * missing its faction or model count, the army tabs (`units`) fill the gap:
 * the faction becomes the tab the unit is listed on, and the model count is
 * taken from there. Rows whose year isn't a year are left out with a warning.
 *
 * For backlog rows it also reads Nathan's time target from column H, and
 * warns about a target that isn't sensible hours or a state the time
 * estimate doesn't know (often a unit name typed in the state column).
 */
export function parseProjectsDetailed(grid: Grid, units: ArmyTabUnit[] = []): ParsedProjects {
  const header = grid.findIndex((r) => cell(r, 0).toLowerCase() === "year completed");
  if (header < 0) throw new Error('Couldn\'t find the "year completed" header on the in progress tab');
  const projects: Project[] = [];
  const warnings: string[] = [];
  for (const row of grid.slice(header + 1)) {
    const unit = cell(row, 2);
    if (!unit) continue;
    let faction = cell(row, 1);
    const yearText = cell(row, 0);
    const plausible = /^\d{4}$/.test(yearText) && Number(yearText) >= 2000 && Number(yearText) <= 2100;
    if (yearText && !plausible) {
      if (/^\d+$/.test(yearText)) warnings.push(`${unit}: year "${yearText}" isn't a year, so it's left out`);
      continue;
    }
    const modelText = cell(row, 5);
    const needsModels = !isNumber(modelText);
    let models = num(modelText);
    if (!faction || needsModels) {
      const found = findArmyTabUnit(unit, units);
      if (found && !faction) {
        faction = found.tab;
        warnings.push(`${unit}: no faction, used "${found.tab}" from the ${found.tab} tab`);
      }
      if (found && needsModels) {
        models = found.models;
        warnings.push(`${unit}: model count "${modelText}" isn't a number, used ${found.models} from the ${found.tab} tab`);
      }
    }
    if (!faction) {
      if (yearText) warnings.push(`${unit}: no faction and not found on an army tab, so it's left out`);
      continue;
    }
    const year = yearText ? Number(yearText) : null;
    const state = cell(row, 3);
    const project: Project = { year, faction, unit, state, pts: num(cell(row, 4)), models };
    if (year === null) {
      // Targets and states only matter for the backlog: done rows keep older notes in these columns.
      const targetText = cell(row, 7);
      const target = targetHours(targetText);
      if (target !== undefined) project.targetHours = target;
      else if (targetText) warnings.push(`${unit}: target "${targetText}" in column H doesn't look like hours`);
      if (!isKnownState(state)) {
        // A state that's listed on an army tab is a unit name in the wrong column.
        warnings.push(
          findArmyTabUnit(state, units)
            ? `${unit}: state "${state}" looks like a unit name, not a state`
            : `${unit}: state "${state}" isn't one the time estimate knows (is it a unit name?)`,
        );
      }
    }
    projects.push(project);
  }
  return { projects, warnings };
}

/** Unit rows from the "in progress" tab; see parseProjectsDetailed. */
export function parseProjects(grid: Grid, units: ArmyTabUnit[] = []): Project[] {
  return parseProjectsDetailed(grid, units).projects;
}

/** Reads a gunpla status ("built and stickered", "given away"...) as a stage. */
export function gunplaStage(status: string): GunplaStage {
  const s = status.toLowerCase().trim();
  if (/given|sold|gone/.test(s)) return "gone";
  if (/painting|in paint/.test(s)) return "painting";
  if (/paint|\bdone\b|finished|complete/.test(s)) return "painted";
  if (/building|assembling|in progress/.test(s)) return "building";
  if (/unbuilt|unopened|^$/.test(s)) return "unbuilt";
  if (/built|stickered|assembled/.test(s)) return "built";
  return "unbuilt";
}

/** Tidies a grade: "hg" → "HG", "mgsd" → "MGSD"; scales like "1/144" or "30mm" stay as they are. */
export function gunplaGrade(grade: string): string {
  const g = grade.trim();
  return /^[a-z]+$/i.test(g) ? g.toUpperCase() : g;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Reads a rough date as an ISO date: "2024", "Mar 2025", "Jul 15, 2025", "March 2025",
 * "2025-03", "2025-03-14", or a Sheets date serial (what the API returns
 * for date cells). A year or month alone becomes its first day, or its last
 * day when `end` is set, so "2024" to "2024" spans the year.
 */
export function parseRoughDate(text: string, end = false): string | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{4})$/))) return end ? iso(+m[1], 12, 31) : iso(+m[1], 1, 1);
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return iso(+m[1], +m[2], +m[3]);
  if ((m = t.match(/^(\d{4})-(\d{1,2})$/))) return iso(+m[1], +m[2], end ? lastDay(+m[1], +m[2]) : 1);
  if ((m = t.match(/^([a-z]{3})[a-z]*\.?\s+(\d{4})$/)) && MONTHS.includes(m[1])) {
    const mo = MONTHS.indexOf(m[1]) + 1;
    return iso(+m[2], mo, end ? lastDay(+m[2], mo) : 1);
  }
  if ((m = t.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/)) && MONTHS.includes(m[1])) {
    return iso(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2]);
  }
  if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return iso(+m[3], +m[1], +m[2]);
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86400000);
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  return undefined;
}

/**
 * Reads kits from the gunpla tab: the header row is the one with "scale"
 * and "status", and every row below with a kit name in the first column counts.
 * Optional "date built" and "date painted" columns (and "started") give its milestones.
 */
export function parseGunpla(grid: Grid): GunplaKit[] {
  const header = grid.findIndex((r) => r.some((c) => c.trim().toLowerCase() === "scale") && r.some((c) => c.trim().toLowerCase() === "status"));
  if (header < 0) return [];
  const col = (name: RegExp) => grid[header].findIndex((c) => name.test(c.trim().toLowerCase()));
  const at = {
    grade: col(/^scale$/),
    series: col(/^series$/),
    count: col(/^count$/),
    status: col(/^status$/),
    release: col(/release/),
    started: col(/^(started|start|date started|build start|started building)$/),
    built: col(/^(date built|built date|built on|built|finished|finish|build finished)$/),
    painted: col(/^(date painted|painted date|painted on|painted|completed|done)$/),
  };
  const kits: GunplaKit[] = [];
  for (const row of grid.slice(header + 1)) {
    const name = cell(row, 0);
    if (!name) continue;
    const status = at.status >= 0 ? cell(row, at.status) : "";
    const count = at.count >= 0 ? num(cell(row, at.count)) : 1;
    kits.push({
      name,
      grade: gunplaGrade(at.grade >= 0 ? cell(row, at.grade) : "") || "Other",
      series: at.series >= 0 ? cell(row, at.series) : "",
      count: count > 0 ? count : 1,
      status,
      stage: gunplaStage(status),
      release: at.release >= 0 ? cell(row, at.release) : "",
    });
    const kit = kits[kits.length - 1];
    const date = (i: number) => (i >= 0 ? parseRoughDate(cell(row, i)) : undefined);
    const started = date(at.started);
    const built = date(at.built);
    const painted = date(at.painted);
    if (started) kit.started = started;
    if (built) kit.built = built;
    if (painted) kit.painted = painted;
  }
  return kits;
}

/** Splits CSV text into rows of cells, handling quoted fields. */
export function parseCsv(text: string): Grid {
  const rows: Grid = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (ch !== "\r") field += ch;
  }
  row.push(field);
  rows.push(row);
  return rows;
}
