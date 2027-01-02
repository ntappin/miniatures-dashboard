import { currentToken, privateSheetId, sheetId, signIn, signOut } from "./auth";
import { type Plan, type PlanTab, type PublicPlan, type Row } from "./lib/plan";
import { readPlan, savePlanTab, savePublicRows, upsert } from "./lib/private-sheet";
import { readTasks, saveTasks, SheetError } from "./lib/sheets";
import type { Task, TaskChange } from "./lib/tasks";

export type SaveState =
  | { kind: "public" } // signed out: read-only
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

type Listener = () => void;

/**
 * Holds tasks and the private plan. Signed out it shows the published tasks and
 * progress; `plan` is undefined, because the site doesn't have it. It only ever
 * comes from the private sheet, with the owner's own Google token.
 */
export class Store {
  tasks: Task[] = [];
  plan?: Plan;
  progress: PublicPlan = { projects: [], averages: [] };
  private published = { tasks: [] as Task[] };
  save: SaveState = { kind: "public" };
  private listeners = new Set<Listener>();
  private queue: Promise<unknown> = Promise.resolve();

  onChange(fn: Listener) {
    this.listeners.add(fn);
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  private pending = 0;

  /** True only once Google has opened the private sheet for this account, and while its sign-in lasts. */
  get canEdit() {
    return !!currentToken() && !!this.plan;
  }

  async load(base: string) {
    const get = async <T>(file: string, fallback: T): Promise<T> => {
      try {
        const res = await fetch(`${base}data/${file}`, { cache: "no-store" });
        return res.ok ? ((await res.json()) as T) : fallback;
      } catch {
        return fallback;
      }
    };
    [this.published.tasks, this.progress] = await Promise.all([get<Task[]>("tasks.json", []), get("progress.json", this.progress)]);
    this.tasks = this.published.tasks;
    this.emit();
  }

  /**
   * Signs in and loads the private plan and live tasks. The plan is read first:
   * an account that can't open it isn't the owner, so it's signed straight back
   * out and never gets the editing pages. Returns whether it worked.
   */
  async startEditing(): Promise<boolean> {
    if (!sheetId || !privateSheetId) return false;
    try {
      const token = await signIn();
      const plan = await readPlan(token, privateSheetId);
      const tasks = await readTasks(token, sheetId);
      this.plan = plan;
      this.tasks = tasks ?? this.published.tasks;
      this.save = { kind: "saved" };
      this.emit();
      // Uses the plan just read from the sheet, never one that's been open in this tab for a while.
      void savePublicRows(token, sheetId, plan, localDate()).catch((e: Error) => console.warn("Couldn't update the public progress tab:", e.message));
      return true;
    } catch (err) {
      // Not the owner, or not proven yet: either way, no sign-in is kept.
      const message = err instanceof SheetError || !/fetch/i.test((err as Error).message) ? (err as Error).message : "Couldn't reach Google Sheets. Check your connection and try again.";
      signOut();
      this.plan = undefined;
      this.tasks = this.published.tasks;
      this.save = { kind: "error", message };
      this.emit();
      return false;
    }
  }

  /** Drops everything private from memory. With a message, says why. */
  stopEditing(message?: string) {
    this.plan = undefined;
    this.tasks = this.published.tasks;
    this.save = message ? { kind: "error", message } : { kind: "public" };
    this.emit();
  }

  private token(): string | undefined {
    const token = currentToken();
    if (!token || !sheetId) {
      this.save = { kind: "error", message: "Your Google sign-in has expired. Sign in again to keep editing." };
      this.emit();
    }
    return token;
  }

  /** Runs a save after earlier ones finish, showing progress and errors. */
  private enqueue(work: (token: string) => Promise<void>, token: string, undo?: Plan): Promise<boolean> {
    this.pending++;
    this.save = { kind: "saving" };
    this.emit();
    const run = this.queue.then(async () => {
      try {
        await work(token);
        this.save = { kind: "saved" };
        this.emit();
        return true;
      } catch (err) {
        this.save = {
          kind: "error",
          message: err instanceof SheetError ? err.message : "Couldn't reach Google Sheets. Check your connection and try again.",
        };
        if (!(err instanceof SheetError && err.signedOut)) {
          try {
            this.tasks = (await readTasks(token, sheetId!)) ?? this.tasks;
            if (privateSheetId && this.plan) this.plan = await readPlan(token, privateSheetId);
          } catch {
            // Can't check the sheet: show things as they were before the save that failed.
            if (undo && this.plan) this.plan = undo;
          }
        }
        this.emit();
        return false;
      } finally {
        this.pending--;
      }
    });
    this.queue = run;
    return run;
  }

  /** Shows a task change right away and saves it to the sheet. */
  apply(change: TaskChange) {
    const token = this.token();
    if (!token) return;
    this.tasks = change(this.tasks);
    this.enqueue(async (t) => {
      this.tasks = await saveTasks(t, sheetId!, change, this.published.tasks);
    }, token);
  }

  /** Shows a change to one tab of the plan right away and saves it to the private sheet. Resolves to whether it saved. */
  changePlan<T extends PlanTab>(tab: T, change: (rows: Row<T>[]) => Row<T>[]): Promise<boolean> {
    return this.writePlan((p) => ({ ...p, [tab]: change(p[tab]) }), (save) => save(tab, change));
  }

  /** Logs a session, and marks the steps it finished. Both go to the private sheet only. */
  logSession(session: Row<"sessions">, finished: string[]): Promise<boolean> {
    const finish = (steps: Row<"steps">[]) => steps.map((s) => (finished.includes(s.id) ? { ...s, status: "done" } : s));
    return this.writePlan(
      (p) => ({ ...p, sessions: upsert(session)(p.sessions), steps: finish(p.steps) }),
      async (save) => {
        await save("sessions", upsert(session));
        if (finished.length) await save("steps", finish);
      },
    );
  }

  private writePlan(
    show: (p: Plan) => Plan,
    write: (save: <T extends PlanTab>(tab: T, change: (rows: Row<T>[]) => Row<T>[]) => Promise<void>) => Promise<void>,
  ): Promise<boolean> {
    const token = this.token();
    if (!token || !this.plan || !privateSheetId) return Promise.resolve(false);
    const id = privateSheetId;
    const before = this.plan;
    this.plan = show(before);
    return this.enqueue(
      (t) =>
        write(async (tab, change) => {
          const rows = await savePlanTab(t, id, tab, change);
          // Pick up edits made on another device, unless more of mine are still waiting to save.
          if (this.plan && this.pending === 1) this.plan = { ...this.plan, [tab]: rows };
        }),
      token,
      before,
    );
  }
}

/** Today here, as YYYY-MM-DD. */
export function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
