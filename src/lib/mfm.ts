/**
 * Parses the official online Munitorum Field Manual (https://mfm.warhammer-community.com).
 *
 * POINTS POLICY: every tool in the toy list toolset uses the BASE TIER only, i.e. the first
 * cost block on each unit ("YOUR UNIT COSTS", "YOUR 1ST UNIT COSTS", "YOUR 1ST TO 2ND UNITS COST", ...).
 * Higher tiers ("YOUR 3RD + UNIT COSTS", ...) are deliberately ignored. Decided 2026-11-12.
 *
 * Legends units are included and flagged (the collection has some Legends models).
 *
 * How the pages are built (checked 2026-11-13, MFM v1.6): Next.js streams the page. The UNITS and
 * LEGENDS sections arrive in hidden `<div hidden id="S:n">` blocks, and unit names and prices are
 * filled in through `<template id="P:n">` placeholders whose content is in the matching `S:n` block.
 * A plain GET returns all of it, so we stitch the placeholders back in and read the sections.
 */
import { parse, type HTMLElement } from "node-html-parser";

export const MFM_BASE = "https://mfm.warhammer-community.com";

export interface MfmFaction {
  slug: string;
  name: string;
}

export interface MfmUnitRow {
  faction: string;
  unit: string;
  models: number;
  points: number;
  /** The heading of the base cost block, e.g. "YOUR 1ST TO 2ND UNITS COST". */
  baseTierLabel: string;
  legends: boolean;
  /** Change the MFM itself shows against the previous version, e.g. +60 or -10; 0 when unmarked. */
  mfmDelta: number;
}

export interface MfmFactionPage {
  version: string;
  rows: MfmUnitRow[];
  /** Cards that couldn't be read; non-empty means the page layout probably changed. */
  problems: string[];
}

const clean = (s: string) =>
  s
    .replace(/&#x27;|&#39;|’/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[▲▼]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The version shown on the page, e.g. "v1.6". */
export function parseVersion(html: string): string {
  const m = html.match(/<h2[^>]*>\s*(v\d+(?:\.\d+)*)\s*<\/h2>/);
  if (!m) throw new Error("No MFM version found on the page; the layout may have changed.");
  return m[1];
}

/** Faction slugs and names from the MFM homepage. */
export function parseFactions(homeHtml: string, lang = "en"): MfmFaction[] {
  const root = parse(homeHtml);
  const seen = new Map<string, string>();
  for (const a of root.querySelectorAll(`a[href^="/${lang}/"]`)) {
    const slug = a.getAttribute("href")!.slice(lang.length + 2);
    if (!/^[a-z0-9-]+$/.test(slug) || seen.has(slug)) continue;
    const name = clean(a.text);
    if (name) seen.set(slug, name);
  }
  if (!seen.size) throw new Error("No factions found on the MFM homepage; the layout may have changed.");
  return [...seen].map(([slug, name]) => ({ slug, name }));
}

/** Moves each streamed `S:n` block's content into its `P:n` placeholder. */
function stitch(root: HTMLElement): void {
  const blocks = new Map<string, HTMLElement>();
  for (const el of root.querySelectorAll("div[hidden]")) {
    const id = el.getAttribute("id");
    if (id?.startsWith("S:")) blocks.set(id.slice(2), el);
  }
  for (const t of root.querySelectorAll("template")) {
    const id = t.getAttribute("id");
    if (!id?.startsWith("P:")) continue;
    const block = blocks.get(id.slice(2));
    if (!block) continue;
    t.replaceWith(...block.childNodes);
    block.remove();
    blocks.delete(id.slice(2));
  }
}

/** "1 model" / "10 models" and "60 pts" / "▲ (+60) 180 pts" → numbers. */
function readPrice(li: HTMLElement): { models: number; points: number; delta: number } | null {
  const spans = li.querySelectorAll(":scope > span");
  const label = spans[0]?.text ?? "";
  const price = spans[spans.length - 1]?.text ?? "";
  const models = label.match(/^\s*(\d+)\s+models?\s*$/i);
  const pts = [...price.matchAll(/(\d+)\s*pts/gi)].pop();
  if (!models || !pts || spans.length < 2) return null;
  const delta = price.match(/\(\s*([+\-−])\s*(\d+)\s*\)/);
  return {
    models: Number(models[1]),
    points: Number(pts[1]),
    delta: delta ? (delta[1] === "+" ? 1 : -1) * Number(delta[2]) : 0,
  };
}

/** All base-tier unit rows on one faction page, Legends included. */
export function parseFactionPage(html: string, factionName: string): MfmFactionPage {
  const version = parseVersion(html);
  const root = parse(html);
  stitch(root);
  const rows: MfmUnitRow[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();

  for (const h3 of root.querySelectorAll("h3")) {
    const section = clean(h3.text).toUpperCase();
    if (section !== "UNITS" && section !== "LEGENDS") continue;
    const legends = section === "LEGENDS";
    const box = h3.parentNode as HTMLElement;
    for (const card of box.querySelectorAll("div")) {
      if (!card.classList.contains("print:break-inside-avoid-page")) continue;
      const children = card.childNodes.filter((n): n is HTMLElement => n.nodeType === 1);
      // The name header is the card's first element: a plain div, or (for changed units) a div whose first span is the name.
      const header = children[0];
      const nameEl = header?.querySelector("span.text-xl") ?? header;
      const unit = nameEl ? clean(nameEl.text) : "";
      const tiers = children.filter((c) => c.querySelector(":scope > ul.leaders"));
      if (!unit || header?.querySelector(":scope > ul") || !tiers.length) {
        problems.push(`${factionName}: unreadable card "${unit || clean(card.text).slice(0, 40)}"`);
        continue;
      }
      const base = tiers[0];
      const baseTierLabel = clean(base.querySelector(":scope > div")?.text ?? "");
      for (const li of base.querySelectorAll(":scope > ul > li")) {
        const price = readPrice(li);
        if (!price) {
          problems.push(`${factionName}: unreadable price "${clean(li.text)}" on ${unit}`);
          continue;
        }
        // Some pages (e.g. Imperial Agents) repeat identical cards.
        const key = `${legends}|${unit}|${price.models}|${price.points}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({
          faction: factionName,
          unit,
          models: price.models,
          points: price.points,
          baseTierLabel,
          legends,
          mfmDelta: price.delta,
        });
      }
    }
  }
  if (!rows.length) problems.push(`${factionName}: no units found; the layout may have changed.`);
  return { version, rows, problems };
}

/* ---------- sheet layout ---------- */

export const UNITS_TAB = "units";
export const CHANGES_TAB = "changes";
export const META_TAB = "meta";

export const UNITS_HEADER = [
  "faction",
  "unit",
  "models",
  "points",
  "base_tier_label",
  "legends",
  "mfm_version",
  "scraped_at",
] as const;

export const CHANGES_HEADER = [
  "mfm_version",
  "scraped_at",
  "faction",
  "unit",
  "models",
  "change",
  "old_points",
  "new_points",
] as const;

export function sortRows(rows: MfmUnitRow[]): MfmUnitRow[] {
  return [...rows].sort(
    (a, b) =>
      a.faction.localeCompare(b.faction) ||
      Number(a.legends) - Number(b.legends) ||
      a.unit.localeCompare(b.unit) ||
      a.models - b.models,
  );
}

export function unitsToGrid(rows: MfmUnitRow[], version: string, scrapedAt: string): (string | number)[][] {
  return [
    [...UNITS_HEADER],
    ...sortRows(rows).map((r) => [
      r.faction,
      r.unit,
      r.models,
      r.points,
      r.baseTierLabel,
      r.legends ? "TRUE" : "FALSE",
      version,
      scrapedAt,
    ]),
  ];
}

export interface PriorRow {
  faction: string;
  unit: string;
  models: number;
  points: number;
}

/** Reads the existing units tab back (header row first). */
export function gridToPrior(grid: string[][]): PriorRow[] {
  const [head, ...body] = grid;
  if (!head) return [];
  const col = (name: string) => head.indexOf(name);
  const [f, u, m, p] = ["faction", "unit", "models", "points"].map(col);
  if ([f, u, m, p].some((i) => i < 0)) return [];
  return body
    .filter((r) => r[f] && r[u])
    .map((r) => ({ faction: r[f], unit: r[u], models: Number(r[m]), points: Number(r[p]) }));
}

/** Rows for the changes tab: units added, removed or repriced since the last scrape. */
export function diffRows(
  prior: PriorRow[],
  next: MfmUnitRow[],
  version: string,
  scrapedAt: string,
): (string | number)[][] {
  const key = (r: { faction: string; unit: string; models: number }) => `${r.faction}|${r.unit}|${r.models}`;
  const before = new Map(prior.map((r) => [key(r), r]));
  const after = new Map(next.map((r) => [key(r), r]));
  const out: (string | number)[][] = [];
  for (const r of sortRows(next)) {
    const old = before.get(key(r));
    if (!old) out.push([version, scrapedAt, r.faction, r.unit, r.models, "added", "", r.points]);
    else if (old.points !== r.points)
      out.push([version, scrapedAt, r.faction, r.unit, r.models, "changed", old.points, r.points]);
  }
  for (const r of prior) {
    if (!after.has(key(r))) out.push([version, scrapedAt, r.faction, r.unit, r.models, "removed", r.points, ""]);
  }
  return out;
}
