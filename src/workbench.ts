import { taskRow } from "./army";
import { armySlug } from "./lib/armies";
import { newTask, sortTasks } from "./lib/tasks";
import { torontoDate } from "./lib/stats";
import type { Army, Collection } from "./lib/types";
import { workableUnits, type WorkableUnit } from "./lib/worklog";
import type { Store } from "./store";
import { $, el, fmt } from "./ui";

// Which armies I'm working on: a per-browser convenience.
const PICKED_KEY = "miniatures-dashboard:working-on";
function loadPicked(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(PICKED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}
function savePicked(p: Set<string>) {
  try {
    localStorage.setItem(PICKED_KEY, JSON.stringify([...p]));
  } catch {
    /* storage blocked: the choice lasts for this page */
  }
}
const picked = loadPicked();

/** Replaces the picked armies, e.g. from an "Up next" card, so the Workbench opens on just those. */
export function pickArmies(slugs: string[]) {
  picked.clear();
  for (const s of slugs) picked.add(s);
  savePicked(picked);
}

export interface ArmyWork {
  army: Army;
  slug: string;
  units: WorkableUnit[];
  models: number;
  pts: number;
  openTasks: number;
}

/** Armies with something to work on: in-progress units or open tasks, most models first. */
export function armiesInProgress(data: Collection, store: Store): ArmyWork[] {
  const year = torontoDate(data.generatedAt).getUTCFullYear();
  return data.armies
    .map((army) => {
      const slug = armySlug(army.army);
      const units = workableUnits(army, data.projects, data.armies, year);
      return {
        army,
        slug,
        units,
        models: units.reduce((s, u) => s + u.models, 0),
        pts: units.reduce((s, u) => s + u.pts, 0),
        openTasks: store.tasks.filter((t) => t.army === slug && t.status === "todo").length,
      };
    })
    .filter((a) => a.units.length || a.openTasks)
    .sort((a, b) => b.models - a.models || b.openTasks - a.openTasks);
}


// Workbench ------------------------------------------------------------------
export function renderWorkbench(data: Collection, store: Store) {
  const list = armiesInProgress(data, store);
  const maxModels = Math.max(1, ...list.map((a) => a.models));

  // In-progress breakdown, each row a toggle for "working on this"
  const rows = $("wb-armies");
  rows.replaceChildren(
    ...list.map((a) => {
      const id = `wb-pick-${a.slug}`;
      const row = el("label", "wb-army" + (picked.has(a.slug) ? " on" : ""));
      row.htmlFor = id;
      const box = el("input");
      box.type = "checkbox";
      box.id = id;
      box.checked = picked.has(a.slug);
      box.addEventListener("change", () => {
        if (box.checked) picked.add(a.slug);
        else picked.delete(a.slug);
        savePicked(picked);
        renderWorkbench(data, store);
      });
      const name = el("span", "wb-name", a.army.army);
      const bar = el("span", "wb-bar");
      const fill = el("span", "wb-fill");
      fill.style.width = (a.models / maxModels) * 100 + "%";
      bar.append(fill);
      const nums = el("span", "wb-nums");
      nums.append(
        el("b", undefined, fmt(a.models)), document.createTextNode(" models · "),
        document.createTextNode(`${fmt(a.units.length)} ${a.units.length === 1 ? "unit" : "units"} · ${fmt(a.pts)} pts`),
      );
      const tasks = el("span", "wb-tasks", a.openTasks ? `${a.openTasks} open ${a.openTasks === 1 ? "task" : "tasks"}` : "no tasks");
      row.append(box, name, bar, nums, tasks);
      return row;
    }),
  );
  $("wb-armies-empty").hidden = list.length > 0;
  const total = list.reduce((s, a) => s + a.models, 0);
  $("wb-total").textContent = list.length ? `${fmt(total)} models across ${list.length} armies` : "";

  // Upcoming tasks for the picked armies
  const chosen = list.filter((a) => picked.has(a.slug));
  const cols = $("wb-tasks");
  cols.replaceChildren(
    ...chosen.map((a) => {
      const card = el("section", "card wb-col");
      const head = el("div", "ch");
      const link = el("a", "wb-col-name", a.army.army);
      link.href = `#army/${a.slug}`;
      head.append(link, el("span", "note", `${a.openTasks} open`));
      const ul = el("ul", "tasks");
      const open = sortTasks(store.tasks.filter((t) => t.army === a.slug && t.status === "todo"));
      ul.append(...open.map((t) => taskRow(t, store)));
      const form = el("form", "row-form wb-add");
      const input = el("input");
      input.type = "text";
      input.placeholder = "Add a task";
      input.setAttribute("aria-label", `Add a task for ${a.army.army}`);
      input.required = true;
      const add = el("button", "btn", "Add");
      add.type = "submit";
      form.append(input, add);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        const task = newTask(a.slug, text);
        store.apply((ts) => [...ts, task]);
      });
      card.append(head, ul);
      if (!open.length) card.append(el("p", "empty", "No open tasks."));
      card.append(form);
      return card;
    }),
  );
  $("wb-tasks-empty").hidden = chosen.length > 0;
}

export function flash(message: string) {
  const t = $("toast");
  t.textContent = message;
  t.hidden = false;
  clearTimeout(Number(t.dataset.timer));
  t.dataset.timer = String(window.setTimeout(() => (t.hidden = true), 4000));
}
