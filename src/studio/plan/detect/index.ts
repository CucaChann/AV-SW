/** Finds the walls, doors, windows and rooms in a drawing. */
import type { Sheet } from "../read/types";
import { findPlan } from "./find";
import { guessScaleWith } from "./scale";
import type { ScaleGuess } from "./types";

export * from "./types";
export { findPlan };

/** How large the drawing could be, the most likely answer first. */
export const guessScale = (sheet: Sheet): ScaleGuess[] => guessScaleWith(sheet, (one, meters) => findPlan(one, { meters }));
