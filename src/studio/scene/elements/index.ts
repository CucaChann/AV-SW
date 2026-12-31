/** Every kind of element the studio can place, except furniture models. */
import type { ElementDefinition } from "./builder";
import {
  artElement,
  displayElement,
  draperyElement,
  featurePanelElement,
  fireplaceElement,
  headboardElement,
  plinthElement,
  rugElement,
  stairElement,
} from "./features";
import { bedElement, glassScreenElement, tableElement, tubElement } from "./furnishings";
import { islandElement, kitchenElement, vanityElement } from "./kitchenBath";
import { doorElement, windowElement } from "./openings";
import { bookcaseElement, closetElement, floatingShelvesElement, nicheElement } from "./storage";

export const ELEMENTS: readonly ElementDefinition[] = [
  windowElement,
  doorElement,
  draperyElement,
  bookcaseElement,
  nicheElement,
  floatingShelvesElement,
  closetElement,
  kitchenElement,
  islandElement,
  vanityElement,
  tubElement,
  glassScreenElement,
  fireplaceElement,
  featurePanelElement,
  artElement,
  displayElement,
  headboardElement,
  stairElement,
  plinthElement,
  bedElement,
  tableElement,
  rugElement,
];

const BY_KIND = new Map(ELEMENTS.map((definition) => [definition.kind, definition]));

export function getElementDefinition(kind: string): ElementDefinition | undefined {
  return BY_KIND.get(kind);
}

export type { ElementDefinition, ElementGroup, ElementSize, FinishSpec, ParamSpec } from "./builder";
