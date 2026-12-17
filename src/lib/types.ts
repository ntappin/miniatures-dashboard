/** One army row from the faction table on the sheet's "11th" tab. */
export interface Army {
  group: string;
  army: string;
  totalPts: number;
  paintedPts: number;
  unpaintedPts: number;
  models: number;
  /** How the models were acquired: print, used, mix, etc. */
  source: string;
}

/** One unit row from the "in progress" tab. */
export interface Project {
  /** Year the unit was worked on, or null when it is still in the backlog. */
  year: number | null;
  faction: string;
  unit: string;
  state: string;
  pts: number;
  models: number;
  /** Column H, hours. Only set when it's a number between 0 and 40; anything else becomes a warning. */
  targetHours?: number;
  /** The unit's base, from `extra bases` then `bases`. Backlog units only. */
  base?: UnitBase;
}

/** A unit's base, from GW's Base Size Guide (the `bases` tab) or Nathan's `extra bases` tab. */
export interface UnitBase {
  kind: "round" | "oval" | "flying-small" | "flying-large" | "hull" | "unique";
  /** As written: "32mm", "75x42mm Oval", "Large Flying Base", "Hull". */
  label: string;
  /** Round: diameter. Oval: long side. */
  widthMm?: number;
  /** Oval: short side. */
  depthMm?: number;
  from: "guide" | "extra";
}

/** A painting project with logged hours, used for time-per-model figures. */
export interface TimeLog {
  project: string;
  when: string;
  kind: "infantry" | "knight" | "single";
  models: number;
  hours: number;
  /** Where in the sheet the hours were logged. */
  source: string;
  /** Typical base in the batch, e.g. "32mm", "40mm", "Hull". Used for size matching. */
  base?: string;
  /** Year the work was done, for recency. */
  year?: number;
  /** true: overall averages only, never size-matched estimates (Night Goblins). */
  averagesOnly?: boolean;
}

/** Everything the dashboard reads, as written by the sheet sync. */
export interface Collection {
  generatedAt: string;
  /** "sheet" when synced from Google Sheets, "snapshot" for a hand-made copy. */
  origin: "sheet" | "snapshot";
  armies: Army[];
  projects: Project[];
  /** Problems found reading the in progress tab, shown on the dashboard. */
  warnings?: string[];
  /** Gunpla kits from the gunpla tab. */
  gunpla?: GunplaKit[];
  /** Backlog units the sync couldn't find a base for, so Nathan can rename them. */
  unmatchedUnits?: { faction: string; unit: string }[];
  /** Painted units from every army tab's standard block (unit, models, base, status = painted). */
  painted?: PaintedUnit[];
}

/** One painted row from an army tab's standard block. */
export interface PaintedUnit {
  /** The army tab it came from, e.g. "Dark Eldar". */
  tab: string;
  unit: string;
  models: number;
  /** Base size as written on the tab, e.g. "32mm"; blank when not given. */
  base: string;
}

/** Where a gunpla kit is at, from its status on the gunpla tab. */
export type GunplaStage = "unbuilt" | "building" | "built" | "painting" | "painted" | "gone";

/** One kit from the gunpla tab. */
export interface GunplaKit {
  name: string;
  /** Grade or scale as written on the sheet, tidied: HG, MG, RG, EG, MGSD, 30mm... */
  grade: string;
  series: string;
  count: number;
  /** The status as written on the sheet. */
  status: string;
  stage: GunplaStage;
  release: string;
  /** Milestones as ISO dates, from the gunpla tab's date columns. */
  started?: string;
  built?: string;
  painted?: string;
}
