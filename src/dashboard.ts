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
  const rows = [...armies].sort((a, b) => b.totalPts - a.totalPts || b.models - a.models);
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
  const sorted = [...rows].sort((a, b) => b.donePts + b.backlogPts - (a.donePts + a.backlogPts));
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
const STAGES: { stage: Exclude<GunplaStage, "gone">; label: string; color: string }[] = [
  { stage: "done", label: "Done", color: "var(--painted)" },
  { stage: "painted", label: "Painted", color: "color-mix(in srgb, var(--painted) 65%, var(--panel))" },
  { stage: "built", label: "Built", color: "color-mix(in srgb, var(--painted) 35%, var(--panel))" },
  { stage: "unbuilt", label: "Unbuilt", color: "var(--unpainted)" },
];

/** Gunpla kits per grade, one bar each, split from done (darkest) to unbuilt. */
function drawGunpla(kits: GunplaKit[], tip: ReturnType<typeof tooltip>) {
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
    (gone ? `, plus ${fmt(gone)} given away (not shown)` : "") + ". Hover a grade for its kits.";
  const grades = [...new Set(owned.map((k) => k.grade))]
    .map((g) => ({ grade: g, kits: owned.filter((k) => k.grade === g) }))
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
    for (const st of STAGES) {
      const v = count(g.kits, st.stage);
      if (!v) continue;
      const seg = el("span");
      seg.style.background = st.color;
      seg.style.flex = `${v} 0 0`;
      fill.append(seg);
    }
    track.append(fill, el("span", "num", `${fmt(g.n)} ${g.n === 1 ? "kit" : "kits"}`));
    bar.append(el("div", "n", g.grade), track);
    bar.addEventListener("mousemove", (e) =>
      tip.show(
        e,
        `${g.grade} · ${fmt(g.n)} ${g.n === 1 ? "kit" : "kits"}`,
        STAGES.filter((st) => count(g.kits, st.stage)).map((st) => [st.color, `${st.label}: ${fmt(count(g.kits, st.stage))}`] as [string, string]),
        (t) => {
          for (const k of g.kits) t.append(el("div", undefined, `${k.name}${k.series ? ` (${k.series})` : ""} — ${k.status || "unbuilt"}`));
        },
      ),
    );
    bar.addEventListener("mouseleave", () => tip.hide());
    wrap.append(bar);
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

export function renderDashboard(data: Collection, logs: TimeLog[], onArmy: (a: Army) => void) {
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

  // Time per model
  minutes($("s-inf"), hoursPerModel(logs.filter((l) => l.kind === "infantry")) * 60, "min/model");
  minutes($("s-kn"), hoursPerModel(logs.filter((l) => l.kind === "knight")), "h/model");
  minutes($("s-all"), hoursPerModel(logs) * 60, "min/model");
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

  // Charts
  const armyTip = tooltip($("by-army"));
  const cmpTip = tooltip($("this-year"));
  const yearsTip = tooltip($("trend"));
  const gunplaTip = tooltip($("gunpla"));
  const draw = {
    army: () => drawArmies(data.armies, data.projects, armyTip, onArmy),
    cmp: () => drawYearVsBacklog(progress, year, cmpTip),
    years: () => drawYears(data, yearsTip),
    gunpla: () => drawGunpla(data.gunpla ?? [], gunplaTip),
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

