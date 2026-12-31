/** Edits to a studio document. Every function returns a new document and leaves the old one alone. */
import { inColor } from "../catalog/colors";
import { tiltLimit, type Catalog, type LightFamily, type LightOption } from "../catalog/types";
import { needsFlip } from "../light/aiming";
import { ceilingHeightAt, roomTop, wallLength } from "../scene/frames";
import type { LightSlot } from "../scene/types";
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

export function mountFor(option: LightOption): FixtureMount {
  switch (option.form) {
    case "pendant-cone":
    case "pendant-globe":
      return "pendant";
    case "sconce":
    case "picture":
    case "step":
      return "wall";
    case "table-lamp":
    case "floor-lamp":
      return "floor";
    default:
      return "ceiling";
  }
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
      drop: item.drop ?? (item.mount === "pendant" ? 0.9 : 0),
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

/** Copies a fixture or element beside the original; linear runs on it are not copied. */
export function duplicateSelection(document: StudioDocument, selection: Selection): { document: StudioDocument; selection: Selection } {
  if (selection?.kind === "fixture") {
    const source = document.fixtures.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const { room } = document;
    const alongX = Math.abs(source.normal[0]) < 0.7;
    const x = alongX ? beside(source.position[0], COPY_STEP, room.width / 2 - 0.05) : source.position[0];
    const z = alongX ? source.position[2] : beside(source.position[2], COPY_STEP, room.depth / 2 - 0.05);
    const hangs = source.mount === "ceiling" || source.mount === "pendant";
    const copy: Fixture = {
      ...source,
      id: newId("f"),
      tag: nextTag(document, "D"),
      position: [x, hangs ? ceilingHeightAt(room, x, z) : source.position[1], z],
    };
    return { document: { ...document, fixtures: [...document.fixtures, copy] }, selection: { kind: "fixture", id: copy.id } };
  }
  if (selection?.kind === "element") {
    const source = document.elements.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const { room } = document;
    const place = source.wall
      ? { along: beside(source.along, COPY_STEP, wallLength(room, source.wall) / 2 - 0.1) }
      : { x: beside(source.x, COPY_STEP, room.width / 2 - 0.1) };
    const added = addElement(document, { ...source, ...place });
    return { document: added.document, selection: { kind: "element", id: added.id } };
  }
  return { document, selection };
}

/** Closer to a wall or ceiling than this counts as mounted on it. */
const TOUCHING = 0.05;

/** Changes the room. What hangs on a wall or the ceiling moves with it, and everything stays inside. */
export function updateRoom(document: StudioDocument, patch: Partial<Room>): StudioDocument {
  const before = document.room;
  const room = { ...before, ...patch };
  const hw = room.width / 2;
  const hd = room.depth / 2;
  const wider = hw - before.width / 2;
  const deeper = hd - before.depth / 2;
  const hold = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
  return {
    ...document,
    room,
    fixtures: document.fixtures.map((fixture) => {
      const [x, y, z] = fixture.position;
      if (fixture.mount === "ceiling" || fixture.mount === "pendant") {
        const nx = hold(x, hw - 0.05);
        const nz = hold(z, hd - 0.05);
        return { ...fixture, position: [nx, ceilingHeightAt(room, nx, nz), nz] };
      }
      if (fixture.mount === "wall") {
        const [a, , c] = fixture.normal;
        return {
          ...fixture,
          // Lights on a mirror or a chimney breast keep their distance from the wall behind it.
          position: [
            Math.abs(a) > 0.7 ? x - Math.sign(a) * wider : hold(x, hw - 0.05),
            Math.min(y, room.height - 0.1),
            Math.abs(c) > 0.7 ? z - Math.sign(c) * deeper : hold(z, hd - 0.05),
          ],
        };
      }
      return { ...fixture, position: [hold(x, hw - 0.1), y, hold(z, hd - 0.1)] };
    }),
    elements: document.elements.map((element) => {
      if (element.wall) return { ...element, along: hold(element.along, wallLength(room, element.wall) / 2) };
      return { ...element, x: hold(element.x, hw), z: hold(element.z, hd) };
    }),
    // Runs in millwork follow it by themselves. A flat ceiling has nowhere to hide them.
    runs: document.runs
      .filter((run) => room.ceiling.type !== "flat" || !run.slotId?.startsWith("room/"))
      .map((run) => (run.slotId ? run : { ...run, ...moveLooseRun(run, before, room) })),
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
  const onCeiling = normal[1] < -0.7 && ends.every((point) => Math.abs(ceilingHeightAt(before, point[0], point[2]) - point[1]) < TOUCHING);
  const top = roomTop(room);
  moved.forEach((point) => (point[1] = onCeiling ? ceilingHeightAt(room, point[0], point[2]) : Math.min(top, point[1])));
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

/** Swaps the product everywhere it is used, keeping positions, aim and zones. */
export function replaceProduct(document: StudioDocument, ids: string[], product: ProductChoice, catalog: Catalog): StudioDocument {
  const wanted = new Set(ids);
  const family = catalog.get(product.familyId);
  const option = family?.options.find((item) => item.id === product.optionId) ?? family?.options[0];
  const limit = family && option ? tiltLimit({ family, option }).degrees : 90;
  return {
    ...document,
    fixtures: document.fixtures.map((item) =>
      wanted.has(item.id)
        ? { ...item, product, tilt: Math.min(item.tilt, limit) }
        : item,
    ),
    runs: document.runs.map((item) => (wanted.has(item.id) ? { ...item, product } : item)),
  };
}

export const WALL_LABELS: Record<WallId, string> = { north: "North wall", east: "East wall", south: "South wall", west: "West wall" };
