/** One-step layouts: wash a wall, light the art, fill the ceiling, fit the millwork. */
import { isHangingLine } from "../catalog/forms";
import { chosenVersion, resolveProduct } from "../catalog/resolve";
import { productFor, type LayoutRole } from "../catalog/roles";
import { tiltLimit, washTilt, type Catalog, type Citation } from "../catalog/types";
import { addFixtures, addRun } from "../model/operations";
import type { Element, ProductChoice, StudioDocument, Vec3, WallId } from "../model/types";
import { roomOf } from "../scene/roomOf";
import type { Space } from "../scene/shell";
import type { LightSlot } from "../scene/types";
import { artLights, downlightGrid, tiltRange, wallWashRow, type Spot } from "./assist";
import { isOnMillwork, SLOT_LAYER } from "./autoLight";
import { WALL_WASH_SETBACK_IN } from "./rules";
import { spacingCriterion } from "./spacing";
import { zoneForNew } from "./zoning";

export type Applied = { document: StudioDocument; ids: string[] };

function placeSpots(document: StudioDocument, catalog: Catalog, product: ProductChoice, spots: Spot[]): Applied {
  let next = document;
  const zoneOf = new Map<string, string>();
  const items = spots.map((spot) => {
    // Each room of a home has its own dimmers.
    const { id } = roomOf(document.room, spot);
    if (!zoneOf.has(id)) {
      const zone = zoneForNew(next, catalog, product, null, spot);
      next = zone.document;
      zoneOf.set(id, zone.zoneId);
    }
    return { product, mount: "ceiling" as const, normal: [0, -1, 0] as Vec3, zoneId: zoneOf.get(id)!, ...spot };
  });
  return items.length === 0 ? { document, ids: [] } : addFixtures(next, items);
}

/** Even row along one wall, as the product's sheet lays it out or by the general rule; `citation` says which. Aimable heads turn toward the wall. */
export function washWall(
  document: StudioDocument,
  catalog: Catalog,
  product: ProductChoice,
  wall: WallId,
): Applied & { spacing: number; setback: number; citation: Citation } {
  const resolved = resolveProduct(catalog, product, document.ies);
  const { distribution, wallWash } = resolved.option;
  const { spots, spacing, setback } = wallWashRow(document.room, wall, { setback: wallWash?.setback, spacing: wallWash?.spacing });
  const tilt = distribution === "wall-wash" ? washTilt(resolved) : Math.min(30, tiltLimit(resolved).degrees);
  return {
    ...placeSpots(document, catalog, product, spots.map((spot) => ({ ...spot, tilt }))),
    spacing,
    setback,
    citation: wallWash?.setback ? wallWash.citation : WALL_WASH_SETBACK_IN.citation,
  };
}

/** Whether a product suits art: it can be aimed, or is made to light what is in front of it. */
export function canLightArt(catalog: Catalog, product: ProductChoice): boolean {
  const resolved = resolveProduct(catalog, product);
  return tiltLimit(resolved).degrees > 0 || resolved.option.distribution === "wall-wash";
}

/** One or two lights per piece of art. `how` tells where they ended up pointing. */
export function lightArt(document: StudioDocument, catalog: Catalog, product: ProductChoice, art: Element[]): Applied & { how: string } {
  const limit = tiltLimit(resolveProduct(catalog, product, document.ies)).degrees;
  const spots = art.flatMap((element) => artLights(document, element, limit)?.spots ?? []);
  const how = limit > 0 ? `aimed at the art, ${tiltRange(spots)} from straight down` : "in front of the art";
  return { ...placeSpots(document, catalog, product, spots), how };
}

/** Even grid spaced for the product's own beam, skipping spots where a light already is. `space` is the room of a home. */
export function fillCeiling(document: StudioDocument, catalog: Catalog, product: ProductChoice, space?: Space): Applied & { columns: number; rows: number; widest: number } {
  const { table } = resolveProduct(catalog, product, document.ies);
  const { spots, columns, rows, widest } = downlightGrid(document, { criterion: spacingCriterion(table), space });
  const free = spots.filter((spot) => document.fixtures.every(({ position }) => Math.hypot(position[0] - spot.position[0], position[2] - spot.position[2]) > 0.35));
  return { ...placeSpots(document, catalog, product, free), columns, rows, widest };
}

/** Linear light on each edge that has none yet. */
export function fitSlots(document: StudioDocument, catalog: Catalog, product: ProductChoice, slots: LightSlot[]): Applied {
  const ids: string[] = [];
  const version = chosenVersion(catalog, product);
  // Nothing hangs on cables in a shelf or a cove.
  if (version && isHangingLine(version.option)) return { document, ids };
  let next = document;
  for (const slot of slots) {
    if (next.runs.some((run) => run.slotId === slot.id)) continue;
    const zone = zoneForNew(next, catalog, product, slot, slot);
    const added = addRun(zone.document, { product, slot, zoneId: zone.zoneId });
    next = added.document;
    ids.push(added.id);
  }
  return { document: next, ids };
}

/** What the room already uses for a job, else a product with the right numbers for it. */
export function productForJob(document: StudioDocument, catalog: Catalog, role: "wash" | "accent"): ProductChoice {
  const does = ({ product }: { product: ProductChoice }) => {
    const { option } = resolveProduct(catalog, product, document.ies);
    return role === "wash" ? option.distribution === "wall-wash" && option.form === "wall-washer" : option.form === "adjustable" && option.distribution === "spot";
  };
  return document.fixtures.filter(does).pop()?.product ?? productFor(role, catalog);
}

/** Lights edges with what the room already uses in the same kind of place. */
export function lightEdges(document: StudioDocument, catalog: Catalog, slots: LightSlot[], all: LightSlot[]): Applied {
  // What is plastered into the ceiling for a cove doesn't go on top of a cabinet.
  const placeOf = (slot: LightSlot) => `${SLOT_LAYER[slot.kind].layer} ${isOnMillwork(slot)}`;
  const places = new Map(all.map((slot) => [slot.id, placeOf(slot)]));
  const products = new Map<LayoutRole, ProductChoice>();
  const pick = (slot: LightSlot) => {
    const { role } = SLOT_LAYER[slot.kind];
    const alike = document.runs.find((run) => run.slotId && places.get(run.slotId) === placeOf(slot));
    if (alike) return alike.product;
    if (!products.has(role)) products.set(role, productFor(role, catalog));
    return products.get(role)!;
  };
  return slots.reduce<Applied>(
    (done, slot) => {
      const added = fitSlots(done.document, catalog, pick(slot), [slot]);
      return { document: added.document, ids: [...done.ids, ...added.ids] };
    },
    { document, ids: [] },
  );
}
