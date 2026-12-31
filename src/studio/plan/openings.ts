/** Sizes that doors and windows start with when a drawing doesn't tell them. Metres. */
import type { OpeningKind, PlanOpening } from "./types";

export type OpeningDefaults = Pick<PlanOpening, "width" | "sill" | "head"> & { label: string };

/** Common sizes in the United States: 32 and 72 inch doors, tops at 80 inches, 16 by 7 foot garage doors, windows from 2 to 7 feet above the floor. */
export const OPENINGS: Readonly<Record<OpeningKind, OpeningDefaults>> = {
  door: { label: "Door", width: 0.813, sill: 0, head: 2.032 },
  "double-door": { label: "Double door", width: 1.524, sill: 0, head: 2.032 },
  "sliding-door": { label: "Sliding glass door", width: 1.829, sill: 0, head: 2.032 },
  "garage-door": { label: "Garage door", width: 4.877, sill: 0, head: 2.134 },
  passage: { label: "Open passage", width: 0.914, sill: 0, head: 2.134 },
  window: { label: "Window", width: 1.219, sill: 0.61, head: 2.134 },
};
