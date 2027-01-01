/** "Furnish this home": fills empty rooms by what they are for, the way an interior designer would start. */
import { isFurniture } from "../model/emptyRooms";
import { isOpening } from "../model/fromPlan";
import { elementSize, TOUCHING } from "../model/placement";
import { updateRoom } from "../model/roomChange";
import { groundUnder } from "../model/standing";
import type { Element, Fixture, LinearRun, Room, StudioDocument, Vec3 } from "../model/types";
import type { RoomKind } from "../plan/roomKind";
import { doorwaysOf } from "../scene/doorways";
import { ceilingHeightAt, elementFrame } from "../scene/frames";
import { roomOf } from "../scene/roomOf";
import { openSpace, shellOf, type Space } from "../scene/shell";
import { furnishRoom, inOrder, kindsOf, list, notesOn, raised, type Job, type Missing } from "./furnish/rooms";
import { artFor, paletteFor } from "./furnish/palette";
import type { Item } from "./furnish/pieces";
import { rectangle, turnOf } from "./furnish/shapes";
import { holesOf, Site, type Home } from "./furnish/site";

export type FurnishOptions = {
  /** Rooms of the floor to furnish, by id; all when left out. */
  rooms?: readonly string[];
  /** What rooms are for, where neither their names nor the plan say. */
  kinds?: Readonly<Record<string, RoomKind>>;
  /** Raises the middle of living rooms and main bedrooms, with a trough for light around it. */
  coves?: boolean;
};

export function furnish(given: StudioDocument, options: FurnishOptions = {}): { document: StudioDocument; notes: string[] } {
  const notes: string[] = [];
  const nameOf = (space: Space) => (space.id ? space.name : given.name);
  const wanted = (space: Space) => !options.rooms || options.rooms.includes(space.id);
  const taken = new Set(given.elements.filter(isFurniture).map((element) => roomOf(given.room, element).id));
  const jobsIn = (room: Room): Job[] =>
    shellOf(room).spaces.filter((space) => wanted(space) && !taken.has(space.id)).map((space) => ({ space, name: nameOf(space), kinds: kindsOf(nameOf(space), options.kinds?.[space.id] ?? space.use) }));

  const full = shellOf(given.room).spaces.filter((space) => wanted(space) && taken.has(space.id));
  if (full.length > 0) notes.push(`Already furnished, so left as ${full.length > 1 ? "they are" : "it is"}: ${list(full.map(nameOf))}`);

  // Lights and devices that are there already go up with the ceiling.
  const document = options.coves ? updateRoom(given, raised(given.room, jobsIn(given.room))) : given;
  const { room } = document;
  const openings = document.elements.filter(isOpening);
  const things = document.elements.filter((element) => !isOpening(element));
  const home: Home = { room, holes: holesOf(room, openings), doorways: doorwaysOf({ room, elements: openings }) };
  const placed = new Map<string, Item[]>();
  for (const thing of things) {
    const { id } = roomOf(room, thing);
    placed.set(id, [...(placed.get(id) ?? []), itemOf(room, thing)]);
  }
  for (const light of [...document.fixtures, ...document.runs]) {
    const { id } = roomOf(room, light);
    placed.set(id, [...(placed.get(id) ?? []), ...lightAt(room, light)]);
  }

  const jobs = inOrder(jobsIn(room));
  const missing: Missing[] = [];
  const seen = new Map<RoomKind, number>();
  for (const job of jobs) {
    const [kind] = job.kinds;
    const nth = seen.get(kind) ?? 0;
    seen.set(kind, nth + 1);
    const around = openSpace(room, job.space);
    const beside = around.flatMap(({ id }) => placed.get(id) ?? []);
    const site = new Site(home, job.space, around, beside);
    const art = (frame: Item) => artFor(frame, [...placed.values(), site.items].flat().filter((item) => item !== frame && item.element.kind === "art"));
    missing.push(...furnishRoom(job, { site, palette: paletteFor(nth), artFor: art, rank: job.main ? "main" : "second" }, jobs));
    placed.set(job.space.id, site.items);
  }

  const known = new Set(document.elements.map(({ id }) => id));
  const many = shellOf(room).spaces.length > 1;
  const added = jobs.flatMap((job) => elementsOf(room, placed.get(job.space.id) ?? [], `furnish-${job.space.id || "room"}`, known, many ? job.name : null));
  return { document: { ...document, elements: [...document.elements, ...added] }, notes: [...notes, ...notesOn(missing)] };
}

/** Gives pieces their ids, and stands them on the rug they are on together with what is on them. */
function elementsOf(room: Room, items: readonly Item[], prefix: string, known: Set<string>, place: string | null): Element[] {
  const rugs = items.filter(({ element }) => element.kind === "rug").map(({ element }) => ({ ...element, id: "" }));
  const lift = new Map<Item, number>();
  let n = 0;
  return items.map((item) => {
    const { element, on, base } = item;
    do n += 1;
    while (known.has(`${prefix}-${n}`));
    const id = `${prefix}-${n}`;
    known.add(id);
    const loose = !element.wall && element.kind !== "rug" && !on;
    const up = on ? (lift.get(on) ?? 0) : loose ? groundUnder(room, rugs, { ...element, id }) : element.kind === "bed" && base ? groundUnder(room, rugs, stand(item)) : 0;
    lift.set(item, up);
    return { ...element, id, name: place ? `${element.name}, ${place}` : element.name, elevation: element.elevation + up };
  });
}

/** A bed on a wall as something that stands on the floor by itself, to see what is under it. */
function stand({ element, base }: Item): Element {
  const [a, b, c] = base!;
  return {
    ...element,
    id: "",
    kind: "plinth",
    wall: null,
    x: (a[0] + c[0]) / 2,
    z: (a[1] + c[1]) / 2,
    rotation: turnOf([c[0] - b[0], c[1] - b[1]]),
    params: { width: Math.hypot(b[0] - a[0], b[1] - a[1]), depth: Math.hypot(c[0] - b[0], c[1] - b[1]) },
  };
}

/** Something that is there already, as large as its element says. */
function itemOf(room: Room, element: Element): Item {
  const { width, height, depth } = elementSize(element, room);
  const { origin, z } = elementFrame(room, element);
  const spot = { at: [origin[0], origin[2]] as [number, number], turn: turnOf([z[0], z[2]]) };
  const shape = element.wall ? rectangle(spot, -width / 2, width / 2, 0, depth) : rectangle(spot, -width / 2, width / 2, -depth / 2, depth / 2);
  const low = element.ceiling ? origin[1] - height : origin[1];
  return { element, spot, solids: element.kind === "rug" ? [] : [{ shape, low, high: low + height }], base: low < 0.05 ? shape : null };
}

/** Around a light nothing stands or hangs, metres to each side. */
const AROUND = { wall: 0.15, pendant: 0.3, run: 0.06 };

/** A light that is there already, as something furniture keeps clear of. Lights in the ceiling are in nobody's way. */
function lightAt(room: Room, light: Fixture | LinearRun): Item[] {
  const around = (from: Vec3, to: Vec3, half: number, above = half): Item[] => {
    const [dx, dz] = [to[0] - from[0], to[2] - from[2]];
    const spot = { at: [(from[0] + to[0]) / 2, (from[2] + to[2]) / 2] as [number, number], turn: turnOf([dx, dz]) };
    const long = Math.hypot(dx, dz) / 2 + half;
    const element = { kind: "light", name: "Light", wall: null, along: 0, x: spot.at[0], z: spot.at[1], rotation: 0, elevation: 0, params: {}, finishes: {} };
    return [{ element, spot, solids: [{ shape: rectangle(spot, -half, half, -long, long), low: Math.min(from[1], to[1]) - half, high: Math.max(from[1], to[1]) + above }], base: null }];
  };
  if ("start" in light) {
    const { start, end, normal, slotId } = light;
    const below = Math.min(...[start, end].map(([x, y, z]) => ceilingHeightAt(room, x, z) - y));
    // One on cables has them above it, all the way to the ceiling.
    if (normal[1] < -0.7) return slotId || below < TOUCHING ? [] : around(start, end, AROUND.run, below);
    return slotId ? [] : around(start, end, AROUND.run);
  }
  const [x, y, z] = light.position;
  if (light.mount === "pendant") return around([x, y - light.drop, z], light.position, AROUND.pendant, 0);
  return light.normal[1] < -0.7 ? [] : around(light.position, light.position, AROUND.wall);
}
