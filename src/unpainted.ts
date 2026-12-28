import { bandColor, swatch } from "./dashboard";
import { BANDS, hoursText, totalsFor, type BacklogTime, type UnitTime } from "./lib/backlog-time";
import { doneShare, knownState, type StateBand } from "./lib/estimate";
import { collectionTotals, fullYearPace, yearVsBacklog } from "./lib/stats";
import type { Collection } from "./lib/types";
import {
  filterUnpainted,
  groupUnpainted,
  sortUnpainted,
  STEP_LABELS,
  stepChecks,
  unpaintedByArmy,
  unpaintedByStage,
  type UnpaintedFilter,
  type UnpaintedGroup,
  type UnpaintedSort,
} from "./lib/unpainted";
import { $, el, fmt, one, pct, tooltip, type Measure } from "./ui";

const plural = (n: number, word: string) => `${fmt(n)} ${word}${n === 1 ? "" : "s"}`;

/** Armies with their own row colour in style.css (--army-<slug>). Any other army gets a plain grey. */
const ARMY_COLORS = ["craftworlds", "harlequins", "drukhari", "agents", "custodes", "mystical-mechanicus", "first-born-night-lords", "heresy-imperial-knights", "night-goblins", "votann"];

/** Filters and sort stay as they were when you leave the page and come back. */
const filter: UnpaintedFilter = { query: "", army: "", band: "" };
const sort = { key: "done" as UnpaintedSort, desc: true };
let shown: BacklogTime | undefined;
let tips: Record<"totals" | "army" | "stage", ReturnType<typeof tooltip>>;

const armyColor = (slug?: string) => (slug && ARMY_COLORS.includes(slug) ? `var(--army-${slug})` : "var(--muted)");

/** The #unpainted view: every backlog unit in one table, with its state and hours left. */
export function renderUnpainted(data: Collection, bt: BacklogTime) {
  shown = bt;
  const t = bt.totals;

  const asOf = new Date(data.generatedAt);
  const year = asOf.getUTCFullYear();
  const doneModels = yearVsBacklog(data.projects, year).reduce((n, r) => n + r.doneModels, 0);
  const pace = fullYearPace(doneModels, asOf);
  $("up-note").textContent =
    (pace && t.models ? `At your ${year} pace of about ${fmt(Math.round(pace))} models a year, the backlog takes ${one(t.models / pace)} years.` : "") +
    (t.noBase ? ` The hours leave out ${plural(t.noBase, "unit")} with no base size yet.` : "");
  drawTotals(data, bt);

  const army = $("up-army") as HTMLSelectElement;
  const names = [...new Set(bt.units.map((u) => u.armyName))].sort((a, b) => a.localeCompare(b));
  if (!names.includes(filter.army)) filter.army = "";
  army.replaceChildren(new Option("All armies", ""), ...names.map((n) => new Option(n, n)));
  army.value = filter.army;
  const band = $("up-band") as HTMLSelectElement;
  band.replaceChildren(new Option("All states", ""), ...BANDS.map((b) => new Option(b.label, b.band)));
  band.value = filter.band;
  ($("up-search") as HTMLInputElement).value = filter.query;

  drawRows();
}

/** The big numbers, with the whole backlog split by stage under models and points. */
function drawTotals(data: Collection, bt: BacklogTime) {
  const t = bt.totals;
  const owned = collectionTotals(data.armies);
  const all = groupUnpainted(bt.units, "", "Whole backlog");
  // The whole collection, with the same painted figures as the dashboard tiles.
  const paintedModels = owned.models - Math.min(owned.models, t.models);
  $("up-all-models").textContent = fmt(owned.models);
  $("up-all-pts").textContent = fmt(owned.totalPts);
  $("up-done-models").textContent = pct(owned.models ? paintedModels / owned.models : 0);
  $("up-done-models-sub").textContent = `${fmt(paintedModels)} models painted`;
  $("up-done-pts").textContent = pct(owned.paintedShare);
  $("up-done-pts-sub").textContent = `${fmt(owned.paintedPts)} points painted`;
  $("up-done-models-bar").style.width = `${owned.models ? (paintedModels / owned.models) * 100 : 0}%`;
  $("up-done-pts-bar").style.width = `${owned.paintedShare * 100}%`;
  $("up-models").textContent = fmt(t.models);
  $("up-pts").textContent = fmt(t.pts);
  $("up-units").textContent = fmt(t.units);
  const armies = new Set(bt.units.map((u) => u.armyName)).size;
  $("up-units-sub").textContent = `in ${fmt(armies)} ${armies === 1 ? "army" : "armies"}`;
  $("up-hours").replaceChildren(document.createTextNode(t.estimated ? hoursText(t.remaining) : "—"), ...(t.estimated ? [el("small", undefined, " h")] : []));
  $("up-hours-sub").textContent = t.estimated ? `range ${hoursText(t.remainingLow)}–${hoursText(t.remainingHigh)} h` : "no base sizes yet";

  for (const [id, m] of [["up-models-bar", "models"], ["up-pts-bar", "pts"]] as [string, Measure][]) {
    const bar = $(id);
    bar.replaceChildren(...stageParts(all, m));
    bar.onmousemove = (e) => tips.totals.show(e, `Whole backlog, ${m === "pts" ? "points" : "models"} by stage`, stageLines(all, (x) => `${fmt(x[m])} ${m}`));
    bar.onmouseleave = () => tips.totals.hide();
  }
}

/** Coloured parts of one bar, one per stage that has anything in it. */
function stageParts(g: UnpaintedGroup, m: Measure) {
  return BANDS.filter((b) => g.byBand[b.band][m] > 0).map((b) => {
    const s = el("span");
    s.style.background = bandColor(b.band);
    s.style.flex = `${g.byBand[b.band][m]} 0 0`;
    return s;
  });
}

const stageLines = (g: UnpaintedGroup, text: (x: { models: number; pts: number }) => string) =>
  BANDS.filter((b) => g.byBand[b.band].units > 0).map((b) => [bandColor(b.band), `${b.label}: ${text(g.byBand[b.band])}`] as [string, string]);

/**
 * One chart: a row per army or stage, with models and points side by side.
 * Each measure has its own scale. Clicking a row filters the table by it,
 * and clicking it again clears that filter.
 */
function drawChart(id: string, groups: UnpaintedGroup[], picked: string, tip: ReturnType<typeof tooltip>, dot: (g: UnpaintedGroup) => string, pick: (key: string) => void) {
  const max = { models: Math.max(1, ...groups.map((g) => g.models)), pts: Math.max(1, ...groups.map((g) => g.pts)) };
  const head = el("div", "up-row up-head");
  head.setAttribute("aria-hidden", "true");
  head.append(el("span"), el("span", undefined, "Models"), el("span", undefined, "Points"));
  const rows = groups.map((g) => {
    const row = el("button", "up-row" + (picked && picked !== g.key ? " dim" : ""));
    row.type = "button";
    row.disabled = !g.units;
    row.setAttribute("aria-pressed", String(picked === g.key));
    row.setAttribute("aria-label", `${g.label}: ${plural(g.models, "model")}, ${fmt(g.pts)} points. Filter the table`);
    const name = el("span", "n");
    name.append(swatch(dot(g)), document.createTextNode(g.label));
    row.append(name);
    for (const m of ["models", "pts"] as Measure[]) {
      const track = el("span", "track");
      const fill = el("span", "fill");
      // Leaves room for the number after the longest bar.
      fill.style.width = `calc((100% - 3.6rem) * ${g[m] / max[m]})`;
      fill.append(...stageParts(g, m));
      track.append(fill, el("b", "num", fmt(g[m])));
      row.append(track);
    }
    row.addEventListener("mousemove", (e) =>
      tip.show(e, `${g.label} · ${plural(g.units, "unit")}`, stageLines(g, (x) => `${plural(x.models, "model")} · ${fmt(x.pts)} pts`)),
    );
    row.addEventListener("mouseleave", () => tip.hide());
    row.addEventListener("click", () => {
      pick(picked === g.key ? "" : g.key);
      // The rows were just redrawn, so put keyboard focus back where it was.
      [...$(id).querySelectorAll("button")][groups.indexOf(g)]?.focus({ preventScroll: true });
    });
    return row;
  });
  $(id).replaceChildren(...(shown?.units.length ? [head, ...rows] : [el("div", "empty", "Nothing in the backlog right now.")]));
}

function drawCharts() {
  if (!shown) return;
  drawChart("up-by-army", unpaintedByArmy(shown.units), filter.army, tips.army, (g) => armyColor(g.slug), (key) => {
    filter.army = key;
    ($("up-army") as HTMLSelectElement).value = key;
    drawRows();
  });
  drawChart("up-by-stage", unpaintedByStage(shown.units), filter.band, tips.stage, (g) => bandColor(g.key as StateBand), (key) => {
    filter.band = key as StateBand | "";
    ($("up-band") as HTMLSelectElement).value = key;
    drawRows();
  });
}

function drawRows() {
  if (!shown) return;
  drawCharts();
  const rows = sortUnpainted(filterUnpainted(shown.units, filter), sort.key, sort.desc);
  const t = totalsFor(rows);
  $("up-count").textContent =
    `${rows.length} of ${plural(shown.units.length, "unit")} · ${plural(t.models, "model")} · ${fmt(t.pts)} pts` +
    (t.estimated ? ` · ${hoursText(t.remaining)} h left` : "");
  $("up-empty").hidden = rows.length > 0;
  $("up-empty").textContent = shown.units.length ? "No unpainted units match." : "Nothing in the backlog right now.";
  $("up-wrap").hidden = !rows.length;
  document.querySelector("#up-table tbody")!.replaceChildren(...rows.map(unitRow));
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#up-table [data-sort]")) {
    const on = btn.dataset.sort === sort.key;
    btn.closest("th")!.setAttribute("aria-sort", on ? (sort.desc ? "descending" : "ascending") : "none");
  }
}

function unitRow(u: UnitTime) {
  const p = u.project;
  const e = u.estimate;
  const tr = el("tr");
  tr.style.setProperty("--army", armyColor(u.slug));

  const army = el("td", "tl army");
  if (u.slug) {
    const a = el("a", undefined, u.armyName);
    a.href = `#army/${u.slug}`;
    army.append(a);
  } else army.textContent = u.armyName;

  // The state as typed on the sheet. Blank and unknown states count as not started.
  const state = el("td", "tl state");
  state.append(swatch(bandColor(u.band)), document.createTextNode(p.state || "not started"));
  if (!knownState(p.state)) state.append(el("span", "rough", "unknown, counts as not started"));

  const left = el("td", "left");
  if (e) {
    left.append(document.createTextNode(`${hoursText(e.remainingHours)} h`));
    if (e.confidence === "low") left.append(el("span", "rough", "rough"));
  } else left.append(el("span", "nobase", "no base yet"));

  tr.append(
    el("td", "unit", p.unit),
    army,
    el("td", undefined, fmt(p.models)),
    el("td", undefined, p.pts ? fmt(p.pts) : "—"),
    state,
    ...stepChecks(u).map((c, i) => {
      const td = el("td", `step ${c}`, c === "done" ? "✓" : c === "next" ? "Next" : "✗");
      td.title = `${STEP_LABELS[i]}: ${c === "done" ? "done" : c === "next" ? "up next" : "not yet"}`;
      return td;
    }),
    el("td", "done", `${Math.round(doneShare(p.state) * 100)}%`),
    left,
    el("td", "range", e ? `${hoursText(e.remainingLow)}–${hoursText(e.remainingHigh)} h` : "—"),
    el("td", undefined, e ? `${hoursText(e.fullHours)} h` : "—"),
  );
  return tr;
}

/** Wires the filters and column headings. Call once. */
export function bindUnpainted() {
  tips = { totals: tooltip($("up-totals")), army: tooltip($("up-army-card")), stage: tooltip($("up-stage-card")) };
  $("up-key").replaceChildren(
    ...BANDS.map((b) => {
      const s = el("span");
      s.append(swatch(bandColor(b.band)), document.createTextNode(b.label));
      return s;
    }),
  );
  $("up-search").addEventListener("input", (e) => {
    filter.query = (e.target as HTMLInputElement).value;
    drawRows();
  });
  $("up-army").addEventListener("change", (e) => {
    filter.army = (e.target as HTMLSelectElement).value;
    drawRows();
  });
  $("up-band").addEventListener("change", (e) => {
    filter.band = (e.target as HTMLSelectElement).value as StateBand | "";
    drawRows();
  });
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#up-table [data-sort]")) {
    btn.addEventListener("click", () => {
      const key = btn.dataset.sort as UnpaintedSort;
      if (sort.key === key) sort.desc = !sort.desc;
      // Numbers start biggest first, progress starts closest to finished, words start at A.
      else Object.assign(sort, { key, desc: ["state", "next", "done", "models", "pts", "left", "full"].includes(key) });
      drawRows();
    });
  }
}
