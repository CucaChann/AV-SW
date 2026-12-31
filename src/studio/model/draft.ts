/** Helper for laying out starter rooms in code: elements, furniture, lights, zones and scenes. */
import type { Catalog } from "../catalog/types";
import { aimAt } from "../light/aiming";
import { buildScene } from "../scene/build";
import { ceilingHeightAt, wallNormal } from "../scene/frames";
import type { LightSlot, SlotKind } from "../scene/types";
import { addFixtures, addRun, defaultChoice, mountFor, newId } from "./operations";
import type { ControlType, Element, ProductChoice, Room, StudioDocument, Vec3, WallId } from "./types";

/** What a light is for; each role maps to a product. */
export type Role =
  | "downlight"
  | "narrow"
  | "accent"
  | "washer"
  | "shower"
  | "track"
  | "cove"
  | "shelf"
  | "undercabinet"
  | "toe"
  | "grazer"
  | "flame"
  | "pendant"
  | "globe"
  | "sconce"
  | "picture"
  | "step"
  | "table-lamp"
  | "floor-lamp";

type RoleSpec = { familyId: string; beamDeg?: number; lumens?: number; watts?: number; finish?: string; cctK?: number };

const GENERIC: Record<Role, RoleSpec> = {
  downlight: { familyId: "generic-downlight", beamDeg: 40, lumens: 750, watts: 9 },
  narrow: { familyId: "generic-downlight", beamDeg: 25, lumens: 700, watts: 9 },
  accent: { familyId: "generic-adjustable", beamDeg: 24, lumens: 750, watts: 10 },
  washer: { familyId: "generic-wall-washer", lumens: 750, watts: 10 },
  shower: { familyId: "generic-downlight", beamDeg: 40, lumens: 700, watts: 9 },
  track: { familyId: "generic-track", beamDeg: 24, lumens: 700, watts: 9, finish: "Black" },
  cove: { familyId: "generic-linear", lumens: 230, watts: 2.9 },
  shelf: { familyId: "generic-linear", lumens: 130, watts: 1.6 },
  undercabinet: { familyId: "generic-linear", lumens: 260, watts: 3.2 },
  toe: { familyId: "generic-linear", lumens: 70, watts: 1 },
  grazer: { familyId: "generic-grazer", beamDeg: 30, lumens: 350, watts: 5 },
  flame: { familyId: "generic-flame", lumens: 110, watts: 0, cctK: 1800 },
  pendant: { familyId: "generic-pendant-cone", beamDeg: 95, lumens: 700, watts: 9, finish: "Brass" },
  globe: { familyId: "generic-pendant-globe", lumens: 600, watts: 8, finish: "Brass" },
  sconce: { familyId: "generic-sconce", lumens: 380, watts: 5, finish: "Brass" },
  picture: { familyId: "generic-picture", beamDeg: 95, lumens: 350, watts: 5, finish: "Brass" },
  step: { familyId: "generic-step", lumens: 60, watts: 2 },
  "table-lamp": { familyId: "generic-table-lamp", lumens: 420, watts: 6 },
  "floor-lamp": { familyId: "generic-floor-lamp", lumens: 650, watts: 8, finish: "Bronze" },
};

export type Placement = {
  rotation?: number;
  elevation?: number;
  params?: Record<string, number>;
  finishes?: Record<string, string>;
  name?: string;
  id?: string;
};

export class Draft {
  private document: StudioDocument;
  private slots: LightSlot[] | null = null;
  private zoneIds = new Map<string, string>();

  constructor(
    name: string,
    room: Room,
    private readonly catalog: Catalog,
    private readonly cctK = 2700,
  ) {
    this.document = {
      version: 1,
      id: newId("room"),
      name,
      room,
      elements: [],
      fixtures: [],
      runs: [],
      zones: [],
      scenes: [],
      activeSceneId: "",
      view: { exterior: "dusk", exposure: 0, whiteBalanceK: null, units: "imperial", workPlane: 0.76 },
      ies: [],
      views: [],
    };
  }

  zone(name: string, control: ControlType = "phase") {
    const id = newId("z");
    this.zoneIds.set(name, id);
    this.document.zones.push({ id, name, control });
    return this;
  }

  private add(element: Omit<Element, "id" | "name" | "params" | "finishes" | "elevation" | "rotation">, label: string, place: Placement) {
    this.slots = null;
    this.document.elements.push({
      ...element,
      id: place.id ?? newId("e"),
      name: place.name ?? label,
      rotation: place.rotation ?? 0,
      elevation: place.elevation ?? 0,
      params: place.params ?? {},
      finishes: place.finishes ?? {},
    });
    return this;
  }

  /** Something on or against a wall. */
  onWall(kind: string, label: string, wall: WallId, along: number, place: Placement = {}) {
    return this.add({ kind, wall, along, x: 0, z: 0 }, label, place);
  }

  onFloor(kind: string, label: string, x: number, z: number, place: Placement = {}) {
    return this.add({ kind, wall: null, along: 0, x, z }, label, place);
  }

  /** Furniture model; `rotation` 0 faces south, 90 east. */
  model(modelId: string, label: string, x: number, z: number, place: Placement = {}) {
    return this.add({ kind: "model", modelId, wall: null, along: 0, x, z }, label, place);
  }

  /** Furniture model with its back to a wall; `offset` is from the wall to the model's centre. */
  againstWall(modelId: string, label: string, wall: WallId, along: number, offset: number, place: Placement = {}) {
    return this.add({ kind: "model", modelId, wall, along, x: 0, z: 0 }, label, { ...place, params: { ...place.params, offset } });
  }

  private product(role: Role, change: Partial<RoleSpec> = {}): ProductChoice {
    const spec = { ...GENERIC[role], ...change };
    const family = this.catalog.get(spec.familyId);
    if (!family) throw new Error(`The catalog has no ${spec.familyId}`);
    const choice = defaultChoice(family);
    return {
      ...choice,
      cctK: spec.cctK ?? this.cctK,
      finish: spec.finish ?? choice.finish,
      ...(choice.generic
        ? {
            generic: {
              beamDeg: spec.beamDeg ?? choice.generic.beamDeg,
              lumens: spec.lumens ?? choice.generic.lumens,
              watts: spec.watts ?? choice.generic.watts,
            },
          }
        : {}),
    };
  }

  private zoneId(name: string) {
    const id = this.zoneIds.get(name);
    if (!id) throw new Error(`Unknown zone ${name}`);
    return id;
  }

  /** Ceiling light at (x, z); `at` aims it. */
  ceiling(role: Role, zone: string, x: number, z: number, options: { at?: Vec3; heading?: number; drop?: number } & Partial<RoleSpec> = {}) {
    const { at, heading, drop, ...change } = options;
    const product = this.product(role, change);
    const mount = mountFor(this.catalog.get(product.familyId)!.options[0]);
    const position: Vec3 = [x, ceilingHeightAt(this.document.room, x, z), z];
    const aim = at ? aimAt(position, [0, -1, 0], at) : { tilt: 0, heading: heading ?? 0 };
    this.document = addFixtures(this.document, [
      { product, mount: mount === "pendant" ? "pendant" : "ceiling", position, normal: [0, -1, 0], ...aim, drop, zoneId: this.zoneId(zone) },
    ]).document;
    return this;
  }

  /** Light on a wall, `along` from its centre. */
  wall(role: Role, zone: string, wall: WallId, along: number, height: number, change: Partial<RoleSpec> & { offset?: number } = {}) {
    const { offset = 0, ...spec } = change;
    const { room } = this.document;
    const normal = wallNormal(wall);
    const right: Vec3 = wall === "north" ? [1, 0, 0] : wall === "south" ? [-1, 0, 0] : wall === "east" ? [0, 0, 1] : [0, 0, -1];
    const position: Vec3 = [
      right[0] * along - normal[0] * (room.width / 2 - offset),
      height,
      right[2] * along - normal[2] * (room.depth / 2 - offset),
    ];
    this.document = addFixtures(this.document, [{ product: this.product(role, spec), mount: "wall", position, normal, zoneId: this.zoneId(zone) }]).document;
    return this;
  }

  /** Lamp standing on something at height y. */
  lamp(role: "table-lamp" | "floor-lamp", zone: string, x: number, y: number, z: number, change: Partial<RoleSpec> = {}) {
    this.document = addFixtures(this.document, [
      { product: this.product(role, change), mount: "floor", position: [x, y, z], normal: [0, 1, 0], zoneId: this.zoneId(zone) },
    ]).document;
    return this;
  }

  /** Linear light in every matching slot. */
  linear(role: Role, zone: string, match: { owner?: string; kinds?: SlotKind[]; keys?: string[] }, change: Partial<RoleSpec> = {}) {
    this.slots ??= buildScene(this.document).slots;
    const found = this.slots.filter(
      (slot) =>
        (!match.owner || slot.ownerId === match.owner) &&
        (!match.kinds || match.kinds.includes(slot.kind)) &&
        (!match.keys || match.keys.some((key) => slot.id.endsWith(`/${key}`))),
    );
    if (found.length === 0) throw new Error(`No light slots match ${JSON.stringify(match)}`);
    for (const slot of found) {
      this.document = addRun(this.document, { product: this.product(role, change), slot, zoneId: this.zoneId(zone) }).document;
    }
    return this;
  }

  /** Levels by zone name, 0 to 1; zones left out are off. */
  scene(name: string, levels: Record<string, number>) {
    const id = newId("s");
    for (const zone of Object.keys(levels)) this.zoneId(zone);
    this.document.scenes.push({
      id,
      name,
      zones: Object.fromEntries([...this.zoneIds].map(([zone, zoneId]) => [zoneId, { level: levels[zone] ?? 0, cctK: null, color: null }])),
    });
    if (!this.document.activeSceneId) this.document.activeSceneId = id;
    return this;
  }

  view(name: string, position: Vec3, target: Vec3, fov = 52) {
    this.document.views!.push({ id: newId("v"), name, position, target, fov });
    return this;
  }

  settings(change: Partial<StudioDocument["view"]>) {
    this.document.view = { ...this.document.view, ...change };
    return this;
  }

  build(): StudioDocument {
    return this.document;
  }
}
