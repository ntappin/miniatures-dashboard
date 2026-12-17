import { armyForFaction, armySlug, projectsForArmy } from "./lib/armies";
import { hoursText, type BacklogTime, type UnitTime } from "./lib/backlog-time";
import { nextStep } from "./lib/estimate";
import { armySummary, type ArmySummary, type SummaryRow } from "./lib/army-summary";
import { filterPainted, sortPainted, type PaintedSort } from "./lib/painted";
import { newTask, removeTask, sortTasks, toggleTask, type Task } from "./lib/tasks";
import type { Army, Collection, PaintedUnit, Project } from "./lib/types";
import type { Store } from "./store";
import { $, el, fmt, one, pct } from "./ui";

/**
 * Rows picked for a new task on the army page, by row id (the row's place in
 * collection.projects), so units with the same name act separately. Starts
 * again when you open another army.
 */
const draft = { army: "", rows: [] as number[], title: "" };
/** Which row's size-match panel is open, as "army slug|row id". */
let sizeOpen: string | undefined;
/** The painted-models list: its search and sort. The search resets when the army changes. */
const painted = { query: "", key: "unit" as PaintedSort, desc: false };
/** The last render's inputs, so the controls can redraw the page without the router. */
let last: { army: Army; data: Collection; store: Store; bt: BacklogTime; units: Project[] } | undefined;

/** Units for an army: backlog first, then this year's, then earlier years. */
function orderUnits(units: Project[], year: number): Project[] {
  const rank = (p: Project) => (p.year === null ? 0 : p.year === year ? 1 : 2);
  return [...units].sort((a, b) => rank(a) - rank(b) || (b.year ?? 0) - (a.year ?? 0) || a.unit.localeCompare(b.unit));
}

export function taskRow(t: Task, store: Store, armyName?: string): HTMLLIElement {
  const li = el("li", "task" + (t.status === "done" ? " done" : ""));
  const id = `task-${t.id}`;
  const box = el("input");
  box.type = "checkbox";
  box.id = id;
  box.checked = t.status === "done";
  box.disabled = !store.canEdit;
  box.addEventListener("change", () => store.apply((ts) => toggleTask(ts, t.id)));
  const label = el("label");
  label.htmlFor = id;
  label.append(el("span", "task-title", t.title));
  const meta: string[] = [];
  if (armyName) meta.push(armyName);
  if (t.unit) meta.push(t.unit);
  if (t.status === "done" && t.done) meta.push("done " + new Date(t.done).toLocaleDateString("en-CA", { month: "short", day: "numeric" }));
  if (meta.length) label.append(el("span", "task-meta", meta.join(" · ")));
  li.append(box, label);
  if (store.canEdit) {
    const del = el("button", "task-del", "Delete");
    del.type = "button";
    del.setAttribute("aria-label", `Delete task: ${t.title}`);
    del.addEventListener("click", () => store.apply((ts) => removeTask(ts, t.id)));
    li.append(del);
  }
  return li;
}

export function renderArmy(army: Army, data: Collection, store: Store, bt: BacklogTime) {
  const slug = armySlug(army.army);
  if (draft.army !== slug) {
    Object.assign(draft, { army: slug, rows: [], title: "" });
    painted.query = "";
  }
  const rowId = (u: Project) => data.projects.indexOf(u);
  if (sizeOpen && !sizeOpen.startsWith(slug + "|")) sizeOpen = undefined;
  const year = new Date(data.generatedAt).getUTCFullYear();
  const units = orderUnits(projectsForArmy(army, data.projects, data.armies), year);
  const backlog = units.filter((u) => u.year === null);

  document.title = `${army.army} · Miniatures Collection`;
  $("army-name").textContent = army.army;
  $("army-sub").textContent = `${army.group} · ${army.source || "source not noted"}`;
  $("a-models").textContent = fmt(army.models);
  $("a-total").textContent = fmt(army.totalPts);
  $("a-painted").textContent = fmt(army.paintedPts);
  $("a-unpainted").textContent = fmt(army.unpaintedPts);
  $("a-share").textContent = pct(army.totalPts ? army.paintedPts / army.totalPts : 0);
  $("a-backlog").textContent = backlog.length ? `${fmt(backlog.length)} units · ${fmt(backlog.reduce((s, u) => s + u.models, 0))} models` : "—";

  // Time left: estimated hours for this army's backlog, out of the full estimate.
  const time = bt.armies.find((a) => a.slug === slug);
  const left = $("a-left");
  if (time?.estimated) left.replaceChildren(document.createTextNode(`${hoursText(time.remaining)} h `), el("small", undefined, `of ${hoursText(time.full)} h`));
  else left.textContent = "—";
  last = { army, data, store, bt, units };
  const noBase = backlog.filter((u) => !bt.byProject.get(u)?.estimate);
  const nbNote = $("army-nobase");
  nbNote.hidden = !noBase.length;
  nbNote.textContent = noBase.length
    ? `${noBase.length === 1 ? "1 unit has" : `${noBase.length} units have`} no base yet, so ${noBase.length === 1 ? "it's" : "they're"} left out of Time left: ${noBase.map((u) => u.unit).join(", ")}. ` +
      'Rename them on the in progress tab to match GW\'s Base Size Guide, or add them to the "extra bases" tab of the 40k datasource sheet.'
    : "";

  // Unit picker for new tasks
  const pick = $("task-unit") as HTMLSelectElement;
  const current = pick.value;
  pick.replaceChildren(new Option("No specific unit", ""));
  for (const u of units.filter((u) => u.year === null || u.year === year)) pick.append(new Option(u.unit, u.unit));
  pick.value = [...pick.options].some((o) => o.value === current) ? current : "";

  // Tasks
  const list = $("army-tasks");
  const mine = sortTasks(store.tasks.filter((t) => t.army === slug));
  list.replaceChildren(...mine.map((t) => taskRow(t, store)));
  const open = mine.filter((t) => t.status === "todo").length;
  $("army-task-count").textContent = mine.length ? `${open} to do · ${mine.length - open} done` : "";
  $("army-tasks-empty").hidden = mine.length > 0;
  $("army-tasks-empty").textContent = "No tasks for this army right now.";
  $("task-form").hidden = !store.canEdit;

  renderDraft(army, data.projects, store);
  renderUnitsBar(army, data.projects, units, store);
  renderSizePanel(slug, units, bt, rowId);
  renderPainted(data.painted ?? [], army, data);

  // Subtotals: the in progress footer on the units table, and the whole army card.
  const sum = armySummary(army, data.projects, data.armies, data.painted ?? []);
  const hours = time?.estimated ? time : undefined;
  const foot = el("tr");
  const label = el("th", undefined, `In progress · ${fmt(sum.inProgress.units)} ${sum.inProgress.units === 1 ? "unit" : "units"}`);
  label.scope = "row";
  label.colSpan = 2;
  foot.append(
    el("td", "sel"),
    label,
    el("td", undefined, fmt(sum.inProgress.pts)),
    el("td", undefined, fmt(sum.inProgress.models)),
    el("td", "left", hours ? `${hoursText(hours.remaining)} h` : "—"),
    el("td", undefined, hours ? `${hoursText(hours.full)} h` : "—"),
    el("td"),
    el("td", "tl"),
    el("td"),
  );
  $("army-units-foot").replaceChildren(...(sum.inProgress.units ? [foot] : []));
  renderWhole(sum);

  // Units table. Backlog rows get hours; done rows leave those columns blank.
  const body = document.querySelector("#army-units tbody")!;
  $("army-units-empty").hidden = units.length > 0;
  $("army-units-wrap").hidden = units.length === 0;
  body.replaceChildren(
    ...units.map((u) => {
      const id = rowId(u);
      const inDraft = draft.rows.includes(id);
      const tr = el("tr", (u.year === null ? "" : "done-row") + (inDraft ? " picked" : ""));
      const when = u.year === null ? "In progress" : String(u.year);
      const pill = el("span", "pill " + (u.year === null ? "pill-prog" : u.year === year ? "pill-year" : "pill-old"), when);
      const unitCell = el("td");
      if (store.canEdit && u.year === null) {
        // Clicking backlog unit names builds a draft task in the Tasks panel. Done rows can't be added.
        const btn = el("button", "unit-link", u.unit);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(inDraft));
        btn.title = inDraft ? "Remove from the new task" : "Add to a new task";
        btn.addEventListener("click", () => {
          draft.rows = inDraft ? draft.rows.filter((x) => x !== id) : [...draft.rows, id];
          renderArmy(army, data, store, bt);
          (document.querySelector(`#army-units .unit-link[data-row="${id}"]`) as HTMLElement | null)?.focus();
        });
        btn.dataset.row = String(id);
        unitCell.append(btn);
      } else unitCell.textContent = u.unit;
      const whenCell = el("td");
      whenCell.append(pill);
      const selCell = el("td", "sel");
      if (store.canEdit && u.year === null) {
        const box = el("input");
        box.type = "checkbox";
        box.checked = inDraft;
        box.setAttribute("aria-label", `Select ${u.unit} for a task`);
        box.addEventListener("change", () => {
          draft.rows = box.checked ? [...draft.rows, id] : draft.rows.filter((x) => x !== id);
          renderArmy(army, data, store, bt);
        });
        selCell.append(box);
      }
      tr.append(selCell, unitCell, el("td", undefined, u.state || "—"), el("td", undefined, u.pts ? fmt(u.pts) : "—"), el("td", undefined, fmt(u.models)));
      tr.append(...timeCells(u, bt.byProject.get(u), `${slug}|${id}`, () => renderArmy(army, data, store, bt)), whenCell);
      return tr;
    }),
  );
}

/** Left, Full, Target and Size match cells for one unit row. Blank on done rows. */
function timeCells(u: Project, t: UnitTime | undefined, key: string, redraw: () => void): HTMLTableCellElement[] {
  if (u.year !== null || !t) return [el("td"), el("td"), el("td"), el("td", "tl")];
  const e = t.estimate;
  const target = el("td", undefined, u.targetHours !== undefined ? `${hoursText(u.targetHours)} h` : "—");
  const size = el("td", "tl");
  if (e) {
    const btn = el("button", "lnk size-btn", e.sizeLabel);
    btn.type = "button";
    btn.dataset.size = key;
    btn.setAttribute("aria-expanded", String(sizeOpen === key));
    btn.setAttribute("aria-controls", "size-panel");
    btn.setAttribute("aria-label", `${e.sizeLabel}: how ${u.unit} was estimated`);
    btn.addEventListener("click", () => {
      sizeOpen = sizeOpen === key ? undefined : key;
      redraw();
      if (sizeOpen) $("size-panel").focus();
    });
    size.append(btn);
    if (e.confidence === "low") size.append(el("span", "rough", "rough"));
  } else size.append(el("span", "nobase", "no base yet"));
  return [
    el("td", "left", e ? `${hoursText(e.remainingHours)} h` : "—"),
    el("td", undefined, e ? `${hoursText(e.fullHours)} h` : "—"),
    target,
    size,
  ];
}

/** The panel that shows what a unit's estimate was based on. */
function renderSizePanel(slug: string, units: Project[], bt: BacklogTime, rowId: (u: Project) => number) {
  const panel = $("size-panel");
  const unit = sizeOpen ? units.find((u) => `${slug}|${rowId(u)}` === sizeOpen) : undefined;
  const e = unit ? bt.byProject.get(unit)?.estimate : undefined;
  panel.hidden = !unit || !e;
  if (!unit || !e) {
    panel.replaceChildren();
    return;
  }
  const close = el("button", "lnk", "Close");
  close.type = "button";
  close.addEventListener("click", () => {
    const key = sizeOpen;
    sizeOpen = undefined;
    panel.hidden = true;
    panel.replaceChildren();
    const btn = document.querySelector(`#army-units .size-btn[data-size="${CSS.escape(key ?? "")}"]`) as HTMLElement | null;
    btn?.setAttribute("aria-expanded", "false");
    btn?.focus();
  });
  const head = el("div", "sp-head");
  const h = el("h3", undefined, `How ${unit.unit} was estimated`);
  h.id = "size-panel-h";
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-labelledby", "size-panel-h");
  head.append(h, close);

  const how = el("p");
  how.append(
    document.createTextNode(`Base: `), el("b", undefined, e.sizeLabel), document.createTextNode(". Weighted median of the logged work below (newer and closer-sized work counts more): "),
    el("b", undefined, `${one(e.minutesPerModel)} min per model`), document.createTextNode(` × ${fmt(unit.models)} ${unit.models === 1 ? "model" : "models"} = `),
    el("b", undefined, `${hoursText(e.fullHours)} h`), document.createTextNode(` full estimate (range ${hoursText(e.lowHours)}–${hoursText(e.highHours)} h).`),
  );
  const done = el("p");
  done.append(
    document.createTextNode(`"${unit.state || "not started"}" counts as ${Math.round(e.doneShare * 100)}% done, so about `),
    el("b", undefined, `${hoursText(e.remainingHours)} h`), document.createTextNode(" left."),
    ...(unit.targetHours !== undefined ? [document.createTextNode(` Your target: ${hoursText(unit.targetHours)} h (not used in the estimate).`)] : []),
  );
  panel.replaceChildren(head, how, done);
  if (e.confidence === "low") panel.append(el("p", undefined, "Few logged projects are close to this size, so treat this as a rough guess."));

  const table = el("table");
  const thead = el("thead");
  const hr = el("tr");
  hr.append(el("th", undefined, "Logged work"), el("th", undefined, "Year"), el("th", undefined, "Models"), el("th", undefined, "Min/model"));
  thead.append(hr);
  const tbody = el("tbody");
  tbody.append(
    ...e.matches.map((m) => {
      const tr = el("tr");
      tr.append(el("td", undefined, m.label), el("td", undefined, m.year === null ? "—" : String(m.year)), el("td", undefined, fmt(m.models)), el("td", undefined, one(m.minutesPerModel)));
      return tr;
    }),
  );
  table.append(thead, tbody);
  panel.append(table);
}

/** Default task titles: the shared next step when every picked row has the same one. */
function draftTitles(picked: Project[]) {
  const steps = new Set(picked.map((u) => nextStep(u.state)));
  const step = steps.size === 1 ? [...steps][0] : "Next step";
  const n = picked.length;
  return {
    one: n === 1 ? `${step}: ${picked[0].unit}` : `${step} for ${n} units`,
    each: (u: Project) => nextStep(u.state),
  };
}

/** The draft task in the Tasks panel: rows picked from the table, added as one task or one task per row. */
function renderDraft(army: Army, projects: Project[], store: Store) {
  const box = $("task-draft");
  box.hidden = !store.canEdit || !draft.rows.length;
  if (box.hidden) {
    box.replaceChildren();
    return;
  }
  const slug = armySlug(army.army);
  const picked = draft.rows.map((id) => projects[id]).filter((u): u is Project => !!u);
  const titles = draftTitles(picked);
  const redraw = () => renderDraft(army, projects, store);
  const syncTable = () => {
    for (const b of document.querySelectorAll<HTMLButtonElement>("#army-units .unit-link")) {
      const on = draft.rows.includes(Number(b.dataset.row));
      b.setAttribute("aria-pressed", String(on));
      b.closest("tr")?.classList.toggle("picked", on);
    }
  };

  const list = el("ul");
  list.append(
    ...draft.rows.map((id) => {
      const name = projects[id]?.unit ?? "";
      const li = el("li", undefined, name);
      const rm = el("button", "lnk", "Remove");
      rm.type = "button";
      rm.setAttribute("aria-label", `Remove ${name} from the new task`);
      rm.addEventListener("click", () => {
        draft.rows = draft.rows.filter((x) => x !== id);
        redraw();
        syncTable();
        if (!draft.rows.length) ($("task-title") as HTMLInputElement).focus();
      });
      li.append(rm);
      return li;
    }),
  );

  const label = el("label", "sr", "Task title");
  label.htmlFor = "draft-title";
  const input = el("input");
  input.id = "draft-title";
  input.type = "text";
  input.autocomplete = "off";
  input.placeholder = titles.one;
  input.value = draft.title;
  input.addEventListener("input", () => (draft.title = input.value));

  const add = (tasks: Task[]) => {
    store.apply((ts) => [...ts, ...tasks]);
    Object.assign(draft, { rows: [], title: "" });
    redraw();
    syncTable();
    ($("task-title") as HTMLInputElement).focus();
  };
  const oneBtn = el("button", "btn primary", "Add as one task");
  oneBtn.type = "button";
  oneBtn.addEventListener("click", () => add([newTask(slug, draft.title.trim() || titles.one, picked.map((u) => u.unit).join("; "))]));
  const eachBtn = el("button", "btn outline", "One task each");
  eachBtn.type = "button";
  eachBtn.disabled = picked.length < 2;
  eachBtn.addEventListener("click", () => add(picked.map((u) => newTask(slug, draft.title.trim() || titles.each(u), u.unit))));
  const clear = el("button", "lnk", "Clear");
  clear.type = "button";
  clear.addEventListener("click", () => {
    Object.assign(draft, { rows: [], title: "" });
    redraw();
    syncTable();
  });

  const row = el("div", "row");
  row.append(oneBtn, eachBtn, clear);
  box.replaceChildren(
    el("h3", undefined, `New task · ${picked.length} ${picked.length === 1 ? "unit" : "units"}`),
    list,
    label,
    input,
    row,
    el("p", "note", "Small units can share a task; big models usually get their own. Leave the title blank to use the one shown."),
  );
}

/** Wires the add-task form once; it always adds to whichever army is showing. */
export function bindTaskForm(store: Store, currentArmy: () => Army | undefined) {
  const form = $("task-form") as HTMLFormElement;
  const title = $("task-title") as HTMLInputElement;
  const unit = $("task-unit") as HTMLSelectElement;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const army = currentArmy();
    const text = title.value.trim();
    if (!army || !text) return;
    const task = newTask(armySlug(army.army), text, unit.value || undefined);
    store.apply((ts) => [...ts, task]);
    title.value = "";
    title.focus();
  });
}

/** The selection bar above the units table: one task for every ticked backlog unit in this army. */
function renderUnitsBar(army: Army, projects: Project[], units: Project[], store: Store) {
  const slug = armySlug(army.army);
  const bar = $("units-bar");
  const picked = draft.rows.map((id) => projects[id]).filter((u): u is Project => !!u);
  bar.hidden = !store.canEdit || !picked.length;
  const backlog = units.filter((u) => u.year === null);
  const all = $("units-all") as HTMLInputElement;
  all.hidden = !store.canEdit;
  all.checked = backlog.length > 0 && backlog.every((u) => draft.rows.includes(projects.indexOf(u)));
  all.indeterminate = !all.checked && backlog.some((u) => draft.rows.includes(projects.indexOf(u)));
  if (bar.hidden) return;
  const n = picked.length;
  $("units-bar-count").textContent = `${n} selected`;
  const title = $("units-bar-title") as HTMLInputElement;
  title.placeholder = draftTitles(picked).one;
  title.value = draft.title;
  $("units-bar-add").textContent = `Add task to ${n} ${n === 1 ? "unit" : "units"}`;
  // Event handlers are rebound each draw, so they always see the current selection.
  title.oninput = () => (draft.title = title.value);
  ($("units-bar-add") as HTMLButtonElement).onclick = () => {
    const task = newTask(slug, title.value.trim() || draftTitles(picked).one, picked.map((u) => u.unit).join("; "));
    store.apply((ts) => [...ts, task]);
    Object.assign(draft, { rows: [], title: "" });
    renderArmy(army, last!.data, store, last!.bt);
  };
  ($("units-bar-clear") as HTMLButtonElement).onclick = () => {
    Object.assign(draft, { rows: [], title: "" });
    renderArmy(army, last!.data, store, last!.bt);
  };
}

/** Painted rows for this army from the army tabs: search and sortable columns. */
function renderPainted(all: PaintedUnit[], army: Army, data: Collection) {
  const card = $("army-painted-card");
  const mine = all.filter((p) => armyForFaction(p.tab, data.armies) === army);
  card.hidden = !mine.length;
  if (!mine.length) return;
  const search = $("painted-search") as HTMLInputElement;
  if (search.value !== painted.query) search.value = painted.query;

  const rows = sortPainted(filterPainted(mine, painted.query), painted.key, painted.desc);
  $("painted-count").textContent = `${rows.length} of ${mine.length} units · ${fmt(rows.reduce((s, u) => s + u.models, 0))} models`;
  $("painted-empty").hidden = rows.length > 0;
  $("army-painted").querySelector("tbody")!.replaceChildren(
    ...rows.map((u) => {
      const tr = el("tr");
      tr.append(el("td", undefined, u.unit), el("td", undefined, u.base || "—"), el("td", undefined, fmt(u.models)));
      return tr;
    }),
  );
  const pf = el("tr");
  const pl = el("th", undefined, `Done · ${fmt(rows.length)} ${rows.length === 1 ? "unit" : "units"}`);
  pl.scope = "row";
  pf.append(pl, el("td"), el("td", undefined, fmt(rows.reduce((s, u) => s + u.models, 0))));
  $("painted-foot").replaceChildren(...(rows.length ? [pf] : []));
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#army-painted [data-sort]")) {
    const on = btn.dataset.sort === painted.key;
    btn.closest("th")!.setAttribute("aria-sort", on ? (painted.desc ? "descending" : "ascending") : "none");
  }
}

/** Wires the selection bar, the select-all box and the painted list's controls. Call once. */
export function bindArmyExtras(store: Store) {
  const redraw = () => last && renderArmy(last.army, last.data, store, last.bt);
  ($("units-all") as HTMLInputElement).addEventListener("change", (e) => {
    if (!last) return;
    const { data, units } = last;
    const ids = units.filter((u) => u.year === null).map((u) => data.projects.indexOf(u));
    const on = (e.target as HTMLInputElement).checked;
    draft.rows = on ? [...new Set([...draft.rows, ...ids])] : draft.rows.filter((x) => !ids.includes(x));
    redraw();
  });
  ($("painted-search") as HTMLInputElement).addEventListener("input", (e) => {
    painted.query = (e.target as HTMLInputElement).value;
    redraw();
  });
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#army-painted [data-sort]")) {
    btn.addEventListener("click", () => {
      const key = btn.dataset.sort as PaintedSort;
      if (painted.key === key) painted.desc = !painted.desc;
      else Object.assign(painted, { key, desc: false });
      redraw();
    });
  }
}

/** The whole army card: in progress, done and the total, with a note when the rows and the 11th tab disagree. */
function renderWhole(sum: ArmySummary) {
  const row = (name: string, r: SummaryRow, sub?: string) => {
    const tr = el("tr");
    const th = el("th", undefined, name);
    th.scope = "row";
    if (sub) th.append(el("span", "whole-sub", sub));
    tr.append(th, el("td", undefined, r.units === null ? "—" : fmt(r.units)), el("td", undefined, fmt(r.models)), el("td", undefined, fmt(r.pts)));
    return tr;
  };
  $("army-whole").querySelector("tbody")!.replaceChildren(
    row("In progress", sum.inProgress, "in progress tab"),
    row("Done", sum.done, sum.done.from),
  );
  $("army-whole").querySelector("tfoot")!.replaceChildren(row("Whole army", sum.whole));

  const gaps: string[] = [];
  const dm = sum.whole.models - sum.sheet.models;
  const dp = sum.whole.pts - sum.sheet.pts;
  if (dm) gaps.push(`${fmt(Math.abs(dm))} ${dm > 0 ? "more" : "fewer"} models than its ${fmt(sum.sheet.models)}`);
  if (Math.abs(dp) >= 0.5) gaps.push(`${fmt(Math.abs(dp))} ${dp > 0 ? "more" : "fewer"} pts than its ${fmt(sum.sheet.pts)}`);
  const note = $("army-whole-note");
  note.textContent =
    (sum.done.from === "11th tab"
      ? "No army tab lists painted units for this army yet, so Done comes from the 11th tab: its painted points, and its models minus the backlog."
      : "Done points are the 11th tab's painted total; the army tabs don't list points.") +
    (gaps.length ? ` These rows add up to ${gaps.join(" and ")}, so one of the tabs may need a fix.` : "");
}
