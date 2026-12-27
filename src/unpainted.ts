import { bandColor, swatch } from "./dashboard";
import { BANDS, hoursText, totalsFor, type BacklogTime, type UnitTime } from "./lib/backlog-time";
import { doneShare, knownState, type StateBand } from "./lib/estimate";
import { fullYearPace, yearVsBacklog } from "./lib/stats";
import type { Collection } from "./lib/types";
import { filterUnpainted, sortUnpainted, type UnpaintedFilter, type UnpaintedSort } from "./lib/unpainted";
import { $, el, fmt, one } from "./ui";

const plural = (n: number, word: string) => `${fmt(n)} ${word}${n === 1 ? "" : "s"}`;

/** Armies with their own row colour in style.css (--army-<slug>). Any other army gets a plain grey. */
const ARMY_COLORS = ["craftworlds", "harlequins", "drukhari", "agents", "custodes", "mystical-mechanicus", "first-born-night-lords", "heresy-imperial-knights", "night-goblins", "votann"];

/** Filters and sort stay as they were when you leave the page and come back. */
const filter: UnpaintedFilter = { query: "", army: "", band: "" };
const sort = { key: "done" as UnpaintedSort, desc: true };
let shown: BacklogTime | undefined;

/** The #unpainted view: every backlog unit in one table, with its state and hours left. */
export function renderUnpainted(data: Collection, bt: BacklogTime) {
  shown = bt;
  const t = bt.totals;

  const asOf = new Date(data.generatedAt);
  const year = asOf.getUTCFullYear();
  const doneModels = yearVsBacklog(data.projects, year).reduce((n, r) => n + r.doneModels, 0);
  const pace = fullYearPace(doneModels, asOf);
  $("up-note").textContent =
    `${plural(t.models, "model")} in ${plural(t.units, "unit")}.` +
    (t.estimated ? ` About ${hoursText(t.remaining)} h left (range ${hoursText(t.remainingLow)}–${hoursText(t.remainingHigh)} h).` : "") +
    (pace && t.models ? ` At your ${year} pace of about ${fmt(Math.round(pace))} models a year, that's ${one(t.models / pace)} years.` : "") +
    (t.noBase ? ` The hours leave out ${plural(t.noBase, "unit")} with no base size yet.` : "");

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

function drawRows() {
  if (!shown) return;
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
  tr.style.setProperty("--army", u.slug && ARMY_COLORS.includes(u.slug) ? `var(--army-${u.slug})` : "var(--muted)");

  const army = el("td", "tl army");
  if (u.slug) {
    const a = el("a", undefined, u.armyName);
    a.href = `#army/${u.slug}`;
    army.append(a);
  } else army.textContent = u.armyName;

  // The state as typed on the sheet. Blank and unknown states count as not started.
  const state = el("td", "tl");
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
    state,
    el("td", "tl", u.next),
    el("td", "done", `${Math.round(doneShare(p.state) * 100)}%`),
    el("td", undefined, fmt(p.models)),
    el("td", undefined, p.pts ? fmt(p.pts) : "—"),
    left,
    el("td", "range", e ? `${hoursText(e.remainingLow)}–${hoursText(e.remainingHigh)} h` : "—"),
    el("td", undefined, e ? `${hoursText(e.fullHours)} h` : "—"),
  );
  return tr;
}

/** Wires the filters and column headings. Call once. */
export function bindUnpainted() {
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
