/** Edits to a studio document. Every function returns a new document and leaves the old one alone. */
import { inColor } from "../catalog/colors";
import { tiltLimit, type Catalog, type LightFamily, type LightOption } from "../catalog/types";
import { needsFlip } from "../light/aiming";
import type { LightSlot } from "../scene/types";
import type {
  ControlType,
  Element,
  Fixture,
  FixtureMount,
  LightingScene,
  LinearRun,
  LoadedIes,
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

/** Copies a fixture or element beside the original; linear runs on it are not copied. */
export function duplicateSelection(document: StudioDocument, selection: Selection): { document: StudioDocument; selection: Selection } {
  if (selection?.kind === "fixture") {
    const source = document.fixtures.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const alongX = Math.abs(source.normal[0]) < 0.7;
    const copy: Fixture = {
      ...source,
      id: newId("f"),
      tag: nextTag(document, "D"),
      position: [source.position[0] + (alongX ? 0.6 : 0), source.position[1], source.position[2] + (alongX ? 0 : 0.6)],
    };
    return { document: { ...document, fixtures: [...document.fixtures, copy] }, selection: { kind: "fixture", id: copy.id } };
  }
  if (selection?.kind === "element") {
    const source = document.elements.find((item) => item.id === selection.id);
    if (!source) return { document, selection };
    const added = addElement(document, { ...source, along: source.along + 0.5, x: source.x + 0.5, z: source.z + 0.3 });
    return { document: added.document, selection: { kind: "element", id: added.id } };
  }
  return { document, selection };
}

/** Changes the room and keeps ceiling fixtures on the ceiling and everything inside the walls. */
export function updateRoom(document: StudioDocument, patch: Partial<Room>, ceilingAt: (room: Room, x: number, z: number) => number): StudioDocument {
  const room = { ...document.room, ...patch };
  const hw = room.width / 2;
  const hd = room.depth / 2;
  const hold = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
  return {
    ...document,
    room,
    fixtures: document.fixtures.map((fixture) => {
      const [x, y, z] = fixture.position;
      if (fixture.mount === "ceiling" || fixture.mount === "pendant") {
        const nx = hold(x, hw - 0.05);
        const nz = hold(z, hd - 0.05);
        return { ...fixture, position: [nx, ceilingAt(room, nx, nz), nz] };
      }
      if (fixture.mount === "wall") {
        const [a, , c] = fixture.normal;
        return {
          ...fixture,
          position: [
            Math.abs(a) > 0.7 ? -Math.sign(a) * hw : hold(x, hw - 0.05),
            Math.min(y, room.height - 0.1),
            Math.abs(c) > 0.7 ? -Math.sign(c) * hd : hold(z, hd - 0.05),
          ],
        };
      }
      return { ...fixture, position: [hold(x, hw - 0.1), y, hold(z, hd - 0.1)] };
    }),
    elements: document.elements.map((element) => {
      if (element.wall) {
        const half = (element.wall === "north" || element.wall === "south" ? room.width : room.depth) / 2;
        return { ...element, along: hold(element.along, half) };
      }
      return { ...element, x: hold(element.x, hw), z: hold(element.z, hd) };
    }),
  };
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
  const scene = { id: newId("s"), name, zones: structuredClone(active.zones) };
  return { ...document, scenes: [...document.scenes, scene], activeSceneId: scene.id };
}

export function removeScene(document: StudioDocument, id: string): StudioDocument {
  const scenes = document.scenes.filter((scene) => scene.id !== id);
  if (scenes.length === 0) return document;
  return { ...document, scenes, activeSceneId: document.activeSceneId === id ? scenes[0].id : document.activeSceneId };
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
