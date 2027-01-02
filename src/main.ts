import "./style.css";
import { bindArmyExtras, bindTaskForm, renderArmy, taskRow } from "./army";
import { currentToken, editingAvailable, signOut, tokenExpires } from "./auth";
import { renderDashboard } from "./dashboard";
import { armySlug } from "./lib/armies";
import { backlogTime, type BacklogTime } from "./lib/backlog-time";
import { sortTasks } from "./lib/tasks";
import type { Army, Collection, TimeLog } from "./lib/types";
import { Store } from "./store";
import { renderState } from "./state";
import { $, el } from "./ui";
import { bindUnpainted, renderUnpainted } from "./unpainted";
import { clearPlanPages, renderPlanPage, renderPublicProgress } from "./plan";
import { renderWorkbench } from "./workbench";

const store = new Store();
let data: Collection | undefined;
let backlog: BacklogTime | undefined;
let current: Army | undefined;
type View = "dashboard" | "work" | "bench" | "now" | "desk" | "army" | "state" | "unpainted";
const VIEWS: View[] = ["dashboard", "work", "bench", "now", "desk", "army", "state", "unpainted"];
let view: View = "dashboard";

/**
 * Routes: #army/<slug>, #state (backlog by state), #unpainted (every backlog unit), and when signed in #bench, #now, #desk/<project> and #work.
 * Signed out, those four all show the dashboard.
 */
function route() {
  if (!data) return;
  const hash = location.hash;
  const m = hash.match(/^#army\/([a-z0-9-]+)$/);
  current = m ? data.armies.find((a) => armySlug(a.army) === m[1]) : undefined;
  const editing = store.canEdit;
  if (current) view = "army";
  else if (hash === "#state") view = "state";
  else if (hash === "#unpainted") view = "unpainted";
  else if (editing && hash === "#bench") view = "bench";
  else if (editing && hash === "#now") view = "now";
  else if (editing && /^#desk(\/|$)/.test(hash)) view = "desk";
  else if (editing && hash === "#work") view = "work";
  else view = "dashboard";
  // Which collection's section leads the dashboard: #gunpla puts Gunpla first, anything else Warhammer.
  $("view-dashboard").dataset.top = hash === "#gunpla" ? "gunpla" : "warhammer";

  for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
  // The header line is about the whole collection, and this page is only the backlog.
  $("head-note").hidden = view === "unpainted";
  for (const v of ["work", "bench", "now", "desk"] as const) $(`nav-${v}`).classList.toggle("on", view === v);
  $("nav-dash").classList.toggle("on", view === "dashboard" || view === "state" || view === "unpainted");
  $("nav-dash").setAttribute("href", "#dashboard");

  draw();
  window.scrollTo(0, 0);
  document.title = current
    ? `${current.army} · Miniatures Collection`
    : view === "dashboard" ? "Miniatures Collection" : view === "state" ? "Backlog by state · Miniatures Collection" : view === "unpainted" ? "Unpainted models · Miniatures Collection" : `${{ work: "Armies", bench: "Bench", now: "Right now", desk: "Desk", army: "Army" }[view]} · Miniatures Collection`;
}

function draw() {
  if (!data || !backlog) return;
  if (view === "army" && current) renderArmy(current, data, store, backlog);
  if (view === "state") renderState(backlog, store);
  if (view === "unpainted") renderUnpainted(data, backlog);
  if (view === "work") renderWorkbench(data, store);
  if (view === "bench" || view === "now" || view === "desk") renderPlanPage(view, store);
  renderPublicProgress(store);
  renderNextUp();
  renderSave();
}

const openArmy = (a: Army) => {
  location.hash = `army/${armySlug(a.army)}`;
};

// "Next up": open tasks across every army, on the dashboard.
function renderNextUp() {
  if (!data) return;
  const names = new Map(data.armies.map((a) => [armySlug(a.army), a.army]));
  const open = sortTasks(store.tasks).filter((t) => t.status === "todo");
  $("next-tasks").replaceChildren(
    ...open.slice(0, 8).map((t) => {
      const li = taskRow(t, store, names.get(t.army) ?? t.army);
      const go = el("a", "task-go", "Open");
      go.href = `#army/${t.army}`;
      go.setAttribute("aria-label", `Open ${names.get(t.army) ?? t.army}`);
      li.insertBefore(go, li.querySelector(".task-del"));
      return li;
    }),
  );
  $("next-empty").hidden = open.length > 0;
  $("next-empty").textContent = store.canEdit ? "No open tasks. Open an army to add one." : "No open tasks right now.";
  $("next-more").textContent = open.length > 8 ? `+${open.length - 8} more on the army pages` : "";
}

// Sign-in and save status. Signed out the site is read-only.
function renderSave() {
  const s = store.save;
  const status = $("save-status");
  const btn = $("signin-btn");
  btn.hidden = !editingAvailable;
  btn.textContent = store.canEdit ? "Sign out" : "Sign in to edit";
  status.className = "save-status " + s.kind;
  status.textContent =
    s.kind === "public" ? "" :
    s.kind === "saving" ? "Saving…" :
    s.kind === "saved" ? "Saved to the sheet" : s.message;
  document.body.classList.toggle("editing", store.canEdit);
}

let lockTimer: number | undefined;

/** Takes the private pages off the screen the moment my sign-in runs out. */
function lock() {
  signOut();
  store.stopEditing("Your Google sign-in has expired. Sign in again to keep editing. An unsaved session form is kept while this page stays open.");
  clearPlanPages(true);
  route();
}

async function beginEditing() {
  $("save-status").textContent = "Signing in…";
  const ok = await store.startEditing();
  window.clearTimeout(lockTimer);
  if (!ok) {
    clearPlanPages();
    route();
  } else {
    lockTimer = window.setTimeout(lock, Math.max(0, (tokenExpires() ?? 0) - Date.now()));
    if (!location.hash || location.hash === "#" || location.hash === "#dashboard") location.hash = "bench";
    else route();
  }
}

function bindSignIn() {
  $("signin-btn").addEventListener("click", async () => {
    if (!store.canEdit) await beginEditing();
    else {
      window.clearTimeout(lockTimer);
      signOut();
      store.stopEditing();
      clearPlanPages();
      if (view === "work" || view === "bench" || view === "now" || view === "desk") location.hash = "";
      else route();
    }
  });
}

async function load() {
  const base = import.meta.env.BASE_URL;
  try {
    const [collection, logs] = await Promise.all([
      fetch(`${base}data/collection.json`).then((r) => (r.ok ? (r.json() as Promise<Collection>) : Promise.reject(new Error(`collection.json: ${r.status}`)))),
      fetch(`${base}data/time-logs.json`).then((r) => (r.ok ? (r.json() as Promise<TimeLog[]>) : [])),
    ]);
    data = collection;
    // Hours estimates for the backlog, worked out once for the dashboard, #state and army pages.
    backlog = backlogTime(data, logs, new Date(data.generatedAt));
    renderDashboard(data, logs, openArmy, backlog);
  } catch (err) {
    const box = el("div", "error", `Couldn't load the collection data (${(err as Error).message}). Try reloading the page.`);
    document.querySelector(".grid")?.replaceWith(box);
    return;
  }
  bindSignIn();
  bindTaskForm(store, () => current);
  bindArmyExtras(store);
  bindUnpainted();
  await store.load(base);
  store.onChange(draw);
  window.addEventListener("hashchange", route);
  // Timers pause while a laptop sleeps, so check again when the page comes back.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && store.plan && !currentToken()) lock();
  });
  bindCopyLinks();
  route();
  // Still signed in from earlier in this tab: go straight back to editing.
  if (editingAvailable && currentToken()) await beginEditing();
}

/** "Copy link" buttons on each collection heading: copies a link that opens the dashboard with that collection first. */
function bindCopyLinks() {
  document.querySelectorAll<HTMLButtonElement>("button.linkcopy").forEach((btn) => {
    const label = btn.textContent ?? "Copy link";
    btn.addEventListener("click", async () => {
      const url = `${location.origin}${location.pathname}#${btn.dataset.top}`;
      try {
        await navigator.clipboard.writeText(url);
        btn.textContent = "Copied";
      } catch {
        btn.textContent = url;
      }
      window.setTimeout(() => (btn.textContent = label), 1600);
    });
  });
}

load();
