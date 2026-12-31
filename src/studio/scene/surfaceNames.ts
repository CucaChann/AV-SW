/** What people call the floors, walls and ceilings of a home. */
import type { Room, SurfaceId } from "../model/types";
import { compassName, glassHeading } from "./frames";
import { kindOfSurface, shellOf } from "./shell";

/** "North wall" and, in a floor plan, the room it belongs to. North is the top of the plan. */
function partsOf(room: Room, id: SurfaceId): { part: string; place: string } {
  const kind = kindOfSurface(id);
  const { spaces } = shellOf(room);
  const space = spaces.find((one) => (kind === "wall" ? one.faces.some((face) => face.id === id) : id === `${kind}/${one.id}`));
  const place = room.plan ? space?.name ?? "" : "";
  if (kind !== "wall") return { part: kind, place };
  const side = compassName(glassHeading(room, id));
  const same = (space?.faces ?? []).filter((face) => compassName(glassHeading(room, face.id)) === side);
  // Several walls on one side are counted clockwise.
  return { part: `${side} wall${same.length > 1 ? ` ${same.findIndex((face) => face.id === id) + 1}` : ""}`, place };
}

const asTitle = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** As a title: "North wall", or "Bedroom 1, north wall" in a floor plan. */
export function surfaceName(room: Room, id: SurfaceId): string {
  const { part, place } = partsOf(room, id);
  return place ? `${place}, ${part}` : asTitle(part);
}

/** Where the room is clear: "North wall" in a floor plan too. */
export const surfacePart = (room: Room, id: SurfaceId) => asTitle(partsOf(room, id).part);

/** Within a sentence: "the north wall", or "the north wall of Bedroom 1". */
export function theSurface(room: Room, id: SurfaceId): string {
  const { part, place } = partsOf(room, id);
  return `the ${part}${place ? ` of ${place}` : ""}`;
}
