import { recordsToRows, rowsToRecords } from "./table";

/**
 * The project plan: projects, their steps, ideas, questions and work sessions.
 * All of it lives in a PRIVATE sheet that only I can open, never in the toy
 * list (anyone with its link can read that). The public site gets only what
 * publicProgress() and publicAverages() return.
 */
export type Kind = "Warhammer" | "Gunpla" | "Outside";
export type Group = "active" | "later" | "outside";

export const PLAN_TABS = {
  projects: ["id", "kind", "group", "name", "due", "when", "stage", "stage_n", "idea", "buy", "source"],
  steps: ["id", "project", "order", "title", "place", "kind", "practise", "how", "need", "low", "high", "any_time", "status", "feedback"],
  ideas: ["id", "project", "text", "created"],
  questions: ["id", "project", "question", "options", "answer", "answered"],
  sessions: ["id", "date", "project", "start", "end", "hours", "steps", "note", "created"],
  dates: ["id", "kind", "date", "label"],
} as const;
export type PlanTab = keyof typeof PLAN_TABS;
export type Row<T extends PlanTab> = Record<(typeof PLAN_TABS)[T][number], string>;
export type Plan = { [T in PlanTab]: Row<T>[] };

const REQUIRED: { [T in PlanTab]: readonly (typeof PLAN_TABS)[T][number][] } = {
  projects: ["id", "name"],
  steps: ["id", "project", "title"],
  ideas: ["id", "text"],
  questions: ["id", "question"],
  sessions: ["id", "date", "hours"],
  dates: ["id", "label"],
};

export const emptyPlan = (): Plan => ({ projects: [], steps: [], ideas: [], questions: [], sessions: [], dates: [] });

export function readPlanRows<T extends PlanTab>(tab: T, rows: string[][]): Row<T>[] {
  return rowsToRecords(rows, PLAN_TABS[tab] as readonly string[], REQUIRED[tab] as readonly string[], tab) as Row<T>[];
}
export function planRowValues<T extends PlanTab>(tab: T, records: Row<T>[]): string[][] {
  return recordsToRows(records as Record<string, string>[], PLAN_TABS[tab] as readonly string[]);
}

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
export const num = (v: string) => (v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);

// Steps ----------------------------------------------------------------------

export const isDone = (s: Row<"steps">) => s.status === "done";
export const isOpen = (s: Row<"steps">) => s.status !== "done" && s.status !== "dropped";

/** A project's steps in order, without the ones I dropped. */
export function stepsOf(plan: Plan, project: string): Row<"steps">[] {
  return plan.steps.filter((s) => s.project === project && s.status !== "dropped").sort((a, b) => num(a.order) - num(b.order));
}

/** The next step: the first one that's open and not set aside, or else the first open one. */
export function nextStep(plan: Plan, project: string): Row<"steps"> | undefined {
  const open = stepsOf(plan, project).filter(isOpen);
  return open.find((s) => s.status !== "later") ?? open[0];
}

export const hoursRange = (low: number, high: number) => (!high ? "0 h" : low === high ? `${high} h` : `${low}-${high} h`);

export interface Totals { low: number; high: number; logged: number; done: number; steps: number }

export function projectTotals(plan: Plan, project: string): Totals {
  const steps = stepsOf(plan, project);
  const open = steps.filter(isOpen);
  return {
    low: open.reduce((n, s) => n + num(s.low), 0),
    high: open.reduce((n, s) => n + num(s.high), 0),
    logged: plan.sessions.filter((x) => x.project === project).reduce((n, x) => n + num(x.hours), 0),
    done: steps.filter(isDone).length,
    steps: steps.length,
  };
}

/** An order value that puts a new step just before the project's next step, so it becomes the next one. */
export function orderBeforeNext(plan: Plan, project: string): number {
  const steps = stepsOf(plan, project);
  const next = nextStep(plan, project);
  if (!next) return steps.length ? num(steps[steps.length - 1].order) + 1 : 1;
  const before = steps[steps.indexOf(next) - 1];
  return before ? (num(before.order) + num(next.order)) / 2 : num(next.order) - 1;
}

export function newStep(project: string, title: string, order: number): Row<"steps"> {
  return { id: uid(), project, order: String(order), title: title.trim(), place: "anywhere", kind: "Your own step", practise: "", how: "", need: "", low: "", high: "", any_time: "", status: "todo", feedback: "" };
}

// Right now --------------------------------------------------------------------

export interface Setting { place: "out" | "home" | "spray"; company: boolean; allIn: boolean }

/** Sprays, solvents and glue need the spray space, and if others are there, all of us have to be doing it. */
export const spraysAllowed = (s: Setting) => s.place === "spray" && (!s.company || s.allIn);

/** Steps I could start: each project's next one, plus any marked "any time". Split by whether they fit where I am. */
export function stepsFor(plan: Plan, setting: Setting): { fits: Row<"steps">[]; blocked: Row<"steps">[] } {
  const ok = spraysAllowed(setting);
  const all = plan.projects
    .filter((p) => p.group !== "outside")
    .flatMap((p) => {
      const next = nextStep(plan, p.id);
      return stepsOf(plan, p.id).filter((s) => isOpen(s) && s.status !== "later" && (s.id === next?.id || s.any_time === "yes"));
    });
  const needsSpray = (s: Row<"steps">) => s.place === "spray";
  const fits = all.filter((s) => ok || !needsSpray(s));
  // In the spray space, steps that need it come first: that's what the space is for.
  if (ok) fits.sort((a, b) => Number(needsSpray(b)) - Number(needsSpray(a)));
  return { fits, blocked: ok ? [] : all.filter(needsSpray) };
}

// Sessions ---------------------------------------------------------------------

/** Hours between two HH:MM times less breaks, to the nearest half hour. Past midnight counts as the next day. */
export function sessionHours(start: string, end: string, breakMinutes = 0): number {
  const mins = (t: string) => {
    const m = t.match(/^(\d{1,2}):(\d{2})$/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  let d = mins(end) - mins(start);
  if (!Number.isFinite(d)) return 0;
  if (d < 0) d += 24 * 60;
  return Math.max(0, Math.round((d - breakMinutes) / 30) / 2);
}

// What the public may see ------------------------------------------------------

export interface PublicProject { name: string; kind: string; stage: string; stageN: number; done: number; steps: number }
export interface PublicAverage { month: string; hoursPerWeek: number }

/** Progress by project. No hours, dates, ideas, step names or anything from a session. */
export function publicProgress(plan: Plan): PublicProject[] {
  return plan.projects
    .filter((p) => p.group === "active" && (p.kind === "Warhammer" || p.kind === "Gunpla"))
    .map((p) => {
      const t = projectTotals(plan, p.id);
      return { name: p.name, kind: p.kind, stage: p.stage, stageN: Math.min(5, Math.max(0, num(p.stage_n))), done: t.done, steps: t.steps };
    });
}

export const MIN_SESSIONS = 5;

/**
 * Average hours a week for each finished month, to the nearest whole hour.
 * A month needs at least five sessions, and the current month never shows, so
 * nobody can work out a single session from it or by watching it change.
 */
export function publicAverages(plan: Plan, today: string): PublicAverage[] {
  const by = new Map<string, number[]>();
  for (const s of plan.sessions) {
    const month = s.date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month) || month >= today.slice(0, 7)) continue;
    by.set(month, [...(by.get(month) ?? []), num(s.hours)]);
  }
  return [...by]
    .filter(([, h]) => h.length >= MIN_SESSIONS)
    .map(([month, h]) => {
      const [y, m] = month.split("-").map(Number);
      const weeks = new Date(Date.UTC(y, m, 0)).getUTCDate() / 7;
      return { month, hoursPerWeek: Math.round(h.reduce((a, b) => a + b, 0) / weeks) };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** The toy list tab the app writes and the sync publishes. The toy list is public, so only the two lists above go in. */
export const PUBLIC_TAB = "public progress";
export const PUBLIC_COLUMNS = ["type", "name", "kind", "stage", "stage_n", "done", "steps"] as const;

/** Days after a month ends before its average is published, to leave time for late entries. */
export const GRACE_DAYS = 7;
const daysBefore = (day: string, n: number) => new Date(Date.parse(day + "T12:00:00Z") - n * 86400000).toISOString().slice(0, 10);

/**
 * The public tab's next contents, or null to leave it alone. Two rules stop
 * anyone working out a session by watching it change:
 *  - It updates at most once a day, when I first sign in, so finishing a step doesn't show when I did it.
 *  - A month's average is published once and never changes, so adding a late session doesn't show its length.
 */
export function mergePublicRows(old: string[][], plan: Plan, today: string): string[][] | null {
  const recs = old.length ? rowsToRecords(old, PUBLIC_COLUMNS, ["type", "name"], PUBLIC_TAB) : [];
  if (recs.some((r) => r.type === "updated" && r.name >= today)) return null;
  const frozen = recs.filter((r) => r.type === "average");
  const have = new Set(frozen.map((r) => r.name));
  const fresh = publicAverages(plan, daysBefore(today, GRACE_DAYS)).filter((a) => !have.has(a.month));
  return [
    [...PUBLIC_COLUMNS],
    ["updated", today, "", "", "", "", ""],
    ...publicProgress(plan).map((p) => ["project", p.name, p.kind, p.stage, String(p.stageN), String(p.done), String(p.steps)]),
    ...[...frozen.map((r) => ({ month: r.name, hoursPerWeek: num(r.done) })), ...fresh]
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((a) => ["average", a.month, "", "", "", String(a.hoursPerWeek), ""]),
  ];
}

export interface PublicPlan { projects: PublicProject[]; averages: PublicAverage[] }

export function rowsToPublicPlan(rows: string[][]): PublicPlan {
  const recs = rowsToRecords(rows, PUBLIC_COLUMNS, ["type", "name"], PUBLIC_TAB);
  return {
    projects: recs.filter((r) => r.type === "project").map((r) => ({ name: r.name, kind: r.kind, stage: r.stage, stageN: num(r.stage_n), done: num(r.done), steps: num(r.steps) })),
    averages: recs.filter((r) => r.type === "average").map((r) => ({ month: r.name, hoursPerWeek: num(r.done) })),
  };
}
