import {
  hoursRange, isDone, isOpen, newStep, nextStep, num, orderBeforeNext, projectTotals, sessionHours, spraysAllowed, stepsFor, stepsOf, uid,
  type Plan, type Row, type Setting,
} from "./lib/plan";
import { localDate, type Store } from "./store";
import { $, el } from "./ui";
import { flash } from "./workbench";

/**
 * The Bench (#bench), Right now (#now) and Desk (#desk/<project>) pages.
 * They draw only from store.plan, which exists only after the owner signs in.
 */
type Page = "bench" | "now" | "desk";
type Project = Row<"projects">;
type Step = Row<"steps">;

// What's typed or open on the page. Kept in memory so a save finishing doesn't wipe it.
const blank = () => ({
  text: {} as Record<string, string>,
  own: undefined as string | undefined, // project with its "my own step" box open
  grill: undefined as string | undefined, // project being asked about; "" is my goals
  skipped: new Set<string>(),
  open: new Set<string>(), // open step details
  log: undefined as { id: string; project: string; steps: Set<string>; finished: Set<string>; busy?: boolean; error?: string } | undefined,
  setting: { place: "home", company: false, allIn: false } as Setting,
  notToday: new Set<string>(),
});
let ui = blank();

// The session I've started, so a reload or a locked phone doesn't lose the start time.
const NOW_KEY = "miniatures-dashboard:session";
interface Started { step: string; project: string; date: string; start: string }
const started = {
  get(): Started | undefined {
    try { return (JSON.parse(localStorage.getItem(NOW_KEY) ?? "null") as Started | null) ?? undefined; } catch { return undefined; }
  },
  set(v?: Started) {
    try { if (v) localStorage.setItem(NOW_KEY, JSON.stringify(v)); else localStorage.removeItem(NOW_KEY); } catch { /* storage blocked */ }
  },
};

/**
 * Empties all three private pages. When my sign-in runs out, an unsaved session
 * form is kept in memory for when I sign back in; signing out drops everything.
 */
export function clearPlanPages(keepForm = false) {
  const { log, text } = ui;
  ui = blank();
  if (keepForm && log) {
    log.busy = false;
    ui.log = log;
    for (const k of Object.keys(text)) if (k.startsWith("log-")) ui.text[k] = text[k];
  }
  if (!keepForm) started.set();
  for (const p of ["bench", "now", "desk"]) $(`view-${p}`).replaceChildren();
}

const clock = (d = new Date()) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// Small builders ---------------------------------------------------------------

type Child = Node | string | false | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = el(tag, cls || undefined);
  e.append(...kids.filter((k): k is Node | string => !!k));
  return e;
}
function button(label: string, cls: string, onClick: () => void, pressed?: boolean) {
  const b = el("button", `btn ${cls}`.trim(), label);
  b.type = "button";
  if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
  b.addEventListener("click", onClick);
  return b;
}
function link(label: string, href: string, cls = "") {
  const a = el("a", cls || undefined, label);
  a.href = href;
  return a;
}
function input(id: string, type = "text", fallback = "") {
  const i = el("input");
  i.type = type;
  i.id = id;
  i.value = ui.text[id] ?? fallback;
  i.addEventListener("input", () => (ui.text[id] = i.value));
  return i;
}
function field(label: string, control: HTMLElement) {
  const l = h("label", "pl-field", label, control);
  (l as HTMLLabelElement).htmlFor = control.id;
  return l;
}
const take = (id: string) => {
  const v = (ui.text[id] ?? "").trim();
  delete ui.text[id];
  return v;
};
const dateLabel = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + "T12:00:00").toLocaleDateString("en-CA", { month: "short", day: "numeric" }) : d);
const tag = (p: Project) => h("span", `pl-tag ${p.kind === "Gunpla" ? "is-gunpla" : "is-warhammer"}`, p.kind);
const stageBar = (n: number) => {
  const bar = h("span", "pl-stage", ...[0, 1, 2, 3, 4].map((i) => h("i", i < n ? `b${i}` : "")));
  bar.setAttribute("aria-hidden", "true");
  return bar;
};
const byId = <T extends { id: string }>(rows: T[], id: string) => rows.find((r) => r.id === id);

// Drawing ----------------------------------------------------------------------

export function renderPlanPage(page: Page, store: Store) {
  const root = $(`view-${page}`);
  const again = () => renderPlanPage(page, store);
  const plan = store.plan;
  if (!plan) {
    root.replaceChildren();
    return;
  }
  // Keep the cursor where it was when a save finishes while I'm typing.
  const active = document.activeElement as HTMLInputElement | null;
  const focus = active && root.contains(active) && active.id ? { id: active.id, at: active.type === "text" ? active.selectionStart : null } : undefined;
  root.replaceChildren(...(page === "bench" ? bench(plan, store, again) : page === "now" ? rightNow(plan, store, again) : desk(plan, store, again)));
  if (focus) {
    const e = document.getElementById(focus.id) as HTMLInputElement | null;
    e?.focus({ preventScroll: true });
    if (e && focus.at !== null) e.setSelectionRange(focus.at, focus.at);
  }
}

const setStep = (store: Store, id: string, change: Partial<Step>) => store.changePlan("steps", (rows) => rows.map((s) => (s.id === id ? { ...s, ...change } : s)));

const FEEDBACK: Record<string, string> = {
  split: "Marked too big. Ask Claude to split it.",
  change: "Marked to change. Ask Claude for another step.",
  longer: "Marked as taking longer. Ask Claude to raise the estimate.",
  less: "Marked as taking less time. Ask Claude to lower the estimate.",
};
const toggleFeedback = (store: Store, s: Step, v: string) => setStep(store, s.id, { feedback: s.feedback === v ? "" : v });

// Grill me ---------------------------------------------------------------------

function grill(plan: Plan, store: Store, project: string, again: () => void, close?: () => void): HTMLElement {
  const list = plan.questions.filter((q) => q.project === (project || "goals"));
  const open = list.filter((q) => !q.answer && !ui.skipped.has(q.id));
  const q = open[0];
  const box = h("section", "pl-grill");
  box.setAttribute("aria-live", "polite");
  if (!q) {
    box.append(h("p", "pl-q", "No open questions here."), h("p", "pl-dim", "Your answers are saved for Claude. Ask in the project chat for more questions, or for new steps based on your answers."));
    if (close) box.append(button("Close", "ghost", close));
    return box;
  }
  const answer = (a: string) => {
    if (!a) return;
    void store.changePlan("questions", (rows) => rows.map((r) => (r.id === q.id ? { ...r, answer: a, answered: localDate() } : r)));
  };
  const own = input(`answer-${q.id}`);
  const form = h("form", "pl-row", own, h("button", "btn ghost", "Save answer"));
  own.setAttribute("aria-label", "Your own answer");
  own.placeholder = "Or type your answer";
  form.addEventListener("submit", (e) => { e.preventDefault(); answer(take(own.id)); });
  box.append(
    h("div", "pl-dim", `${open.length} ${open.length === 1 ? "question" : "questions"} left`),
    h("p", "pl-q", q.question),
    h("div", "pl-row", ...q.options.split("|").map((o) => o.trim()).filter(Boolean).map((o) => button(o, "ghost", () => answer(o)))),
    form,
    h("div", "pl-row", button("Skip", "ghost", () => { ui.skipped.add(q.id); again(); }), close && button("Stop", "ghost", close)),
  );
  return box;
}

// Park an idea -------------------------------------------------------------------

function parkIdea(plan: Plan, store: Store, fixed?: Project): HTMLElement {
  const key = fixed ? `idea-${fixed.id}` : "idea-any";
  const text = input(key);
  const pick = el("select");
  pick.id = "idea-project";
  for (const p of plan.projects.filter((x) => x.group !== "outside")) pick.append(new Option(p.name, p.id));
  pick.append(new Option("New project", "new"));
  pick.value = ui.text[pick.id] ?? pick.options[0].value;
  pick.addEventListener("change", () => (ui.text[pick.id] = pick.value));
  const form = h("form", "pl-stack", !fixed && field("Which project is it for?", pick), field(fixed ? `An idea for ${fixed.name}` : "The idea", text), h("button", "btn", "Park it"));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = take(key);
    if (!t) return;
    const project = fixed?.id ?? pick.value;
    const row: Row<"ideas"> = { id: uid(), project, text: t, created: localDate() };
    void store.changePlan("ideas", (rows) => [...rows, row]);
  });
  const names = new Map(plan.projects.map((p) => [p.id, p.name]));
  const shown = plan.ideas.filter((i) => !fixed || i.project === fixed.id).slice(-6).reverse();
  return h("section", "card", h("h2", "", "Park an idea"), form,
    shown.length > 0 && h("ul", "pl-list", ...shown.map((i) => {
      const del = button("Remove", "lnk-btn", () => void store.changePlan("ideas", (rows) => rows.filter((r) => r.id !== i.id)));
      del.setAttribute("aria-label", `Remove idea: ${i.text}`);
      return h("li", "", h("span", "", i.text, !fixed && h("span", "pl-sub", names.get(i.project) ?? "New project")), del);
    })));
}

// Log a session --------------------------------------------------------------------

function openLog(plan: Plan, project: string, step?: string, from?: Started) {
  ui.log = { id: uid(), project: project || plan.projects.find((p) => p.group !== "outside")?.id || "", steps: new Set(step ? [step] : []), finished: new Set() };
  ui.text["log-date"] = from?.date ?? localDate();
  ui.text["log-start"] = from?.start ?? "";
  ui.text["log-end"] = clock();
  ui.text["log-break"] = "0";
  delete ui.text["log-hours"];
  delete ui.text["log-note"];
}

function logForm(plan: Plan, store: Store, again: () => void): HTMLElement | false {
  const log = ui.log;
  if (!log) return false;
  const pick = el("select");
  pick.id = "log-project";
  for (const p of plan.projects.filter((x) => x.group !== "outside")) pick.append(new Option(p.name, p.id));
  pick.value = log.project;
  pick.addEventListener("change", () => { ui.log = { id: log.id, project: pick.value, steps: new Set(), finished: new Set() }; again(); });
  const date = input("log-date", "date"), start = input("log-start", "time"), end = input("log-end", "time"), brk = input("log-break", "number", "0"), hours = input("log-hours", "number"), note = input("log-note");
  date.max = localDate();
  brk.min = "0";
  brk.step = "5";
  hours.min = "0.5";
  hours.max = "24";
  hours.step = "0.5";
  note.placeholder = "Anything to remember";
  const worked = () => num(hours.value) || sessionHours(start.value, end.value, num(brk.value));
  const total = h("output", "pl-total");
  const show = () => (total.textContent = worked() ? `${worked()} h` : "Add a start and end time, or the hours");
  [start, end, brk, hours].forEach((i) => i.addEventListener("input", show));
  show();
  const check = (set: Set<string>, id: string, label: string, on: () => void) => {
    const box = el("input");
    box.type = "checkbox";
    box.id = id;
    const step = id.slice(id.indexOf(":") + 1);
    box.checked = set.has(step);
    box.addEventListener("change", () => { if (box.checked) set.add(step); else set.delete(step); on(); });
    return h("label", "pl-check", box, label);
  };
  const steps = stepsOf(plan, log.project).filter(isOpen);
  const save = h("button", "btn primary", log.busy ? "Saving…" : "Save session");
  save.disabled = !!log.busy;
  const form = h("form", "card pl-log",
    h("h2", "", "Log a session"),
    h("p", "note", "Saved to your private sheet. Nobody else can see it."),
    h("div", "pl-fields", field("Project", pick), field("Date", date), field("Start", start), field("End", end), field("Breaks (minutes)", brk), field("Or type the hours", hours)),
    h("p", "", "Time worked: ", total),
    steps.length > 0 && h("fieldset", "", h("legend", "", "What did you work on?"), ...steps.map((s) => h("div", "pl-steprow",
      check(log.steps, `log-did:${s.id}`, s.title, () => { if (!log.steps.has(s.id)) log.finished.delete(s.id); again(); }),
      log.steps.has(s.id) && check(log.finished, `log-done:${s.id}`, "Finished it", () => undefined)))),
    field("Note", note),
    log.error && h("p", "log-error", log.error),
    h("div", "pl-row", save, button("Cancel", "", () => { ui.log = undefined; again(); })),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const n = worked();
    log.error = !n ? "Add a start and end time, or type the hours." : n > 12 && !num(hours.value) ? `That comes to ${n} h. Check the times, or type the hours if that's right.` : !/^\d{4}-\d{2}-\d{2}$/.test(date.value) ? "Pick a date." : undefined;
    if (log.error) return again();
    log.busy = true;
    const ok = await store.logSession(
      { id: log.id, date: date.value, project: log.project, start: start.value, end: end.value, hours: String(Math.round(n * 2) / 2), steps: [...log.steps].join("; "), note: note.value.trim(), created: new Date().toISOString() },
      [...log.finished],
    );
    log.busy = false;
    if (ok) {
      ui.log = undefined;
      started.set();
      flash(`Logged ${Math.round(n * 2) / 2} h.`);
    } else log.error = store.save.kind === "error" ? store.save.message : "Couldn't save. Try again.";
    again();
  });
  return form;
}

// Bench ------------------------------------------------------------------------------

function bench(plan: Plan, store: Store, again: () => void): Node[] {
  const active = plan.projects.filter((p) => p.group === "active");
  const later = plan.projects.filter((p) => p.group === "later");
  const count = (k: string) => active.filter((p) => p.kind === k).length;
  const today = localDate();
  const dates = plan.dates.filter((d) => d.kind !== "goal" && (!/^\d{4}-/.test(d.date) || d.date >= today)).sort((a, b) => a.date.localeCompare(b.date));
  const goals = plan.dates.filter((d) => d.kind === "goal");
  const closest = active.filter((p) => p.due >= today).sort((a, b) => a.due.localeCompare(b.due))[0];

  const card = (p: Project) => {
    const s = nextStep(plan, p.id);
    const t = projectTotals(plan, p.id);
    const fb = (v: string, label: string) => s && button(label, s.feedback === v ? "on" : "", () => void toggleFeedback(store, s, v), s.feedback === v);
    const ownId = `own-${p.id}`;
    const own = input(ownId);
    const form = h("form", "pl-row", field("Your next step", own), h("button", "btn primary", "Use this step"));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = take(ownId);
      if (!title) return;
      const step = newStep(p.id, title, orderBeforeNext(plan, p.id));
      ui.own = undefined;
      void store.changePlan("steps", (rows) => [...rows, step]);
    });
    return h("article", "card pl-card",
      h("div", "pl-cols",
        h("div", "pl-left", tag(p), h("h3", "", link(p.name, `#desk/${p.id}`)), h("div", "pl-sub", p.due ? `Due ${dateLabel(p.due)}` : p.when), stageBar(num(p.stage_n)),
          h("div", "pl-small", `${p.stage} · ${t.logged ? `${t.logged} h so far, ` : ""}${hoursRange(t.low, t.high)} left`)),
        h("div", "pl-right",
          h("div", "pl-sub", s ? (s.status === "later" ? "Set aside for now" : "Next step") : "All steps done"),
          h("div", "pl-step", s?.title ?? "Nothing left to do"),
          s && h("div", "pl-sub", s.kind),
          p.buy && h("div", "pl-buy", `To buy: ${p.buy}`),
          h("div", "pl-row",
            link("All steps", `#desk/${p.id}`, "btn primary"),
            s && button("Done", "", () => void setStep(store, s.id, { status: "done", feedback: "" })),
            s && button("Not now", s.status === "later" ? "on" : "", () => void setStep(store, s.id, { status: s.status === "later" ? "todo" : "later" }), s.status === "later"),
            fb("split", "Too big"),
            button("My own step", ui.own === p.id ? "on" : "", () => { ui.own = ui.own === p.id ? undefined : p.id; again(); document.getElementById(ownId)?.focus(); }, ui.own === p.id),
            button("Grill me", ui.grill === p.id ? "on" : "outline", () => { ui.grill = ui.grill === p.id ? undefined : p.id; again(); }, ui.grill === p.id)),
          s?.feedback && FEEDBACK[s.feedback] && h("p", "pl-small", FEEDBACK[s.feedback]))),
      ui.own === p.id && form,
      ui.grill === p.id && grill(plan, store, p.id, again, () => { ui.grill = undefined; again(); }));
  };
  const outside = plan.projects.filter((p) => p.group === "outside").flatMap((p) => stepsOf(plan, p.id));
  const logEl = logForm(plan, store, again);

  return [
    h("div", "wb-head",
      h("div", "", h("h2", "army-name", "On the bench"), h("p", "note", `${count("Warhammer")} Warhammer and ${count("Gunpla")} Gunpla projects.${closest ? ` Nearest deadline: ${dateLabel(closest.due)}.` : ""}`)),
      h("div", "pl-row", link("See the public view", "#dashboard", "btn"),
        button("Grill me on my goals", "outline", () => { ui.grill = ui.grill === "" ? undefined : ""; again(); }, ui.grill === ""),
        button("Log a session", "primary", () => { openLog(plan, started.get()?.project ?? "", started.get()?.step, started.get()); again(); }))),
    ...(logEl ? [logEl] : []),
    ...(ui.grill === "" ? [grill(plan, store, "", again, () => { ui.grill = undefined; again(); })] : []),
    h("div", "pl-layout",
      h("div", "pl-main", ...active.map(card),
        later.length > 0 && h("section", "card", h("h2", "", "On the bench, no rush"),
          h("ul", "pl-list wide", ...later.map((p) => h("li", "", h("span", "pl-name", link(p.name, `#desk/${p.id}`), tag(p)), h("span", "pl-grow", p.idea || nextStep(plan, p.id)?.title || ""), h("span", "pl-sub", p.when)))))),
      h("aside", "pl-side",
        parkIdea(plan, store),
        dates.length > 0 && h("section", "card", h("h2", "", "Dates ahead"), h("dl", "pl-dates", ...dates.flatMap((d) => [h("dt", "", dateLabel(d.date)), h("dd", "", d.label)]))),
        ...goals.map((g) => h("section", "card", h("h2", "", g.date), h("p", "", g.label))),
        outside.length > 0 && h("section", "card", h("h2", "", "Outside the hobby"), ...outside.map((s) => {
          const box = el("input");
          box.type = "checkbox";
          box.checked = isDone(s);
          box.addEventListener("change", () => void setStep(store, s.id, { status: box.checked ? "done" : "todo" }));
          return h("label", "pl-check", box, s.title);
        })))),
  ];
}

// Right now ------------------------------------------------------------------------------

function rightNow(plan: Plan, store: Store, again: () => void): Node[] {
  const set = ui.setting;
  const pill = (label: string, on: boolean, change: Partial<Setting>) => button(label, on ? "pill on" : "pill", () => { Object.assign(set, change); again(); }, on);
  const group = (label: string, ...kids: Node[]) => {
    const g = h("div", "pl-row", ...kids);
    g.setAttribute("role", "group");
    g.setAttribute("aria-label", label);
    return g;
  };
  const { fits, blocked } = stepsFor(plan, set);
  const shown = fits.filter((s) => !ui.notToday.has(s.id));
  const project = (s: Step) => byId(plan.projects, s.project)!;
  const now = started.get();
  const nowStep = now && byId(plan.steps, now.step);
  const logEl = logForm(plan, store, again);

  return [
    h("section", "pl-where",
      h("h2", "", "Where are you, and who's around?"),
      h("div", "pl-row wide",
        group("Where you are", pill("Out somewhere", set.place === "out", { place: "out" }), pill("Home, living area", set.place === "home", { place: "home" }), pill("Home, spray space", set.place === "spray", { place: "spray" })),
        group("Who is around", pill("Just me", !set.company, { company: false }), pill("With people", set.company, { company: true }))),
      set.place === "spray" && set.company && group("Is everyone spraying", h("span", "", "Is everyone spraying or using solvents too?"), pill("Yes, all of us", set.allIn, { allIn: true }), pill("No", !set.allIn, { allIn: false })),
      h("p", "", spraysAllowed(set) ? "Sprays, solvents and glue are fine here, so those steps come first." : "Brush work, planning and clip-together builds fit here. Sprays, solvents and glue are left out.")),
    ...(nowStep && !ui.log
      ? [h("section", "card pl-working", h("div", "pl-grow", h("div", "pl-sub", `Working on ${project(nowStep).name} since ${now.start}`), h("div", "pl-step", nowStep.title)),
          button("Finish and log it", "primary", () => { openLog(plan, nowStep.project, nowStep.id, now); again(); }),
          button("Cancel", "", () => { started.set(); again(); }))]
      : []),
    ...(logEl ? [logEl] : []),
    h("section", "",
      h("div", "wb-head", h("h2", "army-name", `${shown.length} ${shown.length === 1 ? "step that fits" : "steps that fit"}`), h("span", "note", "Pick any, or none. They're not ranked.")),
      h("div", "pl-cards", ...shown.map((s) => {
        const p = project(s);
        return h("article", "card pl-card",
          h("div", "pl-between", tag(p), h("span", "pl-small", s.kind)),
          link(p.name, `#desk/${p.id}`, "pl-sub"),
          h("h3", "", s.title),
          h("p", "pl-sub", [s.practise && `Practise: ${s.practise}`, num(s.high) ? hoursRange(num(s.low), num(s.high)) : ""].filter(Boolean).join(" · ")),
          button("I'll do this", "primary", () => { started.set({ step: s.id, project: s.project, date: localDate(), start: clock() }); flash("Started. Take your start photo now."); again(); window.scrollTo(0, 0); }),
          h("div", "pl-row",
            button("Not today", "", () => { ui.notToday.add(s.id); again(); }),
            button("Too big", s.feedback === "split" ? "on" : "", () => void toggleFeedback(store, s, "split"), s.feedback === "split"),
            button("Wrong step", s.feedback === "change" ? "on" : "", () => void toggleFeedback(store, s, "change"), s.feedback === "change")),
          s.feedback && FEEDBACK[s.feedback] && h("p", "pl-small", FEEDBACK[s.feedback]));
      }))),
    ...(ui.notToday.size ? [button(`Show the ${ui.notToday.size} set aside for today`, "", () => { ui.notToday.clear(); again(); })] : []),
    ...(blocked.length
      ? [h("section", "card", h("h2", "", "Not from here"), h("ul", "pl-list wide", ...blocked.map((s) => h("li", "", h("span", "pl-grow", s.title, h("span", "pl-sub", project(s).name)), h("span", "pl-sub", `${s.kind}. ${set.place === "spray" ? "Only if everyone joins in" : "Needs your spray space"}`)))))]
      : []),
    parkIdea(plan, store),
  ];
}

// Desk -------------------------------------------------------------------------------------

function desk(plan: Plan, store: Store, again: () => void): Node[] {
  const projects = plan.projects.filter((p) => p.group !== "outside");
  const id = location.hash.match(/^#desk\/([\w-]+)$/)?.[1];
  const p = (id && byId(projects, id)) || projects[0];
  if (!p) return [h("p", "empty", "No projects in your private sheet yet.")];
  const steps = stepsOf(plan, p.id);
  const t = projectTotals(plan, p.id);
  const allOpen = steps.length > 0 && steps.every((s) => ui.open.has(s.id));
  const sessions = plan.sessions.filter((s) => s.project === p.id).sort((a, b) => b.date.localeCompare(a.date));
  const title = new Map(plan.steps.map((s) => [s.id, s.title]));

  const nav = (list: Project[]) => list.map((x) => {
    const s = nextStep(plan, x.id);
    const a = h("a", x.id === p.id ? "on" : "", h("span", "pl-between", h("b", "", x.name), h("span", "pl-sub", x.due ? dateLabel(x.due) : x.when)), h("span", "", s?.title ?? "All steps done"), s?.practise && h("span", "pl-sub", `Practise: ${s.practise}`));
    a.href = `#desk/${x.id}`;
    if (x.id === p.id) a.setAttribute("aria-current", "page");
    return a;
  });

  const stepRow = (s: Step) => {
    const open = ui.open.has(s.id);
    const box = el("input");
    box.type = "checkbox";
    box.id = `step-${s.id}`;
    box.checked = isDone(s);
    box.addEventListener("change", () => void setStep(store, s.id, { status: box.checked ? "done" : "todo" }));
    const label = h("label", "pl-grow", h("span", "pl-step-title", s.title), h("span", "pl-sub", s.status === "later" ? `${s.kind} · set aside` : s.kind));
    label.htmlFor = box.id;
    const more = button(open ? "Close" : "Details", "", () => { if (open) ui.open.delete(s.id); else ui.open.add(s.id); again(); });
    more.setAttribute("aria-expanded", String(open));
    more.setAttribute("aria-label", `${open ? "Close details" : "Details"}: ${s.title}`);
    const fb = (v: string, text: string) => button(text, s.feedback === v ? "on" : "", () => void toggleFeedback(store, s, v), s.feedback === v);
    const fact = (k: string, v: string) => h("div", "", h("dt", "pl-sub", k), h("dd", "", v || "Not set yet"));
    return h("li", isDone(s) ? "done" : "",
      h("div", "pl-steprow", box, label, h("b", "pl-est", isDone(s) ? "Done" : num(s.high) ? hoursRange(num(s.low), num(s.high)) : "No time yet"), more),
      open && h("div", "pl-detail",
        h("dl", "pl-facts", fact("You'll practise", s.practise), fact("How", s.how), fact("You need", s.need)),
        h("div", "pl-row",
          button("Not now", s.status === "later" ? "on" : "", () => void setStep(store, s.id, { status: s.status === "later" ? "todo" : "later" }), s.status === "later"),
          fb("split", "Too big"), fb("change", "Change it"), fb("longer", "Takes longer"), fb("less", "Takes less"),
          button("Drop it", "", () => { if (confirm(`Drop "${s.title}"? It stays in your sheet, marked dropped.`)) void setStep(store, s.id, { status: "dropped" }); })),
        s.feedback && FEEDBACK[s.feedback] && h("p", "pl-small", FEEDBACK[s.feedback])));
  };
  const ownId = `deskown-${p.id}`;
  const own = input(ownId);
  own.placeholder = "Add your own step";
  own.setAttribute("aria-label", "Add your own step");
  const add = h("form", "pl-row", own, h("button", "btn", "Add step"));
  add.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = take(ownId);
    if (!text) return;
    const last = steps[steps.length - 1];
    const step = newStep(p.id, text, last ? num(last.order) + 1 : 1);
    void store.changePlan("steps", (rows) => [...rows, step]);
  });
  const big = (k: string, v: string) => h("div", "", h("dt", "pl-sub", k), h("dd", "", v));
  const logEl = logForm(plan, store, again);

  return [h("div", "pl-desk",
    (() => {
      const n = h("nav", "pl-nav", h("h2", "", "Active projects"), ...nav(projects.filter((x) => x.group === "active")), h("h2", "", "No rush"), ...nav(projects.filter((x) => x.group === "later")));
      n.setAttribute("aria-label", "Projects");
      return n;
    })(),
    h("div", "pl-main",
      h("div", "wb-head",
        h("div", "", tag(p), h("h2", "army-name", p.name), h("p", "note", [p.stage, p.due ? `Due ${dateLabel(p.due)}` : p.when].filter(Boolean).join(" · "))),
        button("Log a session", "primary", () => { openLog(plan, p.id); again(); })),
      logEl,
      p.idea && h("section", "card", h("h2", "", "The idea"), h("p", "", p.idea)),
      h("section", "card",
        h("div", "ch", h("h2", "", "All steps"), button(allOpen ? "Close all details" : "Open all details", "", () => { steps.forEach((s) => (allOpen ? ui.open.delete(s.id) : ui.open.add(s.id))); again(); })),
        h("dl", "pl-big", big("Time left", hoursRange(t.low, t.high)), big("Logged so far", `${t.logged} h`), big("Steps done", `${t.done} of ${t.steps}`)),
        p.source && h("p", "note", p.source),
        h("ol", "pl-steps", ...steps.map(stepRow)),
        add),
      sessions.length > 0 && h("section", "card", h("h2", "", "Sessions"), h("p", "note", "Only you can see these."),
        h("ul", "pl-list wide", ...sessions.slice(0, 12).map((s) => h("li", "", h("b", "", dateLabel(s.date)), h("span", "", `${s.hours} h`), h("span", "pl-grow", [s.steps.split("; ").map((x) => title.get(x) ?? x).filter(Boolean).join(", "), s.note].filter(Boolean).join(". "))))))),
    h("aside", "pl-side", h("h2", "sr", "Questions and ideas"), grill(plan, store, p.id, again), parkIdea(plan, store, p)))];
}

// Public ----------------------------------------------------------------------------------

/** "What I'm working on" on the dashboard: what anyone may see. Comes from progress.json, never from the plan. */
export function renderPublicProgress(store: Store) {
  const { projects, averages } = store.progress;
  $("public-progress").hidden = !projects.length;
  $("pp-list").replaceChildren(...projects.map((p) => h("li", "", h("span", `pl-tag ${p.kind === "Gunpla" ? "is-gunpla" : "is-warhammer"}`, p.kind), h("b", "", p.name), stageBar(p.stageN), h("span", "pl-sub", `${p.stage} · ${p.done} of ${p.steps} steps`))));
  const last = averages[averages.length - 1];
  $("pp-average").textContent = last ? `About ${last.hoursPerWeek} h a week in ${new Date(last.month + "-15T12:00:00").toLocaleDateString("en-CA", { month: "long", year: "numeric" })}` : "";
}
