/**
 * Imports GW's Base Size Guide (in the Chapter Approved Tournament Companion PDF) into the "40k datasource" sheet.
 *
 * Needs:
 *   MFM_SHEET_ID                 the 40k datasource spreadsheet id
 *   GOOGLE_SERVICE_ACCOUNT_JSON  the service account's JSON key; the sheet must be shared with it as Editor
 * Optional:
 *   BASE_GUIDE_URL               where the PDF lives; GW changes the link when they update it
 *   FORCE=true                   write even if some lines couldn't be read or the row count dropped
 *   a file path as the argument  read a local PDF instead of downloading, e.g. for testing
 *
 * Tabs it writes:
 *   bases        one row per unit in the guide, replaced on every run (created if missing)
 *   extra bases  created empty with a header if missing, for units the guide lacks; never overwritten
 *
 * Without MFM_SHEET_ID it prints a summary and stops, so it's safe to run locally.
 * The guide's rows only go to the private sheet. Nothing is written to the repo.
 */
import { readFileSync } from "node:fs";
import {
  BASES_TAB,
  EXTRA_BASES_HEADER,
  EXTRA_BASES_TAB,
  parseBaseGuide,
  toSheetRows,
} from "../src/lib/base-guide";
import { accessToken, READWRITE, Sheet, type ServiceAccount } from "./google";
import { pdfPages } from "./pdf-pages";

const DEFAULT_BASE_GUIDE_URL =
  "https://assets.warhammer-community.com/eng_09-07_warhammer40000_core_rules_chapter_approved_tournament_companion-ykbgtwjmay-skhjduhbvi.pdf";
const USER_AGENT = "miniatures-dashboard base sizes import (personal collection tracker; runs once a month)";
const MIN_ROWS = 600;

async function loadPdf(): Promise<{ bytes: Uint8Array; source: string }> {
  const path = process.argv[2];
  if (path) return { bytes: new Uint8Array(readFileSync(path)), source: path };
  const url = process.env.BASE_GUIDE_URL || DEFAULT_BASE_GUIDE_URL;
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Downloading the guide failed: HTTP ${res.status} from ${url}. Has GW moved it? Update BASE_GUIDE_URL.`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), source: url };
}

async function main() {
  const force = /^(1|true|yes)$/i.test(process.env.FORCE ?? "");
  const { bytes, source } = await loadPdf();
  const guide = parseBaseGuide(await pdfPages(bytes));

  const factions = new Map<string, number>();
  for (const r of guide.rows) factions.set(r.faction, (factions.get(r.faction) ?? 0) + 1);
  const kinds = new Map<string, number>();
  for (const r of guide.rows) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);
  console.log(`Base Size Guide, last updated ${guide.version}, from ${source}`);
  console.log(`  ${guide.rows.length} units in ${factions.size} factions`);
  console.log(`  by kind: ${[...kinds].map(([k, n]) => `${k} ${n}`).join(", ")}`);
  for (const [f, n] of factions) console.log(`  ${f}: ${n}`);
  if (guide.problems.length) console.log(`  ${guide.problems.length} line(s) not read:\n    ${guide.problems.join("\n    ")}`);

  // Refuse to replace good data with a broken read.
  if (guide.problems.length && !force) {
    throw new Error(`Not writing: ${guide.problems.length} line(s) couldn't be read. Set FORCE=true to accept.`);
  }
  if (guide.rows.length < MIN_ROWS && !force) {
    throw new Error(`Not writing: only ${guide.rows.length} units read; expected at least ${MIN_ROWS}.`);
  }

  const sheetId = process.env.MFM_SHEET_ID;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!sheetId || !key) {
    console.log("MFM_SHEET_ID or GOOGLE_SERVICE_ACCOUNT_JSON not set; summary only, nothing written.");
    return;
  }

  const sheet = new Sheet(sheetId, await accessToken(JSON.parse(key) as ServiceAccount, READWRITE));
  const created = await sheet.ensureTabs([BASES_TAB, EXTRA_BASES_TAB]);
  // Only a brand-new `extra bases` tab gets a header. Nathan's rows there are never touched.
  if (created.includes(EXTRA_BASES_TAB)) await sheet.write(`'${EXTRA_BASES_TAB}'!A1`, [[...EXTRA_BASES_HEADER]]);

  const prior = (await sheet.read(`'${BASES_TAB}'!A2:B`)).filter((r) => r[0] && r[1]).length;
  if (prior && guide.rows.length < prior * 0.8 && !force) {
    throw new Error(`Not writing: only ${guide.rows.length} units read against ${prior} in the tab now. Set FORCE=true to accept.`);
  }

  // Write the new rows over the old ones first, then clear whatever is left below them.
  // If the write fails, the old rows are still there, so the tab is never left empty.
  const rows = toSheetRows(guide, new Date().toISOString());
  // One spare row below the data, so the clear range below always exists on the grid.
  await sheet.ensureRows(BASES_TAB, rows.length + 1);
  await sheet.write(`'${BASES_TAB}'!A1`, rows);
  await sheet.clear(`'${BASES_TAB}'!A${rows.length + 1}:H`);
  console.log(`Wrote ${guide.rows.length} units to '${BASES_TAB}'${prior ? ` (was ${prior})` : ""}.`);
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
