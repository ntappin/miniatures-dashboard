/**
 * Scrapes points from the official online Munitorum Field Manual into the "40k datasource" sheet.
 *
 * Base tier only, Legends included: see the points policy at the top of src/lib/mfm.ts.
 *
 * Needs:
 *   MFM_SHEET_ID                 the 40k datasource spreadsheet id
 *   GOOGLE_SERVICE_ACCOUNT_JSON  the service account's JSON key; the sheet must be shared with it as Editor
 * Optional:
 *   FORCE=true                   scrape even if the MFM version hasn't changed
 *
 * Tabs it writes (created if missing):
 *   units    the full base-tier points table, replaced on every scrape
 *   changes  one row per unit added, removed or repriced, appended on each new version
 *   meta     last version scraped, when, and how many rows
 *
 * The scraped data only goes to the private sheet. Nothing is written to the repo.
 */
import {
  CHANGES_HEADER,
  CHANGES_TAB,
  diffRows,
  gridToPrior,
  MFM_BASE,
  META_TAB,
  parseFactionPage,
  parseFactions,
  parseVersion,
  UNITS_TAB,
  unitsToGrid,
  type MfmUnitRow,
} from "../src/lib/mfm";
import { accessToken, READWRITE, Sheet, type ServiceAccount } from "./google";

const USER_AGENT = "miniatures-dashboard points sync (personal collection tracker; runs once a day)";
const PAUSE_MS = 1500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(path: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${MFM_BASE}${path}`, { headers: { "user-agent": USER_AGENT, accept: "text/html" } });
    if (res.ok) return res.text();
    if (attempt >= 3) throw new Error(`GET ${path} failed: HTTP ${res.status}`);
    await sleep(5000 * attempt);
  }
}

async function main() {
  const sheetId = process.env.MFM_SHEET_ID;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const force = /^(1|true|yes)$/i.test(process.env.FORCE ?? "");
  if (!sheetId || !key) {
    console.log("MFM_SHEET_ID or GOOGLE_SERVICE_ACCOUNT_JSON not set; nothing to do.");
    return;
  }

  const home = await get("/en");
  const version = parseVersion(home);
  const factions = parseFactions(home);

  const sheet = new Sheet(sheetId, await accessToken(JSON.parse(key) as ServiceAccount, READWRITE));
  const created = await sheet.ensureTabs([UNITS_TAB, CHANGES_TAB, META_TAB]);
  if (created.includes(CHANGES_TAB)) await sheet.write(`'${CHANGES_TAB}'!A1`, [[...CHANGES_HEADER]]);

  const meta = Object.fromEntries((await sheet.read(`'${META_TAB}'!A1:B20`)).map(([k, v]) => [k, v]));
  if (meta.mfm_version === version && !force) {
    console.log(`MFM is still ${version}; already scraped at ${meta.scraped_at}. Nothing to do.`);
    return;
  }
  console.log(`Scraping MFM ${version} (${factions.length} factions)${meta.mfm_version ? `; last was ${meta.mfm_version}` : ""}.`);

  const rows: MfmUnitRow[] = [];
  const problems: string[] = [];
  for (const f of factions) {
    await sleep(PAUSE_MS);
    const page = parseFactionPage(await get(`/en/${f.slug}`), f.name);
    if (page.version !== version) problems.push(`${f.name}: page shows ${page.version}, homepage shows ${version}`);
    problems.push(...page.problems);
    rows.push(...page.rows);
    console.log(`  ${f.name}: ${page.rows.length} rows (${page.rows.filter((r) => r.legends).length} Legends)`);
  }

  const prior = gridToPrior(await sheet.read(`'${UNITS_TAB}'!A1:H`));
  // Refuse to replace good data with a broken scrape.
  if (problems.length) {
    throw new Error(`Not writing: ${problems.length} problem(s) reading the MFM:\n  ${problems.slice(0, 20).join("\n  ")}`);
  }
  if (prior.length && rows.length < prior.length * 0.8) {
    throw new Error(`Not writing: only ${rows.length} rows scraped against ${prior.length} last time. Set FORCE=true to accept.`);
  }

  const scrapedAt = new Date().toISOString();
  const changes = prior.length ? diffRows(prior, rows, version, scrapedAt) : [];

  await sheet.clear(`'${UNITS_TAB}'!A:H`);
  // Append (not a fixed-range write) so the tab grows past a new sheet's default 1,000 rows.
  await sheet.append(`'${UNITS_TAB}'!A1`, unitsToGrid(rows, version, scrapedAt));
  await sheet.append(`'${CHANGES_TAB}'!A:H`, changes);
  await sheet.clear(`'${META_TAB}'!A:B`);
  await sheet.write(`'${META_TAB}'!A1`, [
    ["mfm_version", version],
    ["scraped_at", scrapedAt],
    ["factions", factions.length],
    ["rows", rows.length],
    ["legends_rows", rows.filter((r) => r.legends).length],
    ["points_policy", "base tier only; Legends included"],
    ["source", `${MFM_BASE}/en`],
  ]);

  console.log(
    `Wrote ${rows.length} rows for ${version}.` +
      (prior.length ? ` ${changes.length} change(s) logged.` : " First scrape, so no changes logged."),
  );
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
