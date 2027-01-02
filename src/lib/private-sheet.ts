import { emptyPlan, mergePublicRows, PLAN_TABS, planRowValues, PUBLIC_COLUMNS, PUBLIC_TAB, readPlanRows, type Plan, type PlanTab, type Row } from "./plan";
import { addTab, API, call, colName, SheetError } from "./sheets";

/**
 * Reads and writes the private plan sheet with my own Google access token.
 * Google is what keeps others out: the sheet is shared with nobody, so any
 * other account gets a 403 or 404 here, whatever the page's code does.
 */
export const NOT_OWNER = "This Google account can't open the private plan. Only the site's owner can sign in.";

const valuesUrl = (sheet: string, range: string, suffix = "") => `${API}/${sheet}/values/${encodeURIComponent(range)}${suffix}`;

async function readTab(token: string, sheet: string, tab: string): Promise<string[][] | null> {
  try {
    const body = (await call(token, valuesUrl(sheet, `'${tab}'`), {}, NOT_OWNER)) as { values?: unknown[][] };
    return (body.values ?? []).map((r) => r.map((c) => (c ?? "").toString()));
  } catch (err) {
    if (err instanceof SheetError && /Unable to parse range/i.test(err.message)) return null;
    throw err;
  }
}

/** The whole plan. Throws NOT_OWNER for any account the sheet isn't shared with. */
export async function readPlan(token: string, sheet: string): Promise<Plan> {
  const plan = emptyPlan();
  await Promise.all(
    (Object.keys(PLAN_TABS) as PlanTab[]).map(async (tab) => {
      const rows = await readTab(token, sheet, tab);
      (plan[tab] as Row<PlanTab>[]) = rows ? readPlanRows(tab, rows) : [];
    }),
  );
  return plan;
}

type Cells = Record<string, string>;

/**
 * Applies `change` to a tab as it is on the sheet now, and writes only the rows
 * that changed, matched by id. Rows it can't read, extra columns and column
 * order are left exactly as they are. Returns the tab's rows after the change.
 */
export async function savePlanTab<T extends PlanTab>(token: string, sheet: string, tab: T, change: (rows: Row<T>[]) => Row<T>[]): Promise<Row<T>[]> {
  const columns = PLAN_TABS[tab] as readonly string[];
  let raw = await readTab(token, sheet, tab);
  if (!raw?.length) {
    await addTab(token, sheet, tab, columns, raw !== null);
    raw = [[...columns]];
  }
  const header = raw[0].map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(columns.map((c) => [c, header.indexOf(c)]));
  const missing = columns.filter((c) => at[c] < 0);
  if (missing.length) throw new SheetError(`The ${tab} tab of your private sheet is missing these columns: ${missing.join(", ")}. Add them back to its first row.`);

  const old = readPlanRows(tab, raw);
  const next = change(old);
  const line = new Map<string, number>(); // id → row index on the sheet
  raw.forEach((r, i) => { if (i && r[at.id]?.trim()) line.set(r[at.id].trim(), i); });
  const width = header.length;
  const cells = (row: Cells | null, base: string[]) => {
    const out = Array.from({ length: width }, (_, i) => base[i] ?? "");
    for (const c of columns) out[at[c]] = row ? (row[c] ?? "") : "";
    return out;
  };
  const before = new Map(old.map((r) => [(r as Cells).id, planRowValues(tab, [r])[0].join("\u0000")]));
  const data: { range: string; values: string[][] }[] = [];
  const put = (i: number, values: string[]) => data.push({ range: `'${tab}'!A${i + 1}:${colName(width)}${i + 1}`, values: [values] });
  const added: string[][] = [];
  const kept = new Set<string>();
  for (const r of next) {
    const id = (r as Cells).id;
    kept.add(id);
    const i = line.get(id);
    if (i === undefined) added.push(cells(r as Cells, []));
    else if (before.get(id) !== planRowValues(tab, [r])[0].join("\u0000")) put(i, cells(r as Cells, raw[i]));
  }
  for (const r of old) {
    const id = (r as Cells).id;
    if (!kept.has(id)) put(line.get(id)!, cells(null, raw[line.get(id)!]));
  }
  if (data.length) await call(token, `${API}/${sheet}/values:batchUpdate`, { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data }) }, NOT_OWNER);
  if (added.length)
    await call(token, `${valuesUrl(sheet, `'${tab}'!A1:${colName(width)}1`, ":append")}?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: "POST", body: JSON.stringify({ values: added }) }, NOT_OWNER);
  return next;
}

/** Adds a row, or replaces the one with the same id, so trying again never counts a session twice. */
export const upsert = <R extends { id: string }>(row: R) => (rows: R[]): R[] =>
  rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];

/** Updates the toy list's public tab, at most once a day. mergePublicRows decides what may change. */
export async function savePublicRows(token: string, toyList: string, plan: Plan, today: string): Promise<void> {
  const old = await readTab(token, toyList, PUBLIC_TAB);
  const rows = mergePublicRows(old ?? [], plan, today);
  if (!rows) return;
  if (!old?.length) await addTab(token, toyList, PUBLIC_TAB, PUBLIC_COLUMNS, old !== null);
  const width = PUBLIC_COLUMNS.length;
  const length = Math.max(rows.length, old?.length ?? 0);
  const values = Array.from({ length }, (_, i) => Array.from({ length: width }, (_, c) => rows[i]?.[c] ?? ""));
  await call(token, `${valuesUrl(toyList, `'${PUBLIC_TAB}'!A1:${colName(width)}${length}`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values }) });
}
