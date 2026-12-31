/** Finds the walls, doors, windows and rooms in a drawing. */
import type { Sheet } from "../read/types";
import type { FindOptions, Found, ScaleGuess } from "./types";

export * from "./types";

/** How large the drawing could be, the most likely answer first. */
export function guessScale(_sheet: Sheet): ScaleGuess[] {
  return [];
}

/** Everything that can be told from the lines, to be corrected by hand. */
export function findPlan(sheet: Sheet, _options: FindOptions): Found {
  const { left, top, right, bottom } = sheet.bounds;
  return { draft: { plan: { corners: [], walls: [], rooms: [] }, openings: [] }, origin: [(left + right) / 2, (top + bottom) / 2], notes: [] };
}
