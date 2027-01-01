/** Which dimmer a new light goes on. */
import { isHangingLine } from "../catalog/forms";
import { chosenVersion } from "../catalog/resolve";
import { commonControl } from "../catalog/roles";
import type { Catalog, LightFamily, LightOption } from "../catalog/types";
import { addZone, updateZone } from "../model/operations";
import type { ProductChoice, StudioDocument, Zone } from "../model/types";
import { isBlank } from "../model/zones";
import { roomOf, type Placed } from "../scene/roomOf";
import type { LightSlot } from "../scene/types";
import { SLOT_LAYER } from "./autoLight";

const FORM_ZONE: Record<LightOption["form"], string> = {
  downlight: "Downlights",
  adjustable: "Accents",
  "wall-washer": "Wall wash",
  "ceiling-ring": "Ceiling rings",
  surface: "Surface lights",
  track: "Track",
  "pendant-cone": "Pendants",
  "pendant-globe": "Pendants",
  "pendant-cylinder": "Pendants",
  "pendant-shade": "Pendants",
  "pendant-ring": "Pendants",
  "pendant-bar": "Pendants",
  "pendant-hoop": "Pendants",
  "pendant-loop": "Pendants",
  "pendant-tube": "Pendants",
  sconce: "Sconces",
  "wall-cylinder": "Wall lights",
  "wall-up-down": "Wall lights",
  "wall-globe": "Wall lights",
  "wall-panel": "Wall lights",
  picture: "Picture lights",
  step: "Step lights",
  "in-ground": "In-ground lights",
  "table-lamp": "Lamps",
  "floor-lamp": "Lamps",
  linear: "Linear",
};

const works = (family: LightFamily | undefined, zone: Zone) => !family || family.controls.length === 0 || family.controls.includes(zone.control);

/**
 * Zone for a light about to be placed: the one already named for its job, else
 * the one its product is on, else a new one with a control the product takes.
 * In a home only the zones of the room it goes in count; `place` says which.
 */
export function zoneForNew(
  document: StudioDocument,
  catalog: Catalog,
  product: ProductChoice,
  slot?: Pick<LightSlot, "kind"> | null,
  place?: Placed,
): { document: StudioDocument; zoneId: string } {
  const home = (place && roomOf(document.room, place).id) || undefined;
  const inRoom = document.zones.filter(({ roomId }) => roomId === home);
  const { family, option } = chosenVersion(catalog, product) ?? {};
  const name = slot ? SLOT_LAYER[slot.kind].layer : option ? (isHangingLine(option) ? "Pendants" : FORM_ZONE[option.form]) : "Lights";
  const named = inRoom.filter((zone) => zone.name === name || zone.name.startsWith(`${name} `));
  const fit = named.find((zone) => works(family, zone));
  if (fit) return { document, zoneId: fit.id };

  const lights = [...document.fixtures, ...document.runs];
  if (!slot) {
    const same = lights.filter((item) => item.product.familyId === product.familyId && inRoom.some(({ id }) => id === item.zoneId));
    const last = inRoom.find((zone) => zone.id === same[same.length - 1]?.zoneId);
    if (last && works(family, last)) return { document, zoneId: last.id };
  }

  const control = (family && commonControl([family])) ?? "phase";
  const free = named.length === 0 ? name : `${name} ${named.length + 1}`;
  // A new room, or a new home, starts with an unused zone without a name.
  const blank = document.zones.find((zone) => isBlank(zone) && (!zone.roomId || zone.roomId === home) && lights.every((item) => item.zoneId !== zone.id));
  if (blank) return { document: updateZone(document, blank.id, { name: free, control, roomId: home }), zoneId: blank.id };
  const added = addZone(document, free, control, home);
  return { document: added.document, zoneId: added.id };
}
