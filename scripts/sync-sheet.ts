/**
 * Reads the toy list Google Sheet and writes public/data/collection.json.
 *
 * Needs two environment variables:
 *   SHEET_ID                     the spreadsheet id from its URL
 *   GOOGLE_SERVICE_ACCOUNT_JSON  the service account's JSON key (the whole file's contents)
 * The sheet must be shared (view access) with the service account's email.
 *
 * With either missing it leaves the committed data alone and exits cleanly,
 * so the site still builds from the last saved copy.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { armyForFaction } from "../src/lib/armies";
import { parseArmies, parseArmyTab, parseGunpla, parseProjectsDetailed, type ArmyTabUnit, type Grid } from "../src/lib/parse";
import { rowsToTasks, TASKS_TAB } from "../src/lib/task-rows";
import { rowsToLog, WORKLOG_TAB } from "../src/lib/worklog";
import type { Collection } from "../src/lib/types";
import { accessToken, type ServiceAccount } from "./google";

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "../public/data");
const OUT = resolve(DATA, "collection.json");
const TASKS_OUT = resolve(DATA, "tasks.json");
const LOG_OUT = resolve(DATA, "worklog.json");
const TABS = { armies: "'11th'!A1:H80", projects: "'in progress'!A1:H500" };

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
 * Unit names and model counts from every tab named after an army
 * ("Harlequin", "big knights", "Imperial Agents"...), used only to fill gaps
 * in the in progress tab. Other tabs (paints, resin costs...) are not read.
 */
async function readArmyTabs(sheetId: string, token: string, armies: Collection["armies"]): Promise<ArmyTabUnit[]> {
  const meta = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}`);
  meta.searchParams.set("fields", "sheets.properties.title");
  const res = await fetch(meta, { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json()) as { sheets?: { properties: { title: string } }[]; error?: { message: string } };
  if (!res.ok || !body.sheets) throw new Error(`Listing the sheet's tabs failed: ${body.error?.message ?? res.status}`);
  const titles = body.sheets.map((s) => s.properties.title).filter((t) => armyForFaction(t, armies));
  if (!titles.length) return [];
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet`);
  for (const t of titles) url.searchParams.append("ranges", `'${t.replace(/'/g, "''")}'!A1:B200`);
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
  const got = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const data = (await got.json()) as { valueRanges?: { values?: unknown[][] }[]; error?: { message: string } };
  if (!got.ok || !data.valueRanges) throw new Error(`Reading the army tabs failed: ${data.error?.message ?? got.status}`);
  return data.valueRanges.flatMap((r, i) =>
    parseArmyTab(titles[i], (r.values ?? []).map((row) => row.map((c) => (c ?? "").toString()))),
  );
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
  const units = await readArmyTabs(sheetId, token, armies);
  const { projects, warnings } = parseProjectsDetailed(tabs.projects, units);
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
  };
  for (const w of warnings) console.log(`In progress tab: ${w}`);
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 2) + "\n");
  console.log(`Synced ${data.armies.length} armies and ${data.projects.length} units from the sheet.`);

  const taskRows = await readAppTab(sheetId, token, TASKS_TAB);
  if (taskRows === null) {
    console.log("No tasks tab on the sheet yet; keeping the saved tasks.");
  } else {
    const tasks = rowsToTasks(taskRows);
    await writeFile(TASKS_OUT, JSON.stringify(tasks, null, 2) + "\n");
    console.log(`Synced ${tasks.length} tasks.`);
  }

  const logRows = await readAppTab(sheetId, token, WORKLOG_TAB);
  if (logRows === null) {
    console.log("No work log tab on the sheet yet; keeping the saved log.");
  } else {
    const log = rowsToLog(logRows);
    await writeFile(LOG_OUT, JSON.stringify(log, null, 2) + "\n");
    console.log(`Synced ${log.length} work log entries.`);
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
