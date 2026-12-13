# Backlog time estimates: data shape and build spec

Approved design: the "Backlog and time charts sketch" canvas (artboards
`Dashboard`, `Army` and `State`). This file is what every build agent works to.
Warhammer only. Gunpla is untouched.

## Decisions (from Nathan, 2026-12-12)

- **Backlog** = an `in progress` row with no year. A row with a year is done, whatever its state says ("playable" with a year is done).
- **Targets:** column H on `in progress` is Nathan's time target for the unit, in hours. Column I is the same target in minutes per model. They are targets, not logged times. Show them beside the estimate; never feed them into it.
- **Time sources:** use whatever logged time exists, newer counting more. Today that is the batch totals in `public/data/time-logs.json`.
- **Night Goblins** time log: counts toward overall averages only, never toward size-matched estimates.
- **Base sizes** come from GW's Base Size Guide (Tournament Companion PDF, last updated July 2025), stored in the 40k datasource sheet. Units the guide lacks (e.g. the new Exodites) go in an `extra bases` tab there.
- **Unmatched names:** no alias list. The sync lists backlog units it can't match; Nathan renames them in the toy list. Match by unit name across all factions; use the faction only to break ties. Army names ("stormtoads", "craftworld") stay as they are.
- **Tasks** often cover several units; big models usually get their own task.
- Points use the base tier only (existing decision). Night Goblins points stay in the totals for now.

## 1. 40k datasource: new tabs (written by the base import, read by the sync)

`bases`: one row per unit in the guide.

| column | example | notes |
|---|---|---|
| faction | Aeldari | as headed in the guide |
| unit | Starweaver | as written in the guide |
| base | Large Flying Base | as written |
| kind | flying-large | `round`, `oval`, `flying-small`, `flying-large`, `hull`, `unique` |
| width_mm | | round: diameter; oval: long side; else blank |
| depth_mm | | oval: short side; else blank |
| guide_version | July 2025 | the guide's "last updated" text |
| imported_at | ISO time | |

`extra bases`: same first six columns, typed by Nathan, for units the guide doesn't have. Rows here win over `bases`.

## 2. `collection.json` additions (written by `scripts/sync-sheet.ts`)

`Project` gains optional fields. Existing fields don't change.

```ts
interface Project {
  // ...existing fields
  /** Column H, hours. Only set when it's a number between 0 and 40; anything else becomes a warning. */
  targetHours?: number;
  /** The unit's base, from `extra bases` then `bases`. Backlog units only. */
  base?: UnitBase;
}

interface UnitBase {
  kind: "round" | "oval" | "flying-small" | "flying-large" | "hull" | "unique";
  label: string;        // "32mm", "75x42mm Oval", "Large Flying Base", "Hull"
  widthMm?: number;
  depthMm?: number;
  from: "guide" | "extra";
}

interface Collection {
  // ...existing fields
  /** Backlog units the sync couldn't find a base for, so Nathan can rename them. */
  unmatchedUnits?: { faction: string; unit: string }[];
}
```

- The sync reads `'in progress'!A1:I500` (widened from H) for the target.
- It reads the two base tabs from the 40k datasource (`MFM_SHEET_ID` repo variable, same service account). If they're missing it skips bases and logs it; the site still builds.
- Rows that need cleanup go in `warnings` as today: target that isn't a sensible number ("Grey knight characters: target 78 in column H doesn't look like hours"), a state the estimate doesn't know, a unit name in the state column.
- Only derived data is written. No copy of the guide goes in the repo.

Name matching (`src/lib/bases.ts`): normalise case, punctuation and plurals; exact name first, then the existing one-letter-typo word match (`findArmyTabUnit` style); more than one hit → use the faction to break the tie; still ambiguous or none → unmatched.

## 3. `time-logs.json` additions (hand-kept file, edited once by the data agent)

```ts
interface TimeLog {
  // ...existing fields
  /** Typical base in the batch, e.g. "32mm", "40mm", "Hull". Used for size matching. */
  base?: string;
  /** Year the work was done, for recency. */
  year?: number;
  /** true: overall averages only, never size-matched estimates (Night Goblins). */
  averagesOnly?: boolean;
}
```

Fill in: Mechanicus first push (2023, 32mm), Custodes block painting (year unknown, 40mm), Craftworld infantry batch (2025, 32mm), Stormtoads batch (2025, 40mm), Night Goblins army (2026, 25mm, averagesOnly), Knights (2023, `Hull`-class knight; see below).

The Knights log covers 3 Questoris knights and 8 armigers. Split it into two derived samples in code, not in the file: big knights about 480 min each, armigers the rest. Note the split in the sample's label.

## 4. `src/lib/estimate.ts` (pure functions, no I/O, fully unit-tested)

```ts
export type StateBand = "not-started" | "built-primed" | "airbrushed-basecoated" | "detailing" | "painted";

/** Share of the painting done at a state. Approved table. */
export function doneShare(state: string): number;
// blank/unbuilt/printed 0 · built 0.10 · primed, airbrush 0.20 · airbrushed, paint armour 0.35
// base coated 0.40 · inked 0.55 · painted 0.85 · unknown → 0 (and the sync warns)

export function stateBand(state: string): StateBand;
// not-started: blank/unbuilt/printed · built-primed: built, primed, airbrush
// airbrushed-basecoated: airbrushed, paint armour, base coated · detailing: inked · painted: painted, playable

/** The next task a state leads to: Build, Prime, Airbrush, Paint armour / base coat, Ink, Detail, Finish. */
export function nextStep(state: string): string;

/** Footprint in mm² for matching. Round: π·r². Oval: π·a·b/4. Classes without a size get fixed stand-ins:
 *  flying-small 2,000 · flying-large 6,000 · hull 8,000 (roughly Rhino-size; a Questoris knight's 170x109mm oval is
 *  about 14,550, so a hull no longer lands on the big-knight sample) · unique 40,000. Check these against the real guide rows
 *  (e.g. where Questoris knights land) once the import has run, and adjust. */
export function footprint(base: UnitBase): number;

export interface TimeSample {
  label: string;            // "Craftworld infantry batch"
  year: number | null;
  models: number;
  minutesPerModel: number;
  footprint: number;
  source: "time-log" | "work-log";
  averagesOnly?: boolean;
}

export function samplesFromTimeLogs(logs: TimeLog[]): TimeSample[];

export interface Estimate {
  fullHours: number;
  lowHours: number;
  highHours: number;
  remainingHours: number;   // fullHours × (1 − doneShare(state))
  remainingLow: number;     // lowHours × (1 − doneShare(state))
  remainingHigh: number;    // highHours × (1 − doneShare(state))
  doneShare: number;
  minutesPerModel: number;
  sizeLabel: string;        // the unit's base label
  matches: TimeSample[];    // what it was compared to, for the size-match panel
  confidence: "ok" | "low";
  targetHours?: number;     // passed through, never used in the maths
}

export function estimateUnit(p: Project, samples: TimeSample[], now?: Date): Estimate | null;
export function sumEstimates(es: Estimate[]): { full: number; low: number; high: number; remaining: number; remainingLow: number; remainingHigh: number };
```

Rules for `estimateUnit`:
1. No `base` → null (the UI shows "no base yet").
2. Candidates: samples without `averagesOnly`. Closeness = |ln(unitFootprint / sampleFootprint)|.
3. Take every sample within a footprint ratio of 1.7 (so 25mm and 32mm count as close); if fewer than 3, add the next closest up to 3, plus every sample tied (same footprint distance) with the last one added, so the result doesn't depend on the order of `time-logs.json`.
4. Weight each by recency × size closeness. Recency: `0.5 ** ((thisYear − year) / 2)`; unknown year counts as 3 years old. Closeness: `0.5 ** (|ln(unitFootprint / sampleFootprint)| / ln(1.7))`, so a sample 1.7× away counts half and far-off padding barely counts (`sampleWeight` in the code).
5. Minutes per model = weighted median. Low/high = weighted 25th/75th percentile, using the same combined weights; when fewer than 3 samples are within the 1.7 cutoff (even after topping up to 3), use ×0.7 and ×1.4 of the estimate instead. Percentile = the first value (sorted) whose running weight passes that share of the total; landing exactly on it averages with the next value.
6. Confidence is `low` when fewer than 3 samples matched within 1.7×, or the closest is more than 2× away.
7. No candidates at all → overall average of every sample (including averagesOnly), confidence `low`.

Tests (`tests/estimate.test.ts`): each state's share and band; footprint for each kind; recency weighting changes the median; averagesOnly samples are skipped for matching but used for the fallback; low confidence cases; the Knights split; a unit with no base returns null.

## 5. Front end (to the approved sketch)

Dashboard (`src/dashboard.ts`, `index.html`, `src/style.css`):
- Top strip: new **Backlog time** group, two tiles. *Left* (remaining hours, low–high under it, links to `#state`) and *Full estimate* (with "N% done", links to `#state`).
- Replace the **Time per model** card with **Time**: state key (each state links to `#state`), one bar per army of remaining hours stacked by `StateBand`, army names link to `#army/<slug>`. Keep the three average figures. The logged projects table goes inside a `<details>` "Logged projects (N)".
- Colours: the five state bands from the sketch (`#d6cfc3`, `#a8bdd6`, `#6b8fbd`, `#245c9e`, `#14365f`), plus the existing palette. Dark mode gets matching steps.

New `#state` view: backlog by state (share of models, models, hours left per band) and "Up next, by task" cards (units grouped by `nextStep`, biggest first). Card titles open the Workbench with those units picked.

Army page (`src/army.ts`):
- New tile **Time left**: "49 h of 54 h".
- Units table gains **Left**, **Full**, **Target** and **Size match** columns for backlog rows. Done rows leave them blank.
- Size match is a button that opens a panel: the unit's base, the matched samples (label, year, min/model), the median and the sum.
- Clicking unit names (signed in) builds a draft task in the Tasks panel. "Add as one task" stores the units in the existing `unit` field joined with "; ". "One task each" makes one task per unit. No change to the tasks tab columns.
- Backlog rows with no base show "no base yet" and are listed in a small note pointing to `unmatchedUnits`.

Not in this build: Gunpla; MFM links on points; session lengths in the work log (needed before the work log can feed estimates; Nathan to decide).

## 6. Who builds what

| Task | Branch | Depends on |
|---|---|---|
| Data layer: sync reads target + bases, writes `targetHours`, `base`, `unmatchedUnits`, warnings; `src/lib/bases.ts`; `time-logs.json` fields | `feat/backlog-data` | this spec |
| Estimate function + tests | `feat/estimate` | this spec |
| Base import: `scripts/import-bases.ts` + workflow writing the two tabs | `feat/base-import` | the PDF |
| Front end | `feat/backlog-ui` | data + estimate merged |
| Fresh review | — | all of the above |

Every branch: `npm test` and `npm run build` pass; no secrets or guide data committed; comments in plain language like the existing code.
