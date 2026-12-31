/** Rooms for the export tests. */
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog, type Catalog } from "../catalog/types";
import { DEFAULT_OUTDOORS } from "../daylight/daylight";
import { assembleLights, LayerTable } from "../light/assemble";
import { startFromPlan } from "../model/fromPlan";
import { activeScene, addFixtures, defaultChoice } from "../model/operations";
import { updatePlanRoom } from "../model/roomChange";
import { TEMPLATES } from "../model/templates";
import type { Fixture, Moment, ProductChoice, StudioDocument } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { shellOf } from "../scene/shell";
import type { BlenderKitInput } from "./blenderKit";

export const catalog = createCatalog(GENERIC_FAMILIES);

export const NIGHT: Moment = { ...DEFAULT_OUTDOORS, time: 22 * 60 };

type Generic = Partial<NonNullable<ProductChoice["generic"]>>;

export function template(id: string): StudioDocument {
  const found = TEMPLATES.find((item) => item.id === id);
  if (!found) throw new Error(`There is no template ${id}`);
  return found.build(catalog);
}

/** Bare room, 5 x 4 x 2.7 m, with every zone at `level`. */
export function bareRoom(level = 0.5): StudioDocument {
  const document = template("empty");
  const scene = activeScene(document);
  scene.zones = Object.fromEntries(document.zones.map((zone) => [zone.id, { level, cctK: null, color: null }]));
  return {
    ...document,
    elements: [],
    fixtures: [],
    runs: [],
    room: { ...document.room, width: 5, depth: 4, height: 2.7, ceiling: { type: "flat" } },
    view: { ...document.view, outdoors: NIGHT, whiteBalanceK: null },
  };
}

/** A home of six rooms with doors and windows, still without light. The living room has a cove. */
export function home(): StudioDocument {
  const start = startFromPlan(HOUSES.flat, { name: "Home", height: 2.7 });
  const { id } = shellOf(start.room).spaces.find(({ name }) => name === "Living room")!;
  return updatePlanRoom({ ...start, view: { ...start.view, outdoors: NIGHT } }, id, { ceiling: { type: "tray", border: 0.6, rise: 0.2, trough: 0.14, lip: 0.07 } });
}

export function choice(familyId: string, generic: Generic = {}) {
  const family = catalog.get(familyId);
  if (!family) throw new Error(`There is no family ${familyId}`);
  const product = defaultChoice(family);
  return product.generic ? { ...product, generic: { ...product.generic, ...generic } } : product;
}

type Placement = Partial<Pick<Fixture, "mount" | "position" | "normal" | "tilt" | "heading">>;

export function withFixture(document: StudioDocument, familyId: string, generic: Generic = {}, placement: Placement = {}) {
  return addFixtures(document, [
    { product: choice(familyId, generic), mount: "ceiling", position: [0, 2.7, 0], normal: [0, -1, 0], ...placement },
  ]).document;
}

export function kitInput(document: StudioDocument, products: Catalog = catalog): BlenderKitInput {
  const geometry = buildScene(document);
  return {
    document,
    geometry,
    plan: assembleLights(document, geometry, products, new LayerTable()),
    assetBase: "/studio/",
    models: () => Promise.resolve(null),
    camera: { position: [0, 1.5, 1.8], target: [0, 1.2, -2], fov: 55, aspect: 1.6 },
  };
}
