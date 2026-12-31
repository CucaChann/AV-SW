/** Which dimmer a new light goes on. */
import { chosenFamily } from "../catalog/resolve";
import { commonControl } from "../catalog/roles";
import type { Catalog, LightFamily, LightOption } from "../catalog/types";
import { addZone, updateZone } from "../model/operations";
import type { ProductChoice, StudioDocument, Zone } from "../model/types";
import type { LightSlot } from "../scene/types";
import { SLOT_LAYER } from "./autoLight";

const FORM_ZONE: Record<LightOption["form"], string> = {
  downlight: "Downlights",
  adjustable: "Accents",
  "wall-washer": "Wall wash",
  surface: "Surface lights",
  track: "Track",
  "pendant-cone": "Pendants",
  "pendant-globe": "Pendants",
  sconce: "Sconces",
  picture: "Picture lights",
  step: "Step lights",
  "table-lamp": "Lamps",
  "floor-lamp": "Lamps",
  linear: "Linear",
};

const works = (family: LightFamily | undefined, zone: Zone) => !family || family.controls.length === 0 || family.controls.includes(zone.control);

/**
 * Zone for a light about to be placed: the one already named for its job, else
 * the one its product is on, else a new one with a control the product takes.
 */
export function zoneForNew(
  document: StudioDocument,
  catalog: Catalog,
  product: ProductChoice,
  slot?: Pick<LightSlot, "kind"> | null,
): { document: StudioDocument; zoneId: string } {
  const family = chosenFamily(catalog, product);
  const option = family?.options.find((item) => item.id === product.optionId) ?? family?.options[0];
  const name = slot ? SLOT_LAYER[slot.kind].layer : option ? FORM_ZONE[option.form] : "Lights";
  const named = document.zones.filter((zone) => zone.name === name || zone.name.startsWith(`${name} `));
  const fit = named.find((zone) => works(family, zone));
  if (fit) return { document, zoneId: fit.id };

  const lights = [...document.fixtures, ...document.runs];
  if (!slot) {
    const same = lights.filter((item) => item.product.familyId === product.familyId);
    const last = document.zones.find((zone) => zone.id === same[same.length - 1]?.zoneId);
    if (last && works(family, last)) return { document, zoneId: last.id };
  }

  const control = (family && commonControl([family])) ?? "phase";
  const free = named.length === 0 ? name : `${name} ${named.length + 1}`;
  // An empty room starts with an unused, unnamed zone.
  const blank = document.zones.find((zone) => /^Zone \d+$/.test(zone.name) && lights.every((item) => item.zoneId !== zone.id));
  if (blank) return { document: updateZone(document, blank.id, { name: free, control }), zoneId: blank.id };
  const added = addZone(document, free, control);
  return { document: added.document, zoneId: added.id };
}
