import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emptyPlan, nextStep, orderBeforeNext, PLAN_TABS, projectTotals, mergePublicRows, publicAverages, publicProgress, rowsToPublicPlan, sessionHours, spraysAllowed, stepsFor,
  type Plan, type Row,
} from "../src/lib/plan";
import { NOT_OWNER, readPlan, savePlanTab, upsert } from "../src/lib/private-sheet";

const row = (cols: readonly string[], v: Record<string, string>) => Object.fromEntries(cols.map((c) => [c, v[c] ?? ""]));
const project = (v: Partial<Row<"projects">>) => row(PLAN_TABS.projects, v) as Row<"projects">;
const step = (v: Partial<Row<"steps">>) => row(PLAN_TABS.steps, { place: "anywhere", status: "todo", ...v }) as Row<"steps">;
const session = (date: string, hours: string, v: Partial<Row<"sessions">> = {}) => row(PLAN_TABS.sessions, { id: date + hours, project: "gk", date, hours, ...v }) as Row<"sessions">;

const plan = (): Plan => ({
  ...emptyPlan(),
  projects: [
    project({ id: "gk", kind: "Warhammer", group: "active", name: "Grey Knights", stage: "Base coated", stage_n: "3", idea: "SECRET-IDEA", due: "2027-01-30" }),
    project({ id: "ce", kind: "Warhammer", group: "later", name: "Centurions", stage: "Unbuilt" }),
    project({ id: "life", kind: "Outside", group: "outside", name: "SECRET-LIFE" }),
  ],
  steps: [
    step({ id: "a", project: "gk", order: "1", title: "SECRET-STEP", status: "done", low: "1", high: "2" }),
    step({ id: "b", project: "gk", order: "2", place: "spray", low: "1.5", high: "2.5" }),
    step({ id: "c", project: "gk", order: "3", low: "1", high: "2" }),
    step({ id: "d", project: "gk", order: "4", any_time: "yes" }),
    step({ id: "x", project: "gk", order: "5", status: "dropped", low: "9", high: "9" }),
    step({ id: "t", project: "life", order: "1", title: "Taxes" }),
  ],
  sessions: [session("2027-01-01", "5.5", { note: "SECRET-NOTE", start: "14:20", end: "19:52" })],
});

describe("steps and totals", () => {
  it("adds up open steps only, and hours from sessions", () => {
    expect(projectTotals(plan(), "gk")).toEqual({ low: 2.5, high: 4.5, logged: 5.5, done: 1, steps: 4 });
  });
  it("skips set-aside steps until only they are left", () => {
    const p = plan();
    p.steps[1].status = "later";
    expect(nextStep(p, "gk")?.id).toBe("c");
    p.steps[2].status = p.steps[3].status = "done";
    expect(nextStep(p, "gk")?.id).toBe("b");
  });
  it("puts my own step right before the next one", () => {
    expect(orderBeforeNext(plan(), "gk")).toBe(1.5);
  });
});

describe("where I am", () => {
  it("allows sprays with people only when everyone joins in", () => {
    expect(spraysAllowed({ place: "spray", company: false, allIn: false })).toBe(true);
    expect(spraysAllowed({ place: "spray", company: true, allIn: false })).toBe(false);
    expect(spraysAllowed({ place: "spray", company: true, allIn: true })).toBe(true);
    expect(spraysAllowed({ place: "home", company: false, allIn: true })).toBe(false);
  });
  it("offers each project's next step and any-time steps, never errands", () => {
    const { fits, blocked } = stepsFor(plan(), { place: "home", company: true, allIn: false });
    expect(fits.map((s) => s.id)).toEqual(["d"]);
    expect(blocked.map((s) => s.id)).toEqual(["b"]);
  });
});

describe("sessionHours", () => {
  it("rounds to the nearest half hour, less breaks, past midnight too", () => {
    expect(sessionHours("14:20", "19:52")).toBe(5.5);
    expect(sessionHours("13:01", "19:52", 75)).toBe(5.5);
    expect(sessionHours("22:30", "01:00")).toBe(2.5);
    expect(sessionHours("", "19:52")).toBe(0);
  });
});

describe("what the public gets", () => {
  it("has active projects' progress and nothing private", () => {
    const p = plan();
    expect(publicProgress(p)).toEqual([{ name: "Grey Knights", kind: "Warhammer", stage: "Base coated", stageN: 3, done: 1, steps: 4 }]);
    const text = JSON.stringify(mergePublicRows([], p, "2027-02-10"));
    for (const secret of ["SECRET", "5.5", "14:20", "19:52", "2027-01", "Taxes", "Centurions"]) expect(text).not.toContain(secret);
  });
  it("averages a finished month only once it has five sessions, in whole hours", () => {
    const p = plan();
    p.sessions = ["01", "05", "09", "15"].map((d) => session(`2027-01-${d}`, "5"));
    expect(publicAverages(p, "2027-02-01")).toEqual([]);
    p.sessions.push(session("2027-01-20", "4.5"));
    expect(publicAverages(p, "2027-01-31")).toEqual([]);
    expect(publicAverages(p, "2027-02-01")).toEqual([{ month: "2027-01", hoursPerWeek: 6 }]);
  });
  it("updates at most once a day, and never changes a published average", () => {
    const p = plan();
    p.sessions = ["01", "05", "09", "15", "20"].map((d) => session(`2027-01-${d}`, "4.5"));
    expect(rowsToPublicPlan(mergePublicRows([], p, "2027-02-05")!).averages).toEqual([]); // still in the grace week
    const first = mergePublicRows([], p, "2027-02-10")!;
    expect(rowsToPublicPlan(first)).toEqual({ projects: publicProgress(p), averages: [{ month: "2027-01", hoursPerWeek: 5 }] });
    p.sessions.push(session("2027-01-28", "8"));
    p.steps[1].status = "done";
    expect(mergePublicRows(first, p, "2027-02-10")).toBeNull();
    const later = rowsToPublicPlan(mergePublicRows(first, p, "2027-02-11")!);
    expect(later.averages).toEqual([{ month: "2027-01", hoursPerWeek: 5 }]);
    expect(later.projects[0].done).toBe(2);
  });
});

describe("the private sheet", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;

  it("turns away any account Google won't open it for", async () => {
    for (const status of [403, 404]) {
      vi.stubGlobal("fetch", vi.fn(async () => reply(status, {})));
      await expect(readPlan("t", "sheet")).rejects.toThrow(NOT_OWNER);
    }
  });
  const fake = (values: string[][]) => {
    const writes: { url: string; body: { data?: { range: string; values: string[][] }[]; values?: string[][] } }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (init.method) writes.push({ url: decodeURIComponent(url), body: JSON.parse(init.body as string) });
      return reply(200, { values });
    }));
    return writes;
  };
  it("writes only the rows that changed, leaving hand-typed rows, extra columns and column order alone", async () => {
    const writes = fake([["text", "id", "mine", "project", "created"], ["one", "1", "keep", "gk", ""], ["a note I typed"], ["two", "2", "", "gk", ""]]);
    await savePlanTab("t", "sheet", "ideas", (rows) => [...rows.filter((r) => r.id !== "1").map((r) => ({ ...r, text: "TWO" })), { id: "3", project: "av", text: "three", created: "" }]);
    expect(writes).toHaveLength(2);
    expect(writes[0].body.data).toEqual([
      { range: "'ideas'!A4:E4", values: [["TWO", "2", "", "gk", ""]] },
      { range: "'ideas'!A2:E2", values: [["", "", "keep", "", ""]] },
    ]);
    expect(writes[1].body.values).toEqual([["three", "3", "", "av", ""]]);
  });
  it("gives a new or empty tab its full header first", async () => {
    const writes = fake([]);
    await savePlanTab("t", "sheet", "steps", (rows) => rows);
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toContain("'steps'!A1:N1");
    expect(writes[0].body.values).toEqual([[...PLAN_TABS.steps]]);
  });
  it("replaces a session on a retry instead of counting it twice", () => {
    const first = session("2027-01-01", "5.5", { id: "s" });
    const fixed = { ...first, hours: "4" };
    expect(upsert(fixed)(upsert(first)([]))).toEqual([fixed]);
  });
});
