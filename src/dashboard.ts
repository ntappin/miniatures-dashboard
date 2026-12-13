import { BANDS, hoursText, type BacklogTime } from "./lib/backlog-time";
import { factionGroups, HIDDEN_GROUPS } from "./lib/faction-groups";
import type { StateBand } from "./lib/estimate";
import type { Army, Collection, GunplaKit, GunplaStage, Project, TimeLog } from "./lib/types";
import {
  armyModelSplit,
  biggestPile,
  collectionTotals,
  fillYears,
  FORECAST_WINDOW,
  forecastNextYear,
  fullYearPace,
  hoursPerModel,
  minutesPerModel,
  outputByYear,
  yearVsBacklog,
  type FactionProgress,
} from "./lib/stats";
import { $, el, fmt, one, pair, pct, tooltip } from "./ui";

// Charts -------------------------------------------------------------------
/**
 * One thin bar split into coloured parts, drawn as a share of `max`.
 * Points and models sit on different scales, so each measure gets its own
 * max (same idea as "Output by year") and the real value is in the label.
 */
function splitLine(parts: [number, string][], max: number, label: string) {
  const row = el("div", "track");
  const fill = el("div", "fill");
  const total = parts.reduce((n, [v]) => n + v, 0);
  fill.style.width = (total / max) * 70 + "%";
  for (const [v, color] of parts) {
    if (!v) continue;
    const s = el("span");
    s.style.background = color;
    s.style.flex = `${v} 0 0`;
    fill.append(s);
  }
  row.append(fill, el("span", "num", label));
  return row;
}

function drawArmies(armies: Army[], projects: Project[], tip: ReturnType<typeof tooltip>, onArmy: (a: Army) => void) {
  const hasBacklog = projects.some((p) => p.year === null);
  const rows = [...armies].sort((a, b) => b.models - a.models || b.totalPts - a.totalPts);
  const maxPts = Math.max(1, ...rows.map((a) => a.totalPts));
  const maxModels = Math.max(1, ...rows.map((a) => a.models));
  const wrap = $("army-bars");
  wrap.replaceChildren();
  for (const a of rows) {
    const bar = el("div", "bar pair link");
    bar.tabIndex = 0;
    bar.setAttribute("role", "link");
    bar.setAttribute("aria-label", `Open ${a.army}`);
    bar.addEventListener("click", () => onArmy(a));
    bar.addEventListener("keydown", (e) => { if (e.key === "Enter") onArmy(a); });
    const m = armyModelSplit(a, armies, projects);
    const stack = el("div", "stack");
    stack.append(
      splitLine([[a.paintedPts, "var(--painted)"], [a.unpaintedPts, "var(--unpainted)"]], maxPts, `${fmt(a.totalPts)} pts`),
      splitLine(hasBacklog ? [[m.painted, "var(--knight)"], [m.unpainted, "var(--unpainted)"]] : [[a.models, "var(--knight)"]], maxModels, `${fmt(a.models)} models`),
    );
    bar.append(el("div", "n", a.army), stack);
    bar.addEventListener("mousemove", (e) =>
      tip.show(e, `${a.army} · ${a.group}`, [
        ["var(--painted)", `Painted ${fmt(a.paintedPts)} pts`],
        ["var(--unpainted)", `Unpainted ${fmt(a.unpaintedPts)} pts`],
        ...(hasBacklog
          ? ([
              ["var(--knight)", `Painted ${fmt(m.painted)} models`],
              ["var(--unpainted)", `Unpainted ${fmt(m.unpainted)} models`],
            ] as [string, string][])
          : ([["var(--knight)", `${fmt(a.models)} models`]] as [string, string][])),
        [null, `${pct(a.totalPts ? a.paintedPts / a.totalPts : 0)} of points painted`],
      ]),
    );
    bar.addEventListener("mouseleave", () => tip.hide());
    wrap.append(bar);
  }
}

function drawYearVsBacklog(rows: FactionProgress[], year: number, tip: ReturnType<typeof tooltip>) {
  const sorted = [...rows].sort(
    (a, b) => b.doneModels + b.backlogModels - (a.doneModels + a.backlogModels) || b.donePts + b.backlogPts - (a.donePts + a.backlogPts),
  );
  const maxPts = Math.max(1, ...sorted.map((r) => r.donePts + r.backlogPts));
  const maxModels = Math.max(1, ...sorted.map((r) => r.doneModels + r.backlogModels));
  const wrap = $("cmp-bars");
  wrap.replaceChildren();
  if (!sorted.length) {
    wrap.append(el("div", "empty", "Nothing logged for this year or the backlog yet."));
    return;
  }
  for (const r of sorted) {
    const bar = el("div", "bar pair");
    const stack = el("div", "stack");
    stack.append(
      splitLine([[r.donePts, "var(--painted)"], [r.backlogPts, "var(--progress)"]], maxPts, `${fmt(r.donePts)} / ${fmt(r.backlogPts)} pts`),
      splitLine([[r.doneModels, "var(--painted)"], [r.backlogModels, "var(--progress)"]], maxModels, `${fmt(r.doneModels)} / ${fmt(r.backlogModels)} models`),
    );
    bar.append(el("div", "n", r.faction), stack);
    bar.addEventListener("mousemove", (e) =>
      tip.show(
        e,
        r.faction,
        [
          ["var(--painted)", `Painted in ${year}: ${fmt(r.donePts)} pts · ${fmt(r.doneModels)} models`],
          ["var(--progress)", `Backlog: ${fmt(r.backlogPts)} pts · ${fmt(r.backlogModels)} models`],
        ],
        (t) => {
          if (!r.units.length) return;
          t.append(el("div", "t", `${year} units`));
          for (const u of r.units) t.append(el("div", undefined, u.state ? `${u.unit} — ${u.state}` : u.unit));
        },
      ),
    );
    bar.addEventListener("mouseleave", () => tip.hide());
    wrap.append(bar);
  }
}

type YearRow = { year: number; pts: number; models: number };

/**
 * Points and models side by side for each year. The two are on different
 * scales, so each bar is drawn as a share of that measure's biggest year
 * (one shared axis, no second y-scale) and labelled with its real value.
 */
function drawYears(data: Collection, tip: ReturnType<typeof tooltip>) {
  const asOf = new Date(data.generatedAt);
  const thisYear = asOf.getUTCFullYear();
  const box = $("years");
  box.replaceChildren();
  const all = outputByYear(data.projects);
  const logged = all.filter((y) => y.year <= thisYear);
  const notes = [
    ...(data.warnings ?? []),
    ...all.filter((y) => y.year > thisYear).map((y) => `${fmt(y.models)} models have the year ${y.year}, after ${thisYear}, so they're left out`),
  ];
  const warn = $("years-warn");
  warn.hidden = !notes.length;
  warn.replaceChildren(el("b", undefined, "Check the in progress tab: "), document.createTextNode(notes.join("; ")));
  if (!logged.length) {
    box.append(el("div", "empty", "No finished years in the data yet."));
    return;
  }
  const years = fillYears(logged, thisYear);
  const forecast = forecastNextYear(logged, asOf);
  const pace = (y: YearRow, k: "pts" | "models") => (y.year === thisYear ? Math.round(fullYearPace(y[k], asOf)) : y[k]);
  const top = (k: "pts" | "models") => Math.max(1, ...years.map((y) => pace(y, k)), forecast ? forecast[k] : 0);
  const max = { pts: top("pts"), models: top("models") };
  const h = box.clientHeight - 58;
  const color = { pts: "var(--painted)", models: "var(--knight)" };

  const bar = (k: "pts" | "models", actual: number, projected: number, ghostOnly = false) => {
    const stack = el("div", "col");
    const extra = ghostOnly ? projected : projected - actual;
    if (extra > 0) {
      const ghost = el("div", "proj" + (ghostOnly ? " full" : ""));
      ghost.style.height = Math.max(1, (extra / max[k]) * h) + "px";
      ghost.style.borderColor = color[k];
      stack.append(ghost);
    }
    if (!ghostOnly) {
      const b = el("div", "act" + (extra > 0 ? " base" : ""));
      b.style.height = (actual ? Math.max(1, (actual / max[k]) * h) : 0) + "px";
      b.style.background = color[k];
      stack.append(b);
    }
    return stack;
  };
  const figures = (pts: string, models: string) => {
    const f = el("div", "yf");
    f.append(el("div", "fp", pts), el("div", "fm", models));
    return f;
  };

  for (const y of years) {
    const pp = pace(y, "pts");
    const pm = pace(y, "models");
    const col = el("div", "yc");
    const pair = el("div", "pair2");
    pair.append(bar("pts", y.pts, pp), bar("models", y.models, pm));
    col.append(pair, el("div", "y", String(y.year)), figures(fmt(y.pts), fmt(y.models)));
    col.addEventListener("mousemove", (e) =>
      tip.show(e, String(y.year), [
        [color.pts, `${fmt(y.pts)} pts` + (pp > y.pts ? ` · on pace for ${fmt(pp)}` : "")],
        [color.models, `${fmt(y.models)} models` + (pm > y.models ? ` · on pace for ${fmt(pm)}` : "")],
      ]),
    );
    col.addEventListener("mouseleave", () => tip.hide());
    box.append(col);
  }
  if (forecast) {
    const col = el("div", "yc forecast");
    const pair = el("div", "pair2");
    pair.append(bar("pts", 0, forecast.pts, true), bar("models", 0, forecast.models, true));
    const n = Math.min(FORECAST_WINDOW, logged.length);
    col.append(pair, el("div", "y", `${forecast.year}*`), figures("~" + fmt(forecast.pts), "~" + fmt(forecast.models)));
    col.addEventListener("mousemove", (e) =>
      tip.show(e, `${forecast.year} forecast`, [
        [color.pts, `~${fmt(forecast.pts)} pts`],
        [color.models, `~${fmt(forecast.models)} models`],
        [null, `Average of ${n === 1 ? `${thisYear}'s pace` : `the last ${n} logged years (${thisYear} at its pace)`}`],
      ]),
    );
    col.addEventListener("mouseleave", () => tip.hide());
    box.append(col);
  }
}

// Page ---------------------------------------------------------------------
/** Gunpla steps from finished to not started. In-progress steps are a lighter tint of where they're headed. */
const STAGES: { stage: Exclude<GunplaStage, "gone">; label: string; color: string; active?: boolean }[] = [
  { stage: "painted", label: "Painted", color: "var(--painted)" },
  { stage: "painting", label: "Painting", color: "color-mix(in srgb, var(--painted) 45%, var(--panel))", active: true },
  { stage: "built", label: "Built", color: "var(--progress)" },
  { stage: "building", label: "Building", color: "color-mix(in srgb, var(--progress) 45%, var(--panel))", active: true },
  { stage: "unbuilt", label: "Unbuilt", color: "var(--unpainted)" },
];
const stageColor = (st: GunplaStage) => STAGES.find((x) => x.stage === st)?.color ?? "var(--unpainted)";
const kitLabel = (k: GunplaKit) => `${k.name}${k.series ? ` (${k.series})` : ""} — ${k.status || "unbuilt"}`;

/** Gunpla kits per grade, one block per kit, ordered done → unbuilt. */
function drawGunpla(kits: GunplaKit[], asOf: Date, tip: ReturnType<typeof tooltip>, timelineTip: ReturnType<typeof tooltip>) {
  const card = $("gunpla");
  card.hidden = !kits.length;
  if (!kits.length) return;
  const owned = kits.filter((k) => k.stage !== "gone");
  const gone = kits.filter((k) => k.stage === "gone").reduce((n, k) => n + k.count, 0);
  const total = owned.reduce((n, k) => n + k.count, 0);
  const count = (list: GunplaKit[], st: GunplaStage) => list.filter((k) => k.stage === st).reduce((n, k) => n + k.count, 0);
  const builtUp = total - count(owned, "unbuilt");
  $("gunpla-note").textContent =
    `${fmt(total)} kits: ${fmt(builtUp)} built or further, ${fmt(count(owned, "unbuilt"))} unbuilt` +
    (gone ? `, plus ${fmt(gone)} given away (not shown)` : "") + ". One block per kit; hover a grade for its kits.";
  const order = (k: GunplaKit) => STAGES.findIndex((x) => x.stage === k.stage);
  const grades = [...new Set(owned.map((k) => k.grade))]
    .map((g) => ({ grade: g, kits: owned.filter((k) => k.grade === g).sort((a, b) => order(a) - order(b)) }))
    .map((g) => ({ ...g, n: g.kits.reduce((n, k) => n + k.count, 0) }))
    .sort((a, b) => b.n - a.n || a.grade.localeCompare(b.grade));
  const max = Math.max(1, ...grades.map((g) => g.n));
  const wrap = $("gunpla-bars");
  wrap.replaceChildren();
  for (const g of grades) {
    const bar = el("div", "bar gbars-row");
    const track = el("div", "track");
    const fill = el("div", "fill");
    fill.style.width = (g.n / max) * 75 + "%";
    for (const k of g.kits) {
      for (let i = 0; i < k.count; i++) {
        const seg = el("span");
        seg.style.background = stageColor(k.stage);
        fill.append(seg);
      }
    }
    track.append(fill, el("span", "num", `${fmt(g.n)} ${g.n === 1 ? "kit" : "kits"}`));
    bar.append(el("div", "n", g.grade), track);
    bar.addEventListener("mousemove", (e) =>
      tip.show(
        e,
        `${g.grade} · ${fmt(g.n)} ${g.n === 1 ? "kit" : "kits"}`,
        STAGES.filter((st) => count(g.kits, st.stage)).map((st) => [st.color, `${st.label}: ${fmt(count(g.kits, st.stage))}`] as [string, string]),
        (t) => {
          for (const k of g.kits) t.append(el("div", undefined, kitLabel(k)));
        },
      ),
    );
    bar.addEventListener("mouseleave", () => tip.hide());
    wrap.append(bar);
  }
  drawGantt(owned.concat(kits.filter((k) => k.stage === "gone")), asOf, timelineTip);
  drawStatusBoard(kits);
}

/** Every kit in a column for its step, from unbuilt to painted, with given-away kits listed underneath. */
function drawStatusBoard(kits: GunplaKit[]) {
  const board = $("gunpla-board");
  board.replaceChildren();
  for (const st of [...STAGES].reverse()) {
    const inStep = kits.filter((k) => k.stage === st.stage).sort((a, b) => a.grade.localeCompare(b.grade) || a.name.localeCompare(b.name));
    const n = inStep.reduce((x, k) => x + k.count, 0);
    const col = el("div", "gb-col" + (st.active ? " active" : ""));
    const head = el("div", "gb-head");
    const sw = el("i", "sw");
    sw.style.background = st.color;
    head.append(sw, el("span", undefined, st.label), el("b", undefined, fmt(n)));
    col.append(head);
    for (const k of inStep) {
      const chip = el("div", "gb-kit");
      chip.style.borderLeftColor = st.color;
      if (st.active) chip.style.borderColor = st.color;
      chip.title = kitLabel(k);
      chip.append(el("span", "gb-name", k.name + (k.count > 1 ? ` ×${k.count}` : "")), el("span", "gb-grade", k.grade));
      col.append(chip);
    }
    if (!inStep.length) col.append(el("div", "gb-none", "None"));
    board.append(col);
  }
  const gone = kits.filter((k) => k.stage === "gone");
  const foot = $("gunpla-gone");
  foot.hidden = !gone.length;
  foot.textContent = gone.length ? `Given away: ${gone.map((k) => k.name).join(", ")}` : "";
}

const toTime = (d: string) => Date.parse(d + "T00:00:00Z");

/**
 * When each kit was built and painted: one row per kit with a date, a
 * yellow mark on the day it was built and an indigo mark on the day it was
 * painted, with a bar for the painting stretch between them. A kit still
 * being painted gets an open bar up to today.
 */
function drawGantt(kits: GunplaKit[], asOf: Date, tip: ReturnType<typeof tooltip>) {
  const wrap = $("gunpla-gantt");
  const note = $("gantt-note");
  const legend = $("gantt-legend");
  wrap.replaceChildren();
  const now = asOf.getTime();
  const builtUp = kits.filter((k) => k.stage === "built" || k.stage === "painting" || k.stage === "painted");
  const rows = kits
    .filter((k) => k.started || k.built || k.painted)
    .map((k) => {
      const t = { started: k.started && toTime(k.started), built: k.built && toTime(k.built), painted: k.painted && toTime(k.painted) };
      const first = Math.min(...[t.started, t.built, t.painted].filter((x): x is number => typeof x === "number"));
      const paintTo = t.painted || (k.stage === "painting" ? now : undefined);
      const last = Math.max(first, paintTo ?? 0, t.built || 0);
      return { k, t, first, last, paintTo, open: !t.painted && k.stage === "painting" };
    })
    .sort((a, b) => (a.t.built || a.first) - (b.t.built || b.first) || a.first - b.first);
  const undated = builtUp.filter((k) => !k.started && !k.built && !k.painted);
  legend.hidden = !rows.length;
  if (!rows.length) {
    note.textContent = 'Add "date built" and "date painted" columns to the gunpla tab to see when each kit was built and painted.';
    return;
  }
  note.textContent =
    "When each kit was built and painted, with the painting stretch between." +
    (undated.length ? ` No dates yet for ${undated.map((k) => k.name).join(", ")}.` : "");
  const y0 = new Date(Math.min(...rows.map((r) => r.first))).getUTCFullYear();
  const y1 = Math.max(new Date(Math.max(...rows.map((r) => r.last))).getUTCFullYear(), y0);
  const t0 = Date.UTC(y0, 0, 1);
  const t1 = Date.UTC(y1 + 1, 0, 1);
  const pos = (t: number) => ((t - t0) / (t1 - t0)) * 100;

  const axis = el("div", "gantt-row gantt-axis");
  const axisTrack = el("div", "gantt-track");
  for (let y = y0; y <= y1; y++) {
    for (let q = 0; q < 4; q++) {
      const tick = el("span", "gantt-year" + (q ? " q" : ""), q ? "" : String(y));
      tick.style.left = pos(Date.UTC(y, q * 3, 1)) + "%";
      tick.style.width = pos(Date.UTC(y, q * 3 + 3, 1)) - pos(Date.UTC(y, q * 3, 1)) + "%";
      axisTrack.append(tick);
    }
  }
  axis.append(el("div", "n"), axisTrack);
  wrap.append(axis);

  const mark = (t: number, color: string) => {
    const m = el("span", "gantt-mark");
    m.style.left = pos(t) + "%";
    m.style.background = color;
    return m;
  };
  for (const r of rows) {
    const row = el("div", "gantt-row");
    const track = el("div", "gantt-track");
    for (let y = y0 + 1; y <= y1; y++) {
      const line = el("span", "gantt-line");
      line.style.left = pos(Date.UTC(y, 0, 1)) + "%";
      track.append(line);
    }
    if (r.t.started && r.t.built && r.t.built > r.t.started) {
      const b = el("span", "gantt-bar");
      b.style.left = pos(r.t.started) + "%";
      b.style.width = pos(r.t.built) - pos(r.t.started) + "%";
      b.style.background = "color-mix(in srgb, var(--progress) 45%, var(--panel))";
      track.append(b);
    }
    const from = r.t.built || r.t.started;
    if (from && r.paintTo && r.paintTo > from) {
      const b = el("span", "gantt-bar" + (r.open ? " open" : ""));
      b.style.left = pos(from) + "%";
      b.style.width = pos(r.paintTo) - pos(from) + "%";
      b.style.background = "color-mix(in srgb, var(--painted) 45%, var(--panel))";
      b.style.borderColor = "var(--painted)";
      track.append(b);
    }
    if (r.t.built) track.append(mark(r.t.built, "var(--progress)"));
    if (r.t.painted) track.append(mark(r.t.painted, "var(--painted)"));
    row.append(el("div", "n", r.k.name), track);
    const day = (d?: string) => (d ? new Date(toTime(d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
    row.addEventListener("mousemove", (e) =>
      tip.show(e, r.k.name, [
        [stageColor(r.k.stage), r.k.status || "unbuilt"],
        ...(r.k.started ? [[null, `Started ${day(r.k.started)}`] as [null, string]] : []),
        ["var(--progress)", r.k.built ? `Built ${day(r.k.built)}` : "No build date"],
        ["var(--painted)", r.k.painted ? `Painted ${day(r.k.painted)}` : r.open ? "Painting now" : "Not painted yet"],
        [null, `${r.k.grade}${r.k.series ? ` · ${r.k.series}` : ""}`],
      ]),
    );
    row.addEventListener("mouseleave", () => tip.hide());
    wrap.append(row);
  }
}

/** A thin bar under a group of tiles, split the same way as the chart below. */
function groupBar(id: string, parts: [number, string][]) {
  const bar = $(id);
  bar.replaceChildren();
  for (const [v, color] of parts) {
    if (!(v > 0)) continue;
    const s = el("span");
    s.style.background = color;
    s.style.flex = `${v} 0 0`;
    bar.append(s);
  }
}

/** The CSS colour for each state band (light and dark steps live in style.css). */
export const bandColor = (band: StateBand) => `var(--band-${BANDS.findIndex((b) => b.band === band)})`;

/** A colour swatch for keys and tooltips; hidden from screen readers since the words carry the meaning. */
export function swatch(color: string) {
  const s = el("i", "sw");
  s.style.background = color;
  s.setAttribute("aria-hidden", "true");
  return s;
}

/**
 * "By faction group" row: one card per high level group (imperial, eldar...)
 * with painted share, backlog points and models, and hours left.
 */
function drawFactionGroups(data: Collection, bt: BacklogTime) {
  const groups = factionGroups(data, bt);
  $("faction-groups").hidden = groups.length === 0;
  $("fg-cards").replaceChildren(
    ...groups.map((g) => {
      const card = el("article", "fg-card");
      const head = el("div", "fg-head");
      head.append(el("h3", undefined, g.name), el("b", "fg-share", pct(g.paintedShare)));
      const sub = el("p", "fg-sub", g.armies.length > 1 ? g.armies.join(" · ") : "");
      const painted = el("p", "fg-sub");
      painted.append(el("b", undefined, fmt(g.paintedPts)), document.createTextNode(` of ${fmt(g.totalPts)} pts painted`));
      const bar = el("div", "gbar");
      bar.setAttribute("aria-hidden", "true");
      for (const [v, c] of [[g.paintedPts, "var(--painted)"], [g.totalPts - g.paintedPts, "var(--unpainted)"]] as [number, string][]) {
        if (!(v > 0)) continue;
        const s = el("span");
        s.style.background = c;
        s.style.flex = `${v} 0 0`;
        bar.append(s);
      }
      const stats = el("dl", "fg-stats");
      const stat = (label: string, value: Node | string, extra?: string) => {
        const d = el("div");
        const dd = el("dd");
        dd.append(typeof value === "string" ? el("b", undefined, value) : value);
        if (extra) dd.append(document.createTextNode(` ${extra}`));
        d.append(el("dt", undefined, label), dd);
        stats.append(d);
      };
      stat("Backlog points", fmt(g.backlogPts), "pts");
      stat("Backlog models", fmt(g.backlogModels), `of ${fmt(g.models)}`);
      const time = el("a", "tile-link");
      time.href = "#state";
      if (g.backlogUnits && g.noBase === g.backlogUnits) time.textContent = "no bases yet";
      else time.append(el("b", undefined, `${hoursText(g.hoursLeft)} h`));
      stat("Time left", time, g.noBase && g.noBase < g.backlogUnits ? `· ${g.noBase} no base yet` : undefined);
      card.append(head);
      if (sub.textContent) card.append(sub);
      card.append(painted, bar, stats);
      return card;
    }),
  );
  const hidden = data.armies.filter((a) => HIDDEN_GROUPS.includes(a.group.trim().toLowerCase())).map((a) => a.army);
  $("fg-note").textContent =
    "Groups come from the group column on the 11th tab. Backlog points are in progress rows with no year, so they can differ from the unpainted points above." +
    (hidden.length ? ` ${hidden.join(", ")} ${hidden.length === 1 ? "is left out here but still counts" : "are left out here but still count"} in the totals above.` : "");
}

/** "Backlog time" tiles in the top strip. Hidden when there's no backlog at all. */
function drawTimeTiles(bt: BacklogTime) {
  const t = bt.totals;
  $("g-time-group").hidden = t.units === 0;
  if (!t.units) return;
  const hours = (id: string, h: number) => $(id).replaceChildren(document.createTextNode(hoursText(h) + " "), el("small", undefined, "h"));
  if (t.estimated) {
    hours("t-left", t.remaining);
    hours("t-full", t.full);
    $("t-left-range").textContent = `${hoursText(t.remainingLow)}–${hoursText(t.remainingHigh)} h`;
    $("t-left-range").setAttribute("aria-label", `Range ${hoursText(t.remainingLow)} to ${hoursText(t.remainingHigh)} hours. Open the backlog by state`);
    $("t-done").textContent = `${Math.round(t.doneShare * 100)}% done`;
    $("t-done").setAttribute("aria-label", `${Math.round(t.doneShare * 100)}% done. Open the backlog by state`);
  } else {
    $("t-left").textContent = "—";
    $("t-full").textContent = "—";
    $("t-left-range").textContent = "no base sizes yet";
    $("t-done").textContent = "by state";
  }
  groupBar("g-time", BANDS.map((b) => [t.remainingByBand[b.band], bandColor(b.band)] as [number, string]));
}

/**
 * The "Time" card: hours left per army stacked by state band, the three
 * averages from the time logs, the logged projects, and the units the sync
 * couldn't find a base for.
 */
function drawTime(data: Collection, logs: TimeLog[], bt: BacklogTime, tip: ReturnType<typeof tooltip>) {
  // State key: each state links to the backlog by state.
  $("time-key").replaceChildren(
    ...BANDS.map((b) => {
      const a = el("a");
      a.href = "#state";
      a.append(swatch(bandColor(b.band)), document.createTextNode(b.label));
      return a;
    }),
  );

  // One bar per army, hours left stacked by band.
  const wrap = $("time-bars");
  wrap.replaceChildren();
  const max = Math.max(1, ...bt.armies.map((a) => a.remaining));
  if (!bt.armies.length) wrap.append(el("div", "empty", "Nothing in the backlog right now."));
  // Before any base sizes have synced there are no hours at all: show one plain
  // message instead of a column of empty bars.
  const anyHours = bt.armies.some((a) => a.estimated > 0);
  $("time-key").hidden = !anyHours;
  if (bt.armies.length && !anyHours) {
    wrap.append(
      el(
        "div",
        "empty",
        `No hours yet: none of the ${bt.totals.units} backlog units have a base size. Hours show up here after the base size import runs and the sheet syncs again.`,
      ),
    );
  }
  for (const a of anyHours ? bt.armies : []) {
    const row = el("div", "bar time-row");
    const name = el("div", "n");
    if (a.slug) {
      const link = el("a", undefined, a.name);
      link.href = `#army/${a.slug}`;
      name.append(link);
    } else name.append(el("span", undefined, a.name));
    const track = el("div", "track");
    const fill = el("div", "fill");
    fill.style.width = (a.remaining / max) * 72 + "%";
    for (const b of BANDS) {
      const h = a.remainingByBand[b.band];
      if (!(h > 0)) continue;
      const s = el("span");
      s.style.background = bandColor(b.band);
      s.style.flex = `${h} 0 0`;
      fill.append(s);
    }
    const label = el("span", "num");
    if (a.estimated) label.append(el("b", undefined, `${hoursText(a.remaining)} h`));
    if (a.noBase) label.append(document.createTextNode(`${a.estimated ? " · " : ""}${a.noBase} no base yet`));
    track.append(fill, label);
    row.append(name, track);
    row.addEventListener("mousemove", (e) =>
      tip.show(e, `${a.name} · ${hoursText(a.remaining)} h left of ${hoursText(a.full)} h`, [
        ...BANDS.filter((b) => a.remainingByBand[b.band] > 0).map(
          (b) => [bandColor(b.band), `${b.label}: ${hoursText(a.remainingByBand[b.band])} h`] as [string, string],
        ),
        [null, `Range ${hoursText(a.remainingLow)}–${hoursText(a.remainingHigh)} h`],
        ...(a.noBase ? ([[null, `${a.noBase} of ${a.units} units have no base yet, so no hours`]] as [null, string][]) : []),
      ]),
    );
    row.addEventListener("mouseleave", () => tip.hide());
    wrap.append(row);
  }
  const nb = $("time-nobase");
  nb.hidden = !bt.totals.noBase || !anyHours;
  nb.textContent = bt.totals.noBase
    ? `${bt.totals.noBase} of ${bt.totals.units} backlog units have no base yet, so their hours aren't in these bars or the totals. Their models and points still count.`
    : "";

  // The three averages and the logged projects, as before.
  minutes($("s-inf"), hoursPerModel(logs.filter((l) => l.kind === "infantry")) * 60, "min/model");
  minutes($("s-kn"), hoursPerModel(logs.filter((l) => l.kind === "knight")), "h/model");
  minutes($("s-all"), hoursPerModel(logs) * 60, "min/model");
  $("tpm-summary").textContent = `Logged projects (${logs.length})`;
  const body = document.querySelector("#tpm tbody")!;
  const sorted = [...logs].sort((a, b) => minutesPerModel(a) - minutesPerModel(b));
  const maxMin = Math.max(1, ...sorted.map(minutesPerModel));
  body.replaceChildren(
    ...sorted.map((l) => {
      const tr = el("tr");
      tr.title = l.source;
      const mpm = el("td", undefined, one(minutesPerModel(l)));
      const bar = el("span", "tbar");
      bar.style.width = (minutesPerModel(l) / maxMin) * 3 + "rem";
      bar.style.background = l.kind === "knight" ? "var(--knight)" : "var(--painted)";
      mpm.append(bar);
      tr.append(el("td", undefined, l.project), el("td", "hn", l.when), el("td", undefined, fmt(l.models)), el("td", undefined, fmt(l.hours)), mpm);
      return tr;
    }),
  );

  // Units the sync couldn't match to a base: Nathan fixes these on the sheet.
  const unmatched = data.unmatchedUnits ?? [];
  const warn = $("unmatched-warn");
  warn.hidden = !unmatched.length;
  if (unmatched.length) {
    const list = el("ul");
    list.append(...unmatched.map((u) => el("li", undefined, `${u.unit} (${u.faction})`)));
    const n = unmatched.length;
    warn.replaceChildren(
      el("summary", undefined, `${n} ${n === 1 ? "unit needs" : "units need"} a base: rename ${n === 1 ? "it" : "them"} in the toy list or add ${n === 1 ? "it" : "them"} to extra bases`),
      el(
        "p",
        undefined,
        `These backlog units have no base size, so they're left out of the hours. Rename each one on the in progress tab of the toy list to match its name in GW's Base Size Guide, or add it to the "extra bases" tab of the 40k datasource sheet. The next sync picks it up.`,
      ),
      list,
    );
  }
}

export function renderDashboard(data: Collection, logs: TimeLog[], onArmy: (a: Army) => void, bt: BacklogTime) {
  const asOf = new Date(data.generatedAt);
  const year = asOf.getUTCFullYear();
  const dateText = asOf.toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" });
  $("asof").textContent = data.origin === "sheet" ? `Synced from the toy list sheet ${dateText}` : `Saved copy of the toy list sheet, ${dateText}`;
  $("foot").textContent = "Data comes from the toy list Google Sheet and refreshes every 30 minutes.";

  const backlog = data.projects.filter((p) => p.year === null);
  if (data.origin === "snapshot" && !backlog.length) {
    const b = $("banner");
    b.hidden = false;
    b.append(el("b", undefined, "Partial data. "), document.createTextNode("The backlog and earlier years appear after the first sync from the sheet."));
  }

  // Header and tiles
  const t = collectionTotals(data.armies);
  const pile = biggestPile(data.armies);
  $("k-share").textContent = pct(t.paintedShare);
  $("k-pile").textContent = pile ? `${pile.army} (${fmt(pile.unpaintedPts)} pts)` : "—";
  $("t-models").textContent = fmt(t.models);
  $("t-total").textContent = fmt(t.totalPts);
  $("t-painted").textContent = fmt(t.paintedPts);
  $("t-unpainted").textContent = fmt(t.unpaintedPts);
  $("t-share").textContent = pct(t.paintedShare);

  // This year vs backlog
  const progress = yearVsBacklog(data.projects, year);
  const done = { pts: 0, models: 0 };
  const left = { pts: 0, models: 0 };
  for (const r of progress) {
    done.pts += r.donePts;
    done.models += r.doneModels;
    left.pts += r.backlogPts;
    left.models += r.backlogModels;
  }
  const unpaintedModels = Math.min(t.models, left.models);
  $("t-umodels").textContent = backlog.length ? fmt(unpaintedModels) : "—";
  $("t-pmodels").textContent = backlog.length ? fmt(t.models - unpaintedModels) : "—";
  groupBar("g-models", backlog.length ? [[t.models - unpaintedModels, "var(--knight)"], [unpaintedModels, "var(--unpainted)"]] : []);
  groupBar("g-points", [[t.paintedPts, "var(--painted)"], [t.unpaintedPts, "var(--unpainted)"]]);

  // Gunpla tiles: built counts anything built or further along; the bar splits every owned kit by step.
  const kits = (data.gunpla ?? []).filter((k) => k.stage !== "gone");
  $("g-gunpla-group").hidden = !kits.length;
  if (kits.length) {
    const n = (st: GunplaStage[]) => kits.filter((k) => st.includes(k.stage)).reduce((x, k) => x + k.count, 0);
    const owned = n(["unbuilt", "building", "built", "painting", "painted"]);
    const ofOwned = (id: string, v: number) => $(id).replaceChildren(document.createTextNode(fmt(v) + " "), el("small", undefined, `/ ${fmt(owned)}`));
    ofOwned("t-gbuilt", n(["built", "painting", "painted"]));
    ofOwned("t-gpainted", n(["painted"]));
    groupBar("g-gunpla", STAGES.map((st) => [n([st.stage]), st.color] as [number, string]));
  }
  $("cmp-title").textContent = `Painted in ${year} vs Unpainted backlog in ${year}`;
  $("f-done-label").textContent = `Painted in ${year}`;
  pair($("f-done"), fmt(done.pts), "pts", fmt(done.models), "models");
  pair($("f-prog"), fmt(left.pts), "pts", fmt(left.models), "models");
  if (backlog.length && done.pts && done.models) pair($("f-ratio"), one(left.pts / done.pts) + "×", "pts", one(left.models / done.models) + "×", "models");

  // Pace and backlog
  const pacePts = Math.round(fullYearPace(done.pts, asOf));
  const paceModels = Math.round(fullYearPace(done.models, asOf));
  const pace = $("pace");
  pace.replaceChildren(
    document.createTextNode(`${year} is on pace for `), el("b", undefined, fmt(pacePts)), document.createTextNode(" pts / "),
    el("b", undefined, fmt(paceModels)), document.createTextNode(" models."),
  );
  if (backlog.length && pacePts && paceModels) {
    pace.append(
      document.createTextNode(" At that pace the backlog takes "), el("b", undefined, one(left.pts / pacePts)),
      document.createTextNode(" yrs by points, "), el("b", undefined, one(left.models / paceModels)), document.createTextNode(" by models."),
    );
  }

  // Backlog time
  drawTimeTiles(bt);
  drawFactionGroups(data, bt);

  // Charts
  const armyTip = tooltip($("by-army"));
  const cmpTip = tooltip($("this-year"));
  const yearsTip = tooltip($("trend"));
  const gunplaTip = tooltip($("gunpla-grade"));
  const timelineTip = tooltip($("gunpla-timeline"));
  const timeTip = tooltip($("time-card"));
  const draw = {
    army: () => drawArmies(data.armies, data.projects, armyTip, onArmy),
    cmp: () => drawYearVsBacklog(progress, year, cmpTip),
    years: () => drawYears(data, yearsTip),
    gunpla: () => drawGunpla(data.gunpla ?? [], asOf, gunplaTip, timelineTip),
    time: () => drawTime(data, logs, bt, timeTip),
  };
  Object.values(draw).forEach((d) => d());
  let resize: number | undefined;
  window.addEventListener("resize", () => {
    clearTimeout(resize);
    resize = window.setTimeout(draw.years, 120);
  });
}

function minutes(target: HTMLElement, v: number, unit: string) {
  target.replaceChildren(document.createTextNode(v ? one(v) + " " : "— "), el("small", undefined, unit));
}

