/** Zones of a home belong to its rooms: the kitchen's downlights and the hall's are on different dimmers. */
import { shellOf } from "../scene/shell";
import type { Room, StudioDocument, Zone } from "./types";

/** Nobody has said yet what this zone is for. */
export const isBlank = ({ name }: Pick<Zone, "name">) => /^Zone \d+$/.test(name);

/** For the middle of a sentence, where "LED" and "USB" stay as they are. */
export const inSentence = (name: string) => name.replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase());

/** The room a zone belongs to; none for the zones of a single room and those of the whole home. */
export const zoneRoom = (room: Room, { roomId }: Pick<Zone, "roomId">) => (roomId ? shellOf(room).spaces.find(({ id }) => id === roomId) : undefined);

/** What a zone is called away from its room: "Kitchen downlights". */
export function zoneTitle(room: Room, zone: Pick<Zone, "name" | "roomId">): string {
  const place = zoneRoom(room, zone)?.name;
  if (!place || zone.name.toLowerCase().includes(place.toLowerCase())) return zone.name;
  return `${place} ${inSentence(zone.name)}`;
}

/** The same home with zones that say which room they are in, for everything that is read outside the program. */
export function withZoneTitles(document: StudioDocument): StudioDocument {
  if (!document.zones.some(({ roomId }) => roomId)) return document;
  return { ...document, zones: document.zones.map((zone) => ({ ...zone, name: zoneTitle(document.room, zone) })) };
}

/** Zones in the order of the rooms, with those of the whole home first. */
export function zonesByRoom({ room, zones }: Pick<StudioDocument, "room" | "zones">): Array<{ id: string; name: string; zones: Zone[] }> {
  const groups = [{ id: "", name: "" }, ...(room.plan ? shellOf(room).spaces : [])].map(({ id, name }) => ({ id, name, zones: zones.filter((zone) => (zoneRoom(room, zone)?.id ?? "") === id) }));
  return groups.filter((group) => group.zones.length > 0);
}
