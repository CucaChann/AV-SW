/** Which rooms there are to furnish, in what order, and who furnishes what. */
import type { CeilingSpec, Room } from "../../model/types";
import { roomKind, type RoomKind } from "../../plan/roomKind";
import type { Space } from "../../scene/shell";
import { furnishBath } from "./bath";
import { furnishBedroom } from "./bedroom";
import { furnishDining } from "./dining";
import { hangDrapery, hangFree, plant } from "./dressing";
import { finishKitchen, furnishKitchen, furnishLaundry, type KitchenOptions } from "./kitchen";
import { finishLiving, furnishLiving, seatTwo } from "./living";
import type { Tools } from "./palette";
import { furnishCloset, furnishHall, furnishOffice, furnishStorage } from "./small";
import { addSideboard } from "./storage";

/** A room to furnish. One with two names, such as "Living room, kitchen", is for both. */
export type Job = { space: Space; name: string; kinds: RoomKind[]; /** The first of its kind that people see. */ main?: boolean };

/** Rooms that often share one space, in the order they are furnished: what is fixed first. */
const SHARED: readonly RoomKind[] = ["kitchen", "dining", "living"];

export function kindsOf(name: string, given?: RoomKind): RoomKind[] {
  if (given) return [given];
  const one = roomKind(name);
  if (!SHARED.includes(one)) return [one];
  const all = new Set(name.split(/[^\p{L}.]+/u).map(roomKind));
  return SHARED.filter((kind) => kind === one || all.has(kind));
}

/** Kitchens first and living rooms last where they are open to each other; of each kind the largest first. */
const ORDER: readonly RoomKind[] = ["kitchen", "dining", "living", "bedroom", "bath", "office", "hall", "closet"];
const rankOf = ({ kinds: [kind] }: Job) => (ORDER.includes(kind) ? ORDER.indexOf(kind) : ORDER.length);
const isMain = (name: string) => /\b(primary|master|principal|great|owner)/i.test(name);

export function inOrder(jobs: readonly Job[]): Job[] {
  const sorted = [...jobs].sort((one, two) => rankOf(one) - rankOf(two) || Number(isMain(two.name)) - Number(isMain(one.name)) || two.space.size - one.space.size);
  return sorted.map((job, i) => ({ ...job, main: sorted.findIndex(({ kinds: [kind] }) => kind === job.kinds[0]) === i || isMain(job.name) }));
}

const COVE = { type: "tray", border: 0.85, rise: 0.27, trough: 0.15, lip: 0.075 } as const satisfies CeilingSpec;

/** The same home with coves in the rooms that are made for staying in. */
export function raised(room: Room, jobs: readonly Job[]): Room {
  const chosen = new Set(inOrder(jobs).filter(({ kinds, main, space: { size, ceiling } }) => ceiling.type === "flat" && size >= 14 && (kinds.includes("living") || (kinds[0] === "bedroom" && main))).map(({ space }) => space.id));
  if (chosen.size === 0) return room;
  if (!room.plan) return { ...room, ceiling: COVE };
  return { ...room, plan: { ...room.plan, rooms: room.plan.rooms.map((own) => (chosen.has(own.id) ? { ...own, ceiling: COVE } : own)) } };
}

/** A living room this large, square metres, is for more than one group of seats. */
const LARGE = 34;

/** What two chairs and no sofa are worth, a table to eat at, and two things together that a room is for: more than anything else. */
const CHAIRS = 2;
const TABLE = 4;
const BOTH = 100;

/** Rooms made for looking at a screen. */
const HAS_SCREEN = /\b(family|media|tv|theat|cinema|game|play|bonus|rec|den|lounge)/i;

/** Smaller than this, square metres, the size of a room is what keeps things out, not its doors and windows. */
const TIGHT = 9;

/** Something that belongs in a room and has no place there. */
export type Missing = { name: string; what: string; /** Whether that is for its size. */ tight: boolean };

/** Furnishes one room. Returns what it should have and has no place for. */
export function furnishRoom({ name, kinds, main }: Job, tools: Tools, jobs: readonly Job[]): Missing[] {
  const all: Missing[] = [];
  const { site } = tools;
  const has = (kind: RoomKind) => kinds.includes(kind);
  const missing = (what: string) => void all.push({ name, what, tight: site.space.size < TIGHT });
  const placed = (what: RegExp) => site.items.some(({ element }) => what.test(element.name));
  const others = jobs.filter((job) => job.space.id !== site.space.id);
  const eatsElsewhere = others.some(({ kinds: all, space }) => all.includes("dining") || (all.includes("living") && space.size > LARGE));
  const cook = (most: KitchenOptions["most"]) => furnishKitchen(tools, { shared: kinds.length > 1, table: !eatsElsewhere, most });
  if (has("living")) {
    const sit = () => furnishLiving(tools, HAS_SCREEN.test(name) ? "screen" : main ? "fireplace" : "art");
    const dine = (least: number, seats?: number) => (furnishDining(tools, { least, seats, shared: true, aside: seats !== undefined }) ? TABLE : 0);
    const both = (seats: number, table: number) => seats + table + (seats > CHAIRS && table > 0 ? BOTH : 0);
    const sitFirst = () => both(sit(), has("dining") ? dine(2) : 0);
    /** Where seats in the middle leave no place for a table that the name asks for, a smaller table comes first, at the side. */
    const eatFirst = (has("dining") ? [6, 3] : []).map((seats) => () => {
      const table = dine(2, seats);
      return both(sit(), table);
    });
    if (has("kitchen")) {
      const and = (most: KitchenOptions["most"], use: () => number) => () => {
        const [cooked, rest] = [cook(most), use()];
        return cooked + rest * 1.5 + (cooked > 0 && rest > CHAIRS ? BOTH : 0);
      };
      // An island, or a second wall of cabinets, only where it leaves room to sit.
      site.best([and("island", sitFirst), and("corner", sitFirst), and("wall", sitFirst), ...eatFirst.map((use) => and("wall", use))], has("dining") ? BOTH * 2.5 : BOTH);
      if (!placed(/^Kitchen/)) missing("kitchen cabinets");
    } else site.best([sitFirst, ...eatFirst], BOTH);
    if (!placed(/^(Sofa|Armchair)/)) missing("a sofa");
    if (has("dining") && !placed(/^(Dining table|Bar stool)/)) missing("a dining table");
    // A very large room has a table to eat at as well.
    if (!has("dining") && site.space.size > LARGE && !others.some(({ kinds: all }) => all.includes("dining"))) dine(4);
    for (let left = site.space.size - LARGE; left > 0; left -= LARGE) seatTwo(tools);
    finishLiving(tools);
    return all;
  }
  if (has("kitchen") && !cook("island")) missing("kitchen cabinets");
  if (has("dining") && !furnishDining(tools) && !placed(/^Bar stool/)) missing("a dining table");
  if (has("kitchen")) finishKitchen(tools);
  else if (has("dining")) finishDining(tools);
  switch (kinds[0]) {
    case "bedroom":
      if (!furnishBedroom(tools)) missing("a bed");
      break;
    case "bath": {
      const got = furnishBath(tools, name);
      if (got === "none") missing("a vanity");
      if (got === "vanity") missing("more than a vanity");
      break;
    }
    case "closet":
      if (!furnishCloset(tools)) missing("shelves and rods");
      break;
    case "office":
      if (!furnishOffice(tools)) missing("a desk");
      break;
    case "hall":
      furnishHall(tools);
      break;
    case "laundry":
      furnishLaundry(tools);
      break;
    case "storage":
      furnishStorage(tools);
      break;
    case "other":
      missing("");
  }
  return all;
}

/** Words such as BR, WC and W.I.C. are only readable in capitals. */
const SHORTENED = /^([^AEIOUY\p{Ll}]{1,3}|\p{Lu}(\.\p{Lu})+)\.?$/u;
const small = (word: string) => (SHORTENED.test(word) ? word : word.toLowerCase());

/** A room in the middle of a sentence. Plans often have names in capitals. */
function plainName(name: string) {
  const shouted = !/\p{Ll}/u.test(name);
  if (/^(the|my|our)\b/i.test(name)) return name;
  if (/\d$/.test(name)) return shouted ? capital(name.split(" ").map(small).join(" ")) : name;
  const [first, ...rest] = name.split(" ");
  return `the ${[SHORTENED.test(first) ? first : first.charAt(0).toLowerCase() + first.slice(1), ...rest].map((word) => (shouted ? small(word) : word)).join(" ")}`;
}

export const list = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** One sentence for all rooms that miss the same thing. */
export function notesOn(missing: readonly Missing[]): string[] {
  const groups = new Map<string, Missing[]>();
  for (const one of missing) groups.set(`${one.what} ${one.tight}`, [...(groups.get(`${one.what} ${one.tight}`) ?? []), one]);
  return [...groups.values()].map((group) => {
    const [{ what, tight }] = group;
    const names = capital(list([...new Set(group.map(({ name }) => plainName(name)))]));
    const many = new Set(group.map(({ name }) => name)).size > 1;
    if (!what) return many ? `${names} stay empty: their names don't say what they are for` : `${names} stays empty: its name doesn't say what it is for`;
    if (tight) return `${names} ${many ? "are" : "is"} too small for ${what}`;
    return `${names} ${many ? "have" : "has"} no good place for ${what}`;
  });
}

function finishDining(tools: Tools) {
  hangDrapery(tools);
  addSideboard(tools);
  plant(tools);
  hangFree(tools, 2);
}
