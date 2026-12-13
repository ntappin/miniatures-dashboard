import { bandColor, swatch } from "./dashboard";
import { hoursText, type BacklogTime, type NextGroup } from "./lib/backlog-time";
import type { Store } from "./store";
import { $, el, fmt } from "./ui";
import { pickArmies } from "./workbench";

const plural = (n: number, one: string, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;

/**
 * The #state view: the whole backlog by state band, then "Up next, by task"
 * cards that group units by the next step their state leads to.
 *
 * Card titles: signed in, they open the Workbench with the armies those units
 * belong to picked (the Workbench picks armies, not single units). Signed out
 * the title is plain text. Unit names always link to their army page.
 */
export function renderState(bt: BacklogTime, store: Store) {
  const t = bt.totals;
  $("state-note").textContent =
    `Where the whole backlog stands now, across every army: ${plural(t.units, "unit")}, ${plural(t.models, "model")}, about ${hoursText(t.remaining)} h left.` +
    (t.noBase ? ` Hours leave out ${plural(t.noBase, "unit")} with no base yet.` : "");

  const body = document.querySelector("#state-table tbody")!;
  body.replaceChildren(
    ...bt.byState.map((r) => {
      const tr = el("tr");
      const name = el("td");
      name.append(swatch(bandColor(r.band)), document.createTextNode(r.label));
      const share = el("td", "share");
      const cell = el("div", "share-cell");
      const track = el("span", "share-track");
      const fill = el("span");
      fill.style.width = r.share * 100 + "%";
      fill.style.background = bandColor(r.band);
      track.append(fill);
      track.setAttribute("aria-hidden", "true");
      cell.append(track, el("span", "num", Math.round(r.share * 100) + "%"));
      share.append(cell);
      tr.append(name, share, el("td", undefined, fmt(r.units)), el("td", undefined, fmt(r.models)), el("td", undefined, `${hoursText(r.hoursLeft)} h`));
      return tr;
    }),
  );

  const cards = $("next-cards");
  cards.replaceChildren(...bt.upNext.map((g) => nextCard(g, store)));
  $("next-cards-empty").hidden = bt.upNext.length > 0;
  $("next-note").textContent =
    "Each unit sits under the next step its state leads to, biggest jobs first." +
    (store.canEdit ? " Click a step to open the Workbench with those armies picked, or a unit to open its army." : " Click a unit to open its army.");
}

function nextCard(g: NextGroup, store: Store) {
  const card = el("section", "next-card");
  const head = el("div", "nc-head");
  const h = el("h3");
  if (store.canEdit) {
    const slugs = [...new Set(g.units.map((u) => u.slug).filter((s): s is string => !!s))];
    const btn = el("button", "lnk", g.step);
    btn.type = "button";
    btn.setAttribute("aria-label", `${g.step}: open the Workbench with ${plural(slugs.length, "army", "armies")} picked`);
    btn.addEventListener("click", () => {
      pickArmies(slugs);
      location.hash = "work";
    });
    h.append(btn);
  } else h.textContent = g.step;
  head.append(h, el("span", "nc-hours", `${hoursText(g.hoursLeft)} h`));
  const meta = `${plural(g.units.length, "unit")}, ${plural(g.models, "model")}` + (g.noBase ? ` · ${g.noBase} no base yet` : "");
  const list = el("ul");
  list.append(
    ...g.units.map((u) => {
      const li = el("li");
      const name = el("span");
      if (u.slug) {
        const a = el("a", undefined, u.project.unit);
        a.href = `#army/${u.slug}`;
        name.append(a);
      } else name.append(document.createTextNode(u.project.unit));
      name.append(el("span", "army", ` · ${u.armyName}`));
      li.append(name, el("span", "num", u.estimate ? `${hoursText(u.estimate.remainingHours)} h` : "no base yet"));
      return li;
    }),
  );
  card.append(head, el("div", "note", meta), list);
  return card;
}
