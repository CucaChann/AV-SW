/** What is found in a drawing. */
import type { Bounds } from "../geometry";
import type { Laid } from "../lay";
import type { PlanDraft } from "../types";

/** How large a drawing is in reality, and why. */
export type ScaleGuess = {
  /** Metres for one unit of the drawing. */
  meters: number;
  /** What says so, in words for the user: "Units in the file: inches", "Scale note 1/4\" = 1'-0\"", "Dimension 12'-6\"", "Width of the doors". */
  because: string;
  /** 0 to 1. From about 0.8 it can be used without asking. */
  trust: number;
};

export type FindOptions = {
  /** Metres for one unit of the drawing. */
  meters: number;
  /** Only this part of the sheet, in its own units: leaves out title blocks and other drawings. */
  within?: Bounds;
  /** Only these layers; all of them when left out. */
  layers?: readonly number[];
};

export type Found = {
  /** Walls, openings and rooms in metres, with the middle of the building at x = z = 0. */
  draft: PlanDraft;
  /** How the sheet was laid under the plan. */
  laid: Laid;
  /** What the user should know or check, in plain words. */
  notes: string[];
};
