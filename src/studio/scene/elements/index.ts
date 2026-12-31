/** Every kind of element the studio can place, except furniture models. */
import { BATH } from "./bath";
import { BEDROOM } from "./bed";
import type { ElementDefinition } from "./builder";
import { DEVICES } from "./devices";
import { DOORS } from "./doors";
import { FEATURES } from "./features";
import { KITCHEN } from "./kitchen";
import { WINDOWS } from "./openings";
import { SOFT_GOODS } from "./softGoods";
import { MILLWORK } from "./storage";
import { TABLES } from "./tables";

/** In the order the panel lists them. */
export const ELEMENTS: readonly ElementDefinition[] = [
  ...WINDOWS,
  ...DOORS,
  ...SOFT_GOODS,
  ...MILLWORK,
  ...KITCHEN,
  ...BATH,
  ...FEATURES,
  ...BEDROOM,
  ...TABLES,
  ...DEVICES,
];

const BY_KIND = new Map(ELEMENTS.map((definition) => [definition.kind, definition]));

export function getElementDefinition(kind: string): ElementDefinition | undefined {
  return BY_KIND.get(kind);
}

export type { ElementDefinition, ElementGroup, ElementSize, FinishSpec, ParamSpec } from "./builder";
