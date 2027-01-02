/**
 * Reads the toy list Google Sheet and writes public/data/collection.json.
 *
 * Needs two environment variables:
 *   SHEET_ID                     the spreadsheet id from its URL
 *   GOOGLE_SERVICE_ACCOUNT_JSON  the service account's JSON key (the whole file's contents)
 * The sheet must be shared (view access) with the service account's email.
 *
 * Optional: MFM_SHEET_ID, the 40k datasource spreadsheet. When set, base
 * sizes for backlog units come from its `bases` and `extra bases` tabs (same
 * service account). Without it, or if those tabs can't be read, bases are skipped.
 *
 * With either missing it leaves the committed data alone and exits cleanly,
 * so the site still builds from the last saved copy.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { armyForFaction } from "../src/lib/armies";
import { attachBases, buildBaseLookup, type BaseLookup } from "../src/lib/bases";
import { parseArmies, parseArmyTab, parseArmyTabPainted, parseGunpla, parseProjectsDetailed, type ArmyTabUnit, type Grid } from "../src/lib/parse";
import { rowsToTasks, TASKS_TAB } from "../src/lib/task-rows";
import { PUBLIC_TAB, rowsToPublicPlan } from "../src/lib/plan";
import type { Collection, PaintedUnit } from "../src/lib/types";
import { accessToken, type ServiceAccount } from "./google";

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "../public/data");
const OUT = resolve(DATA, "collection.json");
const TASKS_OUT = resolve(DATA, "tasks.json");
const PROGRESS_OUT = resolve(DATA, "progress.json");
const TABS = { armies: "'11th'!A1:H80", projects: "'in progress'!A1:I500" };

async function readTabs(sheetId: string, token: string): Promise<Record<keyof typeof TABS, Grid>> {
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet`);
  for (const range of Object.values(TABS)) url.searchParams.append("ranges", range);
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json()) as { valueRanges?: { values?: unknown[][] }[]; error?: { message: string } };
  if (!res.ok || !body.valueRanges) {
    const hint = res.status === 403 ? " (is the sheet shared with the service account's email?)" : "";
    throw new Error(`Reading the sheet failed: ${body.error?.message ?? res.status}${hint}`);
  }
  const toGrid = (v?: unknown[][]): Grid => (v ?? []).map((r) => r.map((c) => (c ?? "").toString()));
  const [armies, projects] = body.valueRanges.map((r) => toGrid(r.values));
  return { armies, projects };
}

/**
 * Unit names, model counts and painted status from every tab named after an
 * army ("Harlequin", "big knights", "Imperial Agents"...). The unit names and
 * counts fill gaps in the in progress tab; the painted rows feed the painted
 * list. Other tabs (paints, resin costs...) are not read.
 */
async function readArmyTabs(
  sheetId: string,
  token: string,
  armies: Collection["armies"],
): Promise<{ units: ArmyTabUnit[]; painted: PaintedUnit[] }> {
  const meta = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}`);
  meta.searchParams.set("fields", "sheets.properties.title");
  const res = await fetch(meta, { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json()) as { sheets?: { properties: { title: string } }[]; error?: { message: string } };
  if (!res.ok || !body.sheets) throw new Error(`Listing the sheet's tabs failed: ${body.error?.message ?? res.status}`);
  const titles = body.sheets.map((s) => s.properties.title).filter((t) => armyForFaction(t, armies));
  if (!titles.length) return { units: [], painted: [] };
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet`);
  for (const t of titles) url.searchParams.append("ranges", `'${t.replace(/'/g, "''")}'!A1:H200`);
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
  const got = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const data = (await got.json()) as { valueRanges?: { values?: unknown[][] }[]; error?: { message: string } };
  if (!got.ok || !data.valueRanges) throw new Error(`Reading the army tabs failed: ${data.error?.message ?? got.status}`);
  const grids = data.valueRanges.map((r, i) => ({
    tab: titles[i],
    grid: (r.values ?? []).map((row) => row.map((c) => (c ?? "").toString())),
  }));
  return {
    units: grids.flatMap(({ tab, grid }) => parseArmyTab(tab, grid)),
    painted: grids.flatMap(({ tab, grid }) => parseArmyTabPainted(tab, grid)),
  };
}

/** A tab (tasks, work log, gunpla), or null when it doesn't exist: the app creates the tasks and log tabs on the first edit. */
async function readAppTab(sheetId: string, token: string, tab: string, cols = "A1:G5000"): Promise<Grid | null> {
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`'${tab}'!${cols}`)}`);
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json()) as { values?: unknown[][]; error?: { message: string } };
  if (res.status === 400 && /Unable to parse range/i.test(body.error?.message ?? "")) return null;
  if (!res.ok) throw new Error(`Reading the ${tab} tab failed: ${body.error?.message ?? res.status}`);
  return (body.values ?? []).map((r) => r.map((c) => (c ?? "").toString()));
}

/**
 * The base lookup from the 40k datasource's `bases` and `extra bases` tabs,
 * or null when there's nothing to match against. A missing tab counts as
 * empty; any other problem is logged and bases are skipped, so the sync still runs.
 */
async function readBases(mfmSheetId: string | undefined, token: string): Promise<BaseLookup | null> {
  if (!mfmSheetId) {
    console.log("MFM_SHEET_ID not set; skipping base sizes.");
    return null;
  }
  try {
    const bases = await readAppTab(mfmSheetId, token, "bases", "A1:H3000");
    const extra = await readAppTab(mfmSheetId, token, "extra bases", "A1:H1000");
    if (bases === null) console.log("No bases tab on the 40k datasource; treating it as empty.");
    if (extra === null) console.log("No extra bases tab on the 40k datasource; treating it as empty.");
    const lookup = buildBaseLookup(bases ?? [], extra ?? []);
    if (!lookup.entries.length) {
      console.log("No base rows on the 40k datasource; skipping base sizes.");
      return null;
    }
    console.log(`Read ${lookup.entries.length} base rows from the 40k datasource.`);
    return lookup;
  } catch (err) {
    console.log(`Couldn't read the base tabs, skipping base sizes: ${(err as Error).message}`);
    return null;
  }
}

async function main() {
  const sheetId = process.env.SHEET_ID;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!sheetId || !key) {
    console.log("SHEET_ID or GOOGLE_SERVICE_ACCOUNT_JSON not set; keeping the saved data.");
    return;
  }
  const token = await accessToken(JSON.parse(key) as ServiceAccount);
  const tabs = await readTabs(sheetId, token);
  const armies = parseArmies(tabs.armies);
  const { units, painted } = await readArmyTabs(sheetId, token, armies);
  const parsed = parseProjectsDetailed(tabs.projects, units);
  const warnings = parsed.warnings;
  let projects = parsed.projects;
  let unmatchedUnits: Collection["unmatchedUnits"] = [];
  const lookup = await readBases(process.env.MFM_SHEET_ID, token);
  if (lookup) {
    ({ projects, unmatchedUnits } = attachBases(projects, lookup));
    const matched = projects.filter((p) => p.base).length;
    console.log(`Found bases for ${matched} backlog units; ${unmatchedUnits.length} unmatched.`);
    for (const u of unmatchedUnits) console.log(`No base found: ${u.unit} (${u.faction})`);
  }
  const gunplaRows = await readAppTab(sheetId, token, "gunpla", "A1:J500");
  const gunpla = gunplaRows ? parseGunpla(gunplaRows) : [];
  if (gunplaRows === null) console.log("No gunpla tab on the sheet; skipping gunpla.");
  else console.log(`Synced ${gunpla.length} gunpla kits.`);
  const data: Collection = {
    generatedAt: new Date().toISOString(),
    origin: "sheet",
    armies,
    projects,
    ...(warnings.length ? { warnings } : {}),
    ...(gunpla.length ? { gunpla } : {}),
    ...(unmatchedUnits.length ? { unmatchedUnits } : {}),
    ...(painted.length ? { painted } : {}),
  };
  for (const w of warnings) console.log(`In progress tab: ${w}`);
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 2) + "\n");
  console.log(`Synced ${data.armies.length} armies and ${data.projects.length} units from the sheet.`);
  console.log(`Synced ${painted.length} painted units from the army tabs.`);

  const taskRows = await readAppTab(sheetId, token, TASKS_TAB);
  if (taskRows === null) {
    console.log("No tasks tab on the sheet yet; keeping the saved tasks.");
  } else {
    const tasks = rowsToTasks(taskRows);
    await writeFile(TASKS_OUT, JSON.stringify(tasks, null, 2) + "\n");
    console.log(`Synced ${tasks.length} tasks.`);
  }

  // Only the "public progress" tab is published. Work sessions are in a private sheet this script can't open.
  const progress = await readAppTab(sheetId, token, PUBLIC_TAB);
  if (progress === null) {
    console.log("No public progress tab on the sheet yet; keeping the saved progress.");
  } else {
    const plan = rowsToPublicPlan(progress);
    await writeFile(PROGRESS_OUT, JSON.stringify(plan, null, 2) + "\n");
    console.log(`Synced progress for ${plan.projects.length} projects.`);
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
