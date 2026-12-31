/** The work of finding, wherever it runs. */
import { findPlan, guessScale, type FindOptions, type Found, type ScaleGuess } from "../../plan/detect";
import type { Sheet } from "../../plan/read";

export type FindRequest = { sheet: Sheet; /** Without it, only the size is guessed. */ options?: FindOptions };

export const answer = ({ sheet, options }: FindRequest): Found | ScaleGuess[] => (options ? findPlan(sheet, options) : guessScale(sheet));
