/** Edits to a studio document. Every function returns a new document and leaves the old one alone. */
import { extentOf, lineOf, reachOf } from "../catalog/bodies";
import { inColor } from "../catalog/colors";
import { isHangingLine } from "../catalog/forms";
import { firstHolder } from "../catalog/lamps";
import { chosenVersion } from "../catalog/resolve";
import { tiltLimit, washTilt, type Catalog, type LightFamily, type LightOption } from "../catalog/types";
import { needsFlip } from "../light/aiming";
import { cross, normalize } from "../light/lights";
import { distance } from "../plan/geometry";
import type { Point } from "../plan/types";
import { ceilingHeightAt, elementFrame } from "../scene/frames";
import type { LightSlot } from "../scene/types";
import { atHeight, hangLine, moveLine, settleLine } from "./hanging";
import { newId } from "./ids";
import { CHANNEL_LIFT, dropRange, firstDrop, fitAt, holdPiece, mountAccepts, mountFor, movedTo, onCeiling, pieceRange, slideRun } from "./placement";
import { follow, groundUnder, holderFinder, loadOf, ridersOf, standsOnFloor, type Load } from "./standing";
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
import { holdInside, ring } from "./within";

export { mountFor } from "./placement";
export { newId };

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
    ...firstHolder(family, option),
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
  inFloor?: boolean;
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
      ...(item.inFloor ? { inFloor: true } : {}),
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

/** Things in their new places. */
function take<T extends { id: string }>(items: T[], riders: T[], place: (rider: T) => Partial<T>): T[] {
  const placed = new Map(riders.map((rider) => [rider.id, place(rider)]));
  return items.map((item) => (placed.has(item.id) ? { ...item, ...placed.get(item.id) } : item));
}

/**
 * Changes a piece, and when that moves or turns it or gives it another size, takes
 * along what stands or hangs on it. A drag hands over the load it started with, so
 * that nothing is picked up or left behind on the way.
 */
export function moveElement(document: StudioDocument, id: string, patch: Partial<Omit<Element, "id">>, load?: Load): StudioDocument {
  const { room } = document;
  const piece = document.elements.find((item) => item.id === id);
  if (!piece) return document;
  const changed = updateElement(document, id, patch);
  const next = { ...piece, ...patch };
  if (!load && JSON.stringify(next.params) !== JSON.stringify(piece.params)) return reshape(document, piece, next);
  const was = load?.piece ?? piece;
  if (!load && JSON.stringify(elementFrame(room, was)) === JSON.stringify(elementFrame(room, next))) return changed;
  const { fixtures, elements, runs } = load ?? loadOf(document, piece);
  const along = follow(room, was, room, next);
  return {
    ...changed,
    fixtures: take(document.fixtures, fixtures, along.fixture),
    elements: take(changed.elements, elements, along.element),
    runs: take(document.runs, runs, along.run),
  };
}

/** Gives a piece another size or shape. What is on it keeps its place on it, together with what stands on that in turn. */
function reshape(document: StudioDocument, piece: Element, next: Element): StudioDocument {
  const { room } = document;
  const { fixtures, elements, runs } = ridersOf(document, piece);
  const along = follow(room, piece, room, next);
  const loads = elements.map((rider) => loadOf(document, rider));
  const carried = loads.reduce((doc, load) => moveElement(doc, load.piece.id, along.element(load.piece), load), updateElement(document, piece.id, next));
  return { ...carried, fixtures: take(carried.fixtures, fixtures, along.fixture), runs: take(carried.runs, runs, along.run) };
}

/**
 * Stands everything on the floor on top of the rugs that are there now, together
 * with what is on it. Needed after any change: rugs come, go and move too.
 */
export function standOnRugs(document: StudioDocument): StudioDocument {
  const { room } = document;
  const onFloor = standsOnFloor;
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

/** Removes the selected thing. What stands or hangs on a removed element goes with it, and so does the light in its edges. */
export function removeSelection(document: StudioDocument, selection: Selection): StudioDocument {
  if (!selection) return document;
  switch (selection.kind) {
    case "fixture":
      return { ...document, fixtures: document.fixtures.filter((item) => item.id !== selection.id) };
    case "run":
      return { ...document, runs: document.runs.filter((item) => item.id !== selection.id) };
    case "element": {
      const piece = document.elements.find((item) => item.id === selection.id);
      if (!piece) return document;
      const { elements, fixtures, runs } = loadOf(document, piece);
      const gone = new Set([piece, ...elements, ...fixtures, ...runs].map(({ id }) => id));
      return {
        ...document,
        elements: document.elements.filter(({ id }) => !gone.has(id)),
        fixtures: document.fixtures.filter(({ id }) => !gone.has(id)),
        runs: document.runs.filter(({ id, slotId }) => !gone.has(id) && !(slotId && gone.has(slotId.split("/")[0]))),
      };
    }
    case "surface":
      return document;
  }
}

/** Two feet. */
const COPY_STEP = 0.6096;

/** Copies a light or element beside the original. Linear light on an edge isn't copied: the edge takes one, and sets its length. */
export function duplicateSelection(document: StudioDocument, selection: Selection, catalog?: Catalog): { document: StudioDocument; selection: Selection } {
  const { room } = document;
  if (selection?.kind === "fixture") {
    const source = document.fixtures.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const [x, , z] = source.position;
    // Along its wall, or to the east.
    const [nx, , nz] = source.normal;
    const along: Point = Math.abs(source.normal[1]) > 0.7 ? [1, 0] : Math.abs(nz) > Math.abs(nx) ? [Math.abs(nz), -nx * Math.sign(nz)] : [-nz * Math.sign(nx), Math.abs(nx)];
    const look = catalog && chosenVersion(catalog, source.product);
    const reach = look ? reachOf(look) : 0;
    const step = Math.max(COPY_STEP, reach * 2 + 0.1);
    const beside = (step: number): Point => [x + along[0] * step, z + along[1] * step];
    const free = (to: Point) => distance(holdInside(room, to, ring(Math.max(0.05, reach)), [x, z]), to) < 1e-6;
    // To the other side where the room ends.
    const to = free(beside(step)) ? beside(step) : beside(-step);
    const copy: Fixture = { ...source, id: newId("f"), tag: nextTag(document, "D"), ...movedTo(document, source, fitAt(room, source, ...to, look), look) };
    return { document: { ...document, fixtures: [...document.fixtures, copy] }, selection: { kind: "fixture", id: copy.id } };
  }
  if (selection?.kind === "element") {
    const source = document.elements.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const range = pieceRange(room, source);
    const beside = (value: number, limit: number) => (value + COPY_STEP <= limit ? value + COPY_STEP : value - COPY_STEP);
    const place = source.wall ? { along: beside(source.along, range.along) } : { x: beside(source.x, range.x[1]) };
    const copy = { ...source, ...place };
    // On the ceiling there can be a step in the way.
    const added = addElement(document, source.ceiling ? holdPiece(room, copy) : copy);
    return { document: added.document, selection: { kind: "element", id: added.id } };
  }
  if (selection?.kind === "run") {
    const source = document.runs.find((item) => item.id === selection.id);
    if (!source || source.slotId) return { document, selection };
    const { start, end, normal } = source;
    const across = cross(normalize(normal), normalize([end[0] - start[0], end[1] - start[1], end[2] - start[2]]));
    const look = catalog && chosenVersion(catalog, source.product);
    const aside = (step: number) => {
      const delta: Vec3 = [across[0] * step, across[1] * step, across[2] * step];
      return look && isHangingLine(look.option) ? moveLine(document, source, delta, look).line : slideRun(room, source, delta);
    };
    const away = (place: { start: Vec3 }) => Math.hypot(place.start[0] - start[0], place.start[1] - start[1], place.start[2] - start[2]);
    const [one, other] = [aside(COPY_STEP), aside(-COPY_STEP)];
    // To the other side where a wall is in the way.
    const copy: LinearRun = { ...source, id: newId("r"), tag: nextTag(document, "L"), ...(away(other) > away(one) + 1e-6 ? other : one) };
    return { document: { ...document, runs: [...document.runs, copy] }, selection: { kind: "run", id: copy.id } };
  }
  return { document, selection };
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

/** New zone. It joins each scene at the brightest level already used there, so a late-night scene stays dim. */
export function addZone(document: StudioDocument, name: string, control: ControlType = "phase", roomId?: string): { document: StudioDocument; id: string } {
  const zone: Zone = { id: newId("z"), name, control, ...(roomId ? { roomId } : {}) };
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

/** Where the lights of a zone go when it is removed: to the first other zone of its room, else to the first of all. */
export function zoneInstead({ zones }: Pick<StudioDocument, "zones">, id: string): Zone | undefined {
  const own = zones.find((zone) => zone.id === id);
  const others = zones.filter((zone) => zone !== own);
  return others.find(({ roomId }) => roomId === own?.roomId) ?? others[0];
}

/** Removes a zone and moves what was on it to another one. */
export function removeZone(document: StudioDocument, id: string): StudioDocument {
  const zones = document.zones.filter((zone) => zone.id !== id);
  const instead = zoneInstead(document, id);
  if (!instead || zones.length === document.zones.length) return document;
  const move = <T extends { zoneId: string }>(item: T): T => (item.zoneId === id ? { ...item, zoneId: instead.id } : item);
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

const versionOf = (catalog: Catalog, product: ProductChoice) => chosenVersion(catalog, product) ?? null;

/** How a light would be mounted as this product, or null when that can't go where the light is: a table lamp on the ceiling. */
function mountAs(item: Fixture, product: ProductChoice, catalog: Catalog): FixtureMount | null {
  const next = versionOf(catalog, product);
  const mount = next ? mountFor(next.option) : item.mount;
  // A lamp on a table is no light in the floor, though both sit on something that faces up.
  if (next && mount === "floor" && (next.option.form === "in-ground") !== (item.inFloor === true)) return null;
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

/** How far a pendant hangs down as this product: its lower edge stays where it was. */
function dropAs(document: StudioDocument, item: Fixture, product: ProductChoice, mount: FixtureMount, catalog: Catalog) {
  const next = versionOf(catalog, product);
  if (mount !== "pendant" || !next) return mount === item.mount ? item.drop : usualDrop(mount);
  const now = item.mount === "pendant" ? versionOf(catalog, item.product) : null;
  if (!now) return firstDrop(document, item.position, next, item.heading);
  const [least, most] = dropRange(document, item.position, next, item.heading);
  return Math.min(most, Math.max(least, item.drop + extentOf(now).below - extentOf(next).below));
}

const middleOf = ({ start, end }: LinearRun) => start.map((value, i) => (value + end[i]) / 2) as Vec3;
const hangs = (version: ReturnType<typeof versionOf>) => version !== null && isHangingLine(version.option);

/** Cables need a ceiling right above them: there is none in millwork, under a shelf or on a wall. */
function canHang({ room }: StudioDocument, run: LinearRun, catalog: Catalog) {
  return hangs(versionOf(catalog, run.product)) || (!run.slotId && run.normal[1] < -0.7 && onCeiling(room, middleOf(run)));
}

/** Linear light as this product. What comes to hang goes down to where it is of use, and what hung goes back up to the ceiling. */
function runAs(document: StudioDocument, run: LinearRun, product: ProductChoice, catalog: Catalog): LinearRun {
  const [now, next] = [run.product, product].map((choice) => versionOf(catalog, choice));
  const replaced = { ...run, product };
  if (next && hangs(next)) {
    // Its lower edge stays where it was. Nothing on cables leans.
    const hung = now && hangs(now) ? settleLine(document, atHeight(run, run.start[1] + lineOf(next).before - lineOf(now).before), next) : hangLine(document, run, next);
    return { ...replaced, ...hung, roll: 0 };
  }
  if (!next || !hangs(now)) return replaced;
  const [x, , z] = middleOf(run);
  return { ...replaced, ...atHeight(run, ceilingHeightAt(document.room, x, z) - CHANNEL_LIFT) };
}

/** Whether a light can become this product in the place where it is. */
export const canReplace = (document: StudioDocument, item: Fixture | LinearRun, product: ProductChoice, catalog: Catalog) =>
  "slotId" in item ? !hangs(versionOf(catalog, product)) || canHang(document, item, catalog) : mountAs(item, product, catalog) !== null;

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
    if (canReplace(document, item, next, catalog)) wanted.set(item.id, next);
  }
  if (wanted.size === 0) return document;
  return {
    ...document,
    fixtures: document.fixtures.map((item) => {
      const next = wanted.get(item.id);
      if (!next) return item;
      const mount = mountAs(item, next, catalog) ?? item.mount;
      // Another version of the same light hangs where it hung.
      const drop = next.familyId === item.product.familyId && mount === item.mount ? item.drop : dropAs(document, item, next, mount, catalog);
      const replaced = { ...item, product: next, mount, drop, tilt: tiltAs(item, next, catalog) };
      const [was, look] = [item.product, next].map((choice) => chosenVersion(catalog, choice));
      if (!was || !look || reachOf(look) <= reachOf(was)) return replaced;
      // A larger one may need more room.
      return { ...replaced, ...movedTo(document, replaced, fitAt(document.room, item, item.position[0], item.position[2], look), look) };
    }),
    runs: document.runs.map((item) => {
      const next = wanted.get(item.id);
      return next ? runAs(document, item, next, catalog) : item;
    }),
  };
}

export const WALL_LABELS: Record<WallId, string> = { north: "North wall", east: "East wall", south: "South wall", west: "West wall" };
