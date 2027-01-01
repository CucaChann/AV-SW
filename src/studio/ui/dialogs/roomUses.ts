/** What someone can say about a room before it is furnished. */
import { kindsOf } from "../../layout/furnish/rooms";
import { KIND_NAMES, type RoomKind } from "../../plan/roomKind";

/** No furniture, or none but what is there. */
export const KEEP = "keep";
/** Empty: what the name of the room says. */
export type Choice = "" | typeof KEEP | RoomKind;

/** What there is furniture for. */
const FURNISHED: readonly RoomKind[] = ["living", "kitchen", "dining", "bedroom", "bath", "closet", "office", "hall", "laundry", "storage"];
export const USES = FURNISHED.map((use) => ({ use, label: KIND_NAMES[use] }));

type Named = { id: string; name: string; use?: RoomKind; /** Furniture there now. */ pieces: number };

/** What the name of a room says, or what was said before: "Kitchen and living room". Null when that is nothing. */
export function saysItself({ name, use }: Pick<Named, "name" | "use">): string | null {
  const kinds = kindsOf(name, use);
  if (kinds[0] === "other") return null;
  if (!FURNISHED.includes(kinds[0])) return `${KIND_NAMES[kinds[0]]}, stays empty`;
  const [first, ...rest] = kinds.map((kind) => KIND_NAMES[kind]);
  return [first, ...rest.map((label) => label.toLowerCase())].join(rest.length > 1 ? ", " : " and ");
}

/** The rooms to furnish, with what they are for where that isn't in their names. */
export function chosenRooms(rooms: readonly Named[], choices: Readonly<Record<string, Choice | undefined>>): Array<Named & { use?: RoomKind }> {
  return rooms.flatMap((room) => {
    const choice = choices[room.id] ?? (room.pieces > 0 ? KEEP : "");
    if (choice === KEEP) return [];
    if (choice) return [{ ...room, use: choice }];
    const { use, ...rest } = room;
    const kinds = kindsOf(room.name, use);
    return FURNISHED.includes(kinds[0]) ? [use ? room : rest] : [];
  });
}
