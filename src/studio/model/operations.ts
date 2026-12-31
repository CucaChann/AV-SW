/** Edits to a studio document. Every function returns a new document and leaves the old one alone. */
import { inColor } from "../catalog/colors";
import { tiltLimit, washTilt, type Catalog, type LightFamily, type LightOption } from "../catalog/types";
import { needsFlip } from "../light/aiming";
import { cross, normalize } from "../light/lights";
import { ceilingHeightAt, elementFrame, roomTop } from "../scene/frames";
import type { LightSlot } from "../scene/types";
import { holdPiece, mountAccepts, mountFor, onCeiling, pieceRange, slideRun, slideTo, TOUCHING } from "./placement";
import { follow, groundUnder, holderFinder, loadOf, OFF_FLOOR, type Load } from "./standing";
import type {
  ControlType,
  Element,
  Fixture,
  FixtureMount,
  LightingScene,
  LinearRun,
  LoadedIes,
  Moment,
  ProductChoice,
  Room,
  Selection,
  StudioDocument,
  Vec3,
  WallId,
  Zone,
  ZoneSetting,
} from "./types";

export { mountFor } from "./placement";

let counter = 0;

/** Short unique id; the counter keeps ids made in the same millisecond apart. */
export function newId(prefix: string) {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

/** Next free mark: D1, D2... for fixtures, L1, L2... for linear runs. */
export function nextTag(document: StudioDocument, prefix: "D" | "L") {
  const items: Array<{ tag: string }> = prefix === "D" ? document.fixtures : document.runs;
  let highest = 0;
  for (const { tag } of items) {
    const match = new RegExp(`^${prefix}(\\d+)$`).exec(tag);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}${highest + 1}`;
}

/** First choice of options for a product: middle beam, 3000 K when offered. */
export function defaultChoice(family: LightFamily, option: LightOption = family.options[0]): ProductChoice {
  const cctK = family.cctOptions.includes(3000)
    ? 3000
    : family.cctOptions.length > 0
      ? family.cctOptions[Math.floor((family.cctOptions.length - 1) / 2)]
      : 3000;
  const choice: ProductChoice = {
    familyId: family.id,
    optionId: option.id,
    cctK,
    // Trims usually match a white ceiling; everything else starts with the maker's first finish.
    finish: (family.group === "Recessed" && family.finishes.find((finish) => /^white\b/i.test(finish))) || (family.finishes[0] ?? ""),
    ...(family.review === "generic"
      ? {
          generic: {
            beamDeg: option.beamDeg ?? 120,
            lumens: option.lumens ?? option.lumensPerFt ?? 0,
            watts: option.watts ?? option.wattsPerFt ?? 0,
          },
        }
      : {}),
  };
  return inColor(family, choice, cctK);
}

export type NewFixture = {
  product: ProductChoice;
  mount: FixtureMount;
  position: Vec3;
  normal: Vec3;
  tilt?: number;
  heading?: number;
  drop?: number;
  zoneId?: string;
};

/** Metres between the ceiling and a light, until someone says otherwise. */
const usualDrop = (mount: FixtureMount) => (mount === "pendant" ? 0.9 : 0);

export function addFixtures(document: StudioDocument, items: NewFixture[]): { document: StudioDocument; ids: string[] } {
  let next = document;
  const ids: string[] = [];
  for (const item of items) {
    const fixture: Fixture = {
      id: newId("f"),
      tag: nextTag(next, "D"),
      product: item.product,
      mount: item.mount,
      position: item.position,
      normal: item.normal,
      tilt: item.tilt ?? 0,
      heading: item.heading ?? 0,
      drop: item.drop ?? usualDrop(item.mount),
      zoneId: item.zoneId ?? next.zones[0].id,
      notes: "",
    };
    ids.push(fixture.id);
    next = { ...next, fixtures: [...next.fixtures, fixture] };
  }
  return { document: next, ids };
}

export function updateFixture(document: StudioDocument, id: string, patch: Partial<Omit<Fixture, "id">>): StudioDocument {
  return { ...document, fixtures: document.fixtures.map((item) => (item.id === id ? { ...item, ...patch } : item)) };
}

export function addRun(
  document: StudioDocument,
  item: { product: ProductChoice; slot?: LightSlot; start?: Vec3; end?: Vec3; normal?: Vec3; zoneId?: string },
): { document: StudioDocument; id: string } {
  const start = item.slot?.start ?? item.start ?? [0, 0, 0];
  const end = item.slot?.end ?? item.end ?? [1, 0, 0];
  const normal = item.slot?.normal ?? item.normal ?? [0, -1, 0];
  const run: LinearRun = {
    id: newId("r"),
    tag: nextTag(document, "L"),
    product: item.product,
    slotId: item.slot?.id ?? null,
    start,
    end,
    normal,
    roll: 0,
    ...(needsFlip(document.room, start, end, normal) ? { flip: true } : {}),
    led: "full",
    ledLength: null,
    zoneId: item.zoneId ?? document.zones[0].id,
    notes: "",
  };
  return { document: { ...document, runs: [...document.runs, run] }, id: run.id };
}

export function updateRun(document: StudioDocument, id: string, patch: Partial<Omit<LinearRun, "id">>): StudioDocument {
  return { ...document, runs: document.runs.map((item) => (item.id === id ? { ...item, ...patch } : item)) };
}

export function addElement(document: StudioDocument, element: Omit<Element, "id">): { document: StudioDocument; id: string } {
  const id = newId("e");
  return { document: { ...document, elements: [...document.elements, { ...element, id }] }, id };
}

export function updateElement(document: StudioDocument, id: string, patch: Partial<Omit<Element, "id">>): StudioDocument {
  return { ...document, elements: document.elements.map((item) => (item.id === id ? { ...item, ...patch } : item)) };
}

/**
 * Changes a piece, and when that moves or turns it, takes along what stands or
 * hangs on it. A drag hands over the load it started with, so that nothing is
 * picked up or left behind on the way.
 */
export function moveElement(document: StudioDocument, id: string, patch: Partial<Omit<Element, "id">>, load?: Load): StudioDocument {
  const piece = document.elements.find((item) => item.id === id);
  if (!piece) return document;
  const changed = updateElement(document, id, patch);
  const from = elementFrame(document.room, load?.piece ?? piece);
  const to = elementFrame(document.room, { ...piece, ...patch });
  if (!load && JSON.stringify(from) === JSON.stringify(to)) return changed;
  const { fixtures, elements, runs } = load ?? loadOf(document, piece);
  const along = follow(from, to);
  const take = <T extends { id: string }>(items: T[], riders: T[], place: (rider: T) => Partial<T>) => {
    const placed = new Map(riders.map((rider) => [rider.id, place(rider)]));
    return items.map((item) => (placed.has(item.id) ? { ...item, ...placed.get(item.id) } : item));
  };
  return {
    ...changed,
    fixtures: take(document.fixtures, fixtures, along.fixture),
    elements: take(changed.elements, elements, along.element),
    runs: take(document.runs, runs, along.run),
  };
}

/**
 * Stands everything on the floor on top of the rugs that are there now, together
 * with what is on it. Needed after any change: rugs come, go and move too.
 */
export function standOnRugs(document: StudioDocument): StudioDocument {
  const { room } = document;
  const onFloor = (item: Element | Fixture) =>
    "mount" in item ? item.mount === "floor" && item.position[1] <= OFF_FLOOR : !item.wall && item.elevation <= OFF_FLOOR;
  const differs = (now: number, wanted: number) => Math.abs(now - wanted) > 1e-4;
  let next = document;
  const place = (piece: Element, rugs: Element[]) => {
    const ground = groundUnder(room, rugs, piece);
    if (differs(piece.elevation, ground)) next = moveElement(next, piece.id, { elevation: ground });
    return { ...piece, elevation: ground };
  };
  const covers = ({ params }: Element) => (params.width ?? 0) * (params.depth ?? 0);
  // A small rug can lie on a large one.
  const rugs: Element[] = [];
  for (const rug of document.elements.filter((item) => item.kind === "rug" && onFloor(item)).sort((a, b) => covers(b) - covers(a))) rugs.push(place(rug, rugs));
  for (const piece of document.elements) if (piece.kind !== "rug" && onFloor(piece)) place(piece, rugs);
  for (const lamp of document.fixtures) {
    const ground = onFloor(lamp) ? groundUnder(room, rugs, lamp) : 0;
    if (onFloor(lamp) && differs(lamp.position[1], ground)) next = updateFixture(next, lamp.id, { position: [lamp.position[0], ground, lamp.position[2]] });
  }
  return next;
}

/** Puts a piece on another wall, as far from the middle as it was or as far as it fits. */
export function moveToWall(document: StudioDocument, id: string, wall: WallId): StudioDocument {
  const piece = document.elements.find((item) => item.id === id);
  return piece ? moveElement(document, id, holdPiece(document.room, { ...piece, wall })) : document;
}

/** Removes the selected thing. Linear runs mounted on a removed element go with it. */
export function removeSelection(document: StudioDocument, selection: Selection): StudioDocument {
  if (!selection) return document;
  switch (selection.kind) {
    case "fixture":
      return { ...document, fixtures: document.fixtures.filter((item) => item.id !== selection.id) };
    case "run":
      return { ...document, runs: document.runs.filter((item) => item.id !== selection.id) };
    case "element":
      return {
        ...document,
        elements: document.elements.filter((item) => item.id !== selection.id),
        runs: document.runs.filter((item) => !item.slotId?.startsWith(`${selection.id}/`)),
      };
    case "surface":
      return document;
  }
}

/** Two feet. */
const COPY_STEP = 0.6096;

/** One step to the side, or to the other side where the room ends. */
const beside = (value: number, step: number, limit: number) => (value + step <= limit ? value + step : value - step);

/** Copies a light or element beside the original. Linear light on an edge isn't copied: the edge takes one, and sets its length. */
export function duplicateSelection(document: StudioDocument, selection: Selection): { document: StudioDocument; selection: Selection } {
  if (selection?.kind === "fixture") {
    const source = document.fixtures.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const { room } = document;
    const alongX = Math.abs(source.normal[0]) < 0.7;
    const x = alongX ? beside(source.position[0], COPY_STEP, room.width / 2 - 0.05) : source.position[0];
    const z = alongX ? source.position[2] : beside(source.position[2], COPY_STEP, room.depth / 2 - 0.05);
    const copy: Fixture = { ...source, id: newId("f"), tag: nextTag(document, "D"), position: slideTo(room, source, x, z) };
    return { document: { ...document, fixtures: [...document.fixtures, copy] }, selection: { kind: "fixture", id: copy.id } };
  }
  if (selection?.kind === "element") {
    const source = document.elements.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const range = pieceRange(document.room, source);
    const place = source.wall ? { along: beside(source.along, COPY_STEP, range.along) } : { x: beside(source.x, COPY_STEP, range.x) };
    const added = addElement(document, { ...source, ...place });
    return { document: added.document, selection: { kind: "element", id: added.id } };
  }
  if (selection?.kind === "run") {
    const source = document.runs.find((item) => item.id === selection.id);
    if (!source || source.slotId) return { document, selection };
    const { start, end, normal } = source;
    const across = cross(normalize(normal), normalize([end[0] - start[0], end[1] - start[1], end[2] - start[2]]));
    const aside = (step: number) => slideRun(document.room, source, [across[0] * step, across[1] * step, across[2] * step]);
    const away = (place: { start: Vec3 }) => Math.hypot(place.start[0] - start[0], place.start[1] - start[1], place.start[2] - start[2]);
    const [one, other] = [aside(COPY_STEP), aside(-COPY_STEP)];
    // To the other side where a wall is in the way.
    const copy: LinearRun = { ...source, id: newId("r"), tag: nextTag(document, "L"), ...(away(other) > away(one) + 1e-6 ? other : one) };
    return { document: { ...document, runs: [...document.runs, copy] }, selection: { kind: "run", id: copy.id } };
  }
  return { document, selection };
}

/**
 * Changes the room. What hangs on a wall or the ceiling moves with it, what
 * stands on a piece goes where the piece goes, and everything stays inside.
 */
export function updateRoom(document: StudioDocument, patch: Partial<Room>): StudioDocument {
  const before = document.room;
  const room = { ...before, ...patch };
  const shape = ({ width, depth, height, ceiling }: Room) => JSON.stringify([width, depth, height, ceiling]);
  // Paint and baseboards are no reason to touch anything.
  if (shape(room) === shape(before)) return { ...document, room };
  const hw = room.width / 2;
  const hd = room.depth / 2;
  const wider = hw - before.width / 2;
  const deeper = hd - before.depth / 2;
  const hold = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));

  const holderOf = holderFinder(document);
  const places = new Map<Element, Element>();
  const place = (element: Element): Element => {
    const known = places.get(element);
    if (known) return known;
    const holder = holderOf(element);
    const next = holdPiece(room, holder ? { ...element, ...onto(holder).element(element) } : element);
    places.set(element, next);
    return next;
  };
  const onto = (holder: Element) => follow(elementFrame(before, holder), elementFrame(room, place(holder)));

  return {
    ...document,
    room,
    fixtures: document.fixtures.map((fixture) => {
      const holder = holderOf(fixture);
      const moved = holder ? { ...fixture, ...onto(holder).fixture(fixture) } : fixture;
      const [x, y, z] = moved.position;
      if (fixture.mount === "ceiling" || fixture.mount === "pendant") {
        const nx = hold(x, hw - 0.05);
        const nz = hold(z, hd - 0.05);
        const top = ceilingHeightAt(room, nx, nz);
        // One under a cabinet or a shelf stays at that height.
        return { ...moved, position: [nx, onCeiling(before, fixture.position) ? top : Math.min(y, top), nz] };
      }
      if (fixture.mount === "wall") {
        const [a, , c] = moved.normal;
        // Lights on a mirror or a chimney breast keep their distance from the wall behind it.
        const [toX, toZ] = holder ? [0, 0] : [Math.sign(a) * wider, Math.sign(c) * deeper];
        return {
          ...moved,
          position: [
            Math.abs(a) > 0.7 ? x - toX : hold(x, hw - 0.05),
            Math.min(y, room.height - 0.1),
            Math.abs(c) > 0.7 ? z - toZ : hold(z, hd - 0.05),
          ],
        };
      }
      return { ...moved, position: [hold(x, hw - 0.1), y, hold(z, hd - 0.1)] };
    }),
    elements: document.elements.map(place),
    // Runs in millwork follow it by themselves. A flat ceiling has nowhere to hide them.
    runs: document.runs
      .filter((run) => room.ceiling.type !== "flat" || !run.slotId?.startsWith("room/"))
      .map((run) => {
        if (run.slotId) return run;
        const holder = holderOf(run);
        const moved = holder ? { ...run, ...onto(holder).run(run) } : run;
        return { ...moved, ...moveLooseRun(moved, holder ? room : before, room) };
      }),
  };
}

/**
 * Writes down where each mounted run is now. Call before changing the millwork
 * under it: when its edge goes, the run stays in that place.
 */
export function anchorRuns(document: StudioDocument, slots: readonly LightSlot[]): StudioDocument {
  let moved = false;
  const runs = document.runs.map((run) => {
    const slot = run.slotId ? slots.find((item) => item.id === run.slotId) : undefined;
    if (!slot || (same(slot.start, run.start) && same(slot.end, run.end) && same(slot.normal, run.normal))) return run;
    moved = true;
    return { ...run, start: slot.start, end: slot.end, normal: slot.normal };
  });
  return moved ? { ...document, runs } : document;
}

const same = (a: Vec3, b: Vec3) => a.every((value, i) => Math.abs(value - b[i]) < 1e-6);

/** Slides a run along with the wall or ceiling it is on, then in from the walls; shortens it when it no longer fits. */
function moveLooseRun({ start, end, normal }: LinearRun, before: Room, room: Room): { start: Vec3; end: Vec3 } {
  const ends = [start, end];
  const half = (of: Room, axis: 0 | 2) => (axis === 0 ? of.width : of.depth) / 2;
  const moved = ends.map((point): Vec3 => [...point]);
  for (const axis of [0, 2] as const) {
    const limit = half(room, axis);
    const onWall = Math.abs(normal[axis]) > 0.7 && ends.every((point) => half(before, axis) - Math.abs(point[axis]) < TOUCHING);
    const values = ends.map((point) => point[axis] + (onWall ? Math.sign(point[axis]) * (limit - half(before, axis)) : 0));
    const least = Math.min(...values);
    const most = Math.max(...values);
    const shift = most > limit ? limit - most : least < -limit ? -limit - least : 0;
    values.forEach((value, i) => (moved[i][axis] = Math.min(limit, Math.max(-limit, value + shift))));
  }
  // The channel hangs from the ceiling by its own height.
  const gaps = ends.map((point) => ceilingHeightAt(before, point[0], point[2]) - point[1]);
  const onCeiling = normal[1] < -0.7 && gaps.every((gap) => Math.abs(gap) < TOUCHING);
  const top = roomTop(room);
  moved.forEach((point, i) => (point[1] = onCeiling ? ceilingHeightAt(room, point[0], point[2]) - gaps[i] : Math.min(top, point[1])));
  return { start: moved[0], end: moved[1] };
}

/** New zone. It joins each scene at the brightest level already used there, so a late-night scene stays dim. */
export function addZone(document: StudioDocument, name: string, control: ControlType = "phase"): { document: StudioDocument; id: string } {
  const zone: Zone = { id: newId("z"), name, control };
  const levelIn = (scene: LightingScene) => {
    const brightest = Object.values(scene.zones).reduce((most, { level }) => Math.max(most, level), 0);
    // In a dark scene a new light would seem broken, so the one on screen turns it on.
    return brightest > 0 ? brightest : scene.id === document.activeSceneId ? 1 : 0;
  };
  return {
    document: {
      ...document,
      zones: [...document.zones, zone],
      scenes: document.scenes.map((scene) => ({ ...scene, zones: { ...scene.zones, [zone.id]: { level: levelIn(scene), cctK: null, color: null } } })),
    },
    id: zone.id,
  };
}

export function updateZone(document: StudioDocument, id: string, patch: Partial<Omit<Zone, "id">>): StudioDocument {
  return { ...document, zones: document.zones.map((zone) => (zone.id === id ? { ...zone, ...patch } : zone)) };
}

/** Removes a zone and moves what was on it to the first remaining zone. */
export function removeZone(document: StudioDocument, id: string): StudioDocument {
  const zones = document.zones.filter((zone) => zone.id !== id);
  if (zones.length === 0 || zones.length === document.zones.length) return document;
  const move = <T extends { zoneId: string }>(item: T): T => (item.zoneId === id ? { ...item, zoneId: zones[0].id } : item);
  return {
    ...document,
    zones,
    fixtures: document.fixtures.map(move),
    runs: document.runs.map(move),
    scenes: document.scenes.map((scene) => {
      const { [id]: _removed, ...rest } = scene.zones;
      return { ...scene, zones: rest };
    }),
  };
}

export function setZoneInScene(document: StudioDocument, sceneId: string, zoneId: string, patch: Partial<ZoneSetting>): StudioDocument {
  return {
    ...document,
    scenes: document.scenes.map((scene) => {
      if (scene.id !== sceneId) return scene;
      const current = scene.zones[zoneId] ?? { level: 0, cctK: null, color: null };
      return { ...scene, zones: { ...scene.zones, [zoneId]: { ...current, ...patch } } };
    }),
  };
}

/** New scene, starting as a copy of the one on screen. */
export function addScene(document: StudioDocument, name: string): StudioDocument {
  const active = activeScene(document);
  const scene: LightingScene = { ...structuredClone(active), id: newId("s"), name };
  return { ...document, scenes: [...document.scenes, scene], activeSceneId: scene.id };
}

export function removeScene(document: StudioDocument, id: string): StudioDocument {
  const scenes = document.scenes.filter((scene) => scene.id !== id);
  if (scenes.length === 0) return document;
  return { ...document, scenes, activeSceneId: document.activeSceneId === id ? scenes[0].id : document.activeSceneId };
}

/** Gives a scene its own time and sky, or with null makes it follow the room's again. */
export function setSceneOutdoors(document: StudioDocument, sceneId: string, outdoors: Moment | null): StudioDocument {
  return {
    ...document,
    scenes: document.scenes.map((scene) => {
      if (scene.id !== sceneId) return scene;
      const { outdoors: _, ...rest } = scene;
      return outdoors ? { ...rest, outdoors } : rest;
    }),
  };
}

/** The same room at another time or under another sky, for the scene that is on. */
export function atMoment(document: StudioDocument, change: Partial<Moment>): StudioDocument {
  const scene = activeScene(document);
  if (scene.outdoors) return setSceneOutdoors(document, scene.id, { ...scene.outdoors, ...change });
  return { ...document, view: { ...document.view, outdoors: { ...document.view.outdoors, ...change } } };
}

export function activeScene(document: StudioDocument) {
  return document.scenes.find((scene) => scene.id === document.activeSceneId) ?? document.scenes[0];
}

export function addIes(document: StudioDocument, file: Omit<LoadedIes, "id">): { document: StudioDocument; id: string } {
  const existing = document.ies.find((item) => item.text === file.text);
  if (existing) return { document, id: existing.id };
  const id = newId("ies");
  return { document: { ...document, ies: [...document.ies, { ...file, id }] }, id };
}

/** Gives lights the beam measured in a maker's IES file. */
export function applyIes(document: StudioDocument, ids: string[], file: Omit<LoadedIes, "id">): StudioDocument {
  const added = addIes(document, file);
  const wanted = new Set(ids);
  const measured = <T extends Fixture | LinearRun>(item: T): T => (wanted.has(item.id) ? { ...item, product: { ...item.product, iesId: added.id } } : item);
  return { ...added.document, fixtures: added.document.fixtures.map(measured), runs: added.document.runs.map(measured) };
}

/** Drops loaded IES files nothing uses any more, so saved rooms stay small. */
export function pruneIes(document: StudioDocument): StudioDocument {
  const used = new Set([...document.fixtures, ...document.runs].map((item) => item.product.iesId).filter(Boolean));
  const ies = document.ies.filter((file) => used.has(file.id));
  return ies.length === document.ies.length ? document : { ...document, ies };
}

function versionOf(catalog: Catalog, { familyId, optionId }: ProductChoice) {
  const family = catalog.get(familyId);
  const option = family?.options.find((item) => item.id === optionId) ?? family?.options[0];
  return family && option ? { family, option } : null;
}

/** How a light would be mounted as this product, or null when that can't go where the light is: a table lamp on the ceiling. */
function mountAs(item: Fixture, product: ProductChoice, catalog: Catalog): FixtureMount | null {
  const next = versionOf(catalog, product);
  const mount = next ? mountFor(next.option) : item.mount;
  if (mountAccepts(mount, item.normal)) return mount;
  // Older rooms can have a lamp on the ceiling. It still takes another finish.
  const now = versionOf(catalog, item.product);
  return now && mountFor(now.option) === mount ? item.mount : null;
}

/** How far a light tilts as this product. A wall-wash lens throws to the side by itself, so it doesn't keep the tilt of a spot. */
function tiltAs(item: Fixture, product: ProductChoice, catalog: Catalog) {
  const next = versionOf(catalog, product);
  if (!next) return item.tilt;
  const washes = (version: typeof next | null) => version?.option.distribution === "wall-wash";
  return washes(next) && !washes(versionOf(catalog, item.product)) ? washTilt(next) : Math.min(item.tilt, tiltLimit(next).degrees);
}

/** Whether a light can become this product in the place where it is. */
export const canReplace = (item: Fixture | LinearRun, product: ProductChoice, catalog: Catalog) =>
  "slotId" in item || mountAs(item, product, catalog) !== null;

/**
 * Swaps the product of the chosen lights, keeping positions, aim and zones. A
 * light whose place doesn't suit the new product stays as it is. A function
 * gives each light a product of its own, made from the one it has.
 */
export function replaceProduct(document: StudioDocument, ids: string[], product: ProductChoice | ((own: ProductChoice) => ProductChoice), catalog: Catalog): StudioDocument {
  const wanted = new Map<string, ProductChoice>();
  for (const item of [...document.fixtures, ...document.runs]) {
    if (!ids.includes(item.id)) continue;
    const next = typeof product === "function" ? product(item.product) : product;
    if (canReplace(item, next, catalog)) wanted.set(item.id, next);
  }
  if (wanted.size === 0) return document;
  return {
    ...document,
    fixtures: document.fixtures.map((item) => {
      const next = wanted.get(item.id);
      if (!next) return item;
      const mount = mountAs(item, next, catalog) ?? item.mount;
      return { ...item, product: next, mount, drop: mount === item.mount ? item.drop : usualDrop(mount), tilt: tiltAs(item, next, catalog) };
    }),
    runs: document.runs.map((item) => {
      const next = wanted.get(item.id);
      return next ? { ...item, product: next } : item;
    }),
  };
}

export const WALL_LABELS: Record<WallId, string> = { north: "North wall", east: "East wall", south: "South wall", west: "West wall" };
