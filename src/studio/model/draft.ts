/** Helper for laying out starter rooms in code: elements, furniture, lights, zones and scenes. */
import { inColor } from "../catalog/colors";
import { chosenFamily } from "../catalog/resolve";
import { brandProduct, commonControl, type BrandChoice, type LayoutRole } from "../catalog/roles";
import type { Catalog, LightFamily, LightOption } from "../catalog/types";
import { DEFAULT_OUTDOORS, DEFAULT_SITE } from "../daylight/daylight";
import { aimAt } from "../light/aiming";
import { buildScene } from "../scene/build";
import { getElementDefinition } from "../scene/elements";
import { ceilingHeightAt, wallNormal } from "../scene/frames";
import type { LightSlot, SlotKind } from "../scene/types";
import { addFixtures, addRun, defaultChoice, mountFor, newId, standOnRugs } from "./operations";
import { elementSize } from "./placement";
import type { ControlType, Element, Moment, ProductChoice, Room, StudioDocument, Vec3, WallId } from "./types";
import { inches, toBuildable, toInches } from "./units";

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

type RoleSpec = {
  familyId: string;
  /** A product for this place alone, where the brand's usual one won't do. Used if the catalog has it. */
  prefer?: string;
  beamDeg?: number;
  lumens?: number;
  watts?: number;
  finish?: string;
  cctK?: number;
};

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

/** Jobs a manufacturer's product can take over; decorative lights stay generic. */
const JOBS: Partial<Record<Role, LayoutRole>> = {
  downlight: "general",
  narrow: "general",
  shower: "general",
  accent: "accent",
  washer: "wash",
  track: "track",
  cove: "cove",
  shelf: "shelf",
  undercabinet: "counter",
  toe: "path",
  grazer: "grazer",
};

export type Placement = {
  rotation?: number;
  elevation?: number;
  params?: Record<string, number>;
  finishes?: Record<string, string>;
  name?: string;
  id?: string;
};

function closestWhite({ cctOptions, cctRange }: LightFamily, wanted: number) {
  if (cctOptions.length > 0) return cctOptions.reduce((best, cct) => (Math.abs(cct - wanted) < Math.abs(best - wanted) ? cct : best));
  return cctRange ? Math.min(cctRange[1], Math.max(cctRange[0], wanted)) : wanted;
}

/** Even inches, so that whole inches from the middle are whole inches from a wall. */
const evenInches = (meters: number) => inches(Math.round(toInches(meters) / 2) * 2);

/** Rooms and what's in them get sizes and places in whole inches. */
function buildable(room: Room): Room {
  const ceiling = Object.fromEntries(
    Object.entries(room.ceiling).map(([key, value]) => [key, typeof value === "number" ? toBuildable(value) : value]),
  ) as Room["ceiling"];
  return { ...room, width: evenInches(room.width), depth: evenInches(room.depth), height: toBuildable(room.height), ceiling };
}

function buildableParams(kind: string, params: Record<string, number>) {
  // Furniture models have no definition: their sizes are the maker's own.
  const lengths = new Set(getElementDefinition(kind)?.params.filter((spec) => spec.kind === "length").map((spec) => spec.key));
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, lengths.has(key) ? toBuildable(value) : value]));
}

export class Draft {
  private document: StudioDocument;
  private slots: LightSlot[] | null = null;
  private zoneIds = new Map<string, string>();
  /** Zones whose dimming type follows the products in them. */
  private openZones = new Set<string>();
  private used = new Set<string>();

  constructor(
    name: string,
    room: Room,
    private readonly catalog: Catalog,
    private readonly cctK = 2700,
    private readonly brands: BrandChoice = {},
  ) {
    this.document = {
      version: 1,
      id: newId("room"),
      name,
      room: buildable(room),
      elements: [],
      fixtures: [],
      runs: [],
      zones: [],
      scenes: [],
      activeSceneId: "",
      site: DEFAULT_SITE,
      view: { outdoors: DEFAULT_OUTDOORS, exposure: 0, whiteBalanceK: null, units: "imperial", workPlane: inches(30) },
      ies: [],
      views: [],
    };
  }

  zone(name: string, control?: ControlType) {
    const id = newId("z");
    this.zoneIds.set(name, id);
    this.document.zones.push({ id, name, control: control ?? "phase" });
    if (!control) this.openZones.add(id);
    return this;
  }

  private add(element: Omit<Element, "id" | "name" | "params" | "finishes" | "elevation" | "rotation">, label: string, place: Placement) {
    this.slots = null;
    // Things that stand on furniture keep the exact height of what they stand on.
    const elevation = place.elevation ?? 0;
    this.document.elements.push({
      ...element,
      along: toBuildable(element.along),
      x: toBuildable(element.x),
      z: toBuildable(element.z),
      id: place.id ?? newId("e"),
      name: place.name ?? label,
      rotation: place.rotation ?? 0,
      elevation: element.wall ? toBuildable(elevation) : elevation,
      params: buildableParams(element.kind, place.params ?? {}),
      finishes: place.finishes ?? {},
    });
    return this;
  }

  /** Something on or against a wall. */
  onWall(kind: string, label: string, wall: WallId, along: number, place: Placement = {}) {
    return this.add({ kind, wall, along, x: 0, z: 0 }, label, place);
  }

  /**
   * Switch, outlet or speaker on a wall. `middle` is its height, or else the usual
   * one. `offset` is how far what it is mounted on stands off the wall, to the millimeter.
   */
  device(kind: string, label: string, wall: WallId, along: number, { middle, offset = 0, ...place }: Omit<Placement, "elevation"> & { middle?: number; offset?: number } = {}) {
    this.onWall(kind, label, wall, along, place);
    const made = this.document.elements[this.document.elements.length - 1];
    const [half, usualHalf] = [made, { ...made, params: {} }].map((element) => elementSize(element, this.document.room).height / 2);
    const usual = (getElementDefinition(kind)?.defaultElevation ?? 0) + usualHalf;
    made.elevation = (middle === undefined ? usual : toBuildable(middle)) - half;
    made.params = { ...made.params, offset };
    return this;
  }

  onFloor(kind: string, label: string, x: number, z: number, place: Placement = {}) {
    return this.add({ kind, wall: null, along: 0, x, z }, label, place);
  }

  /** Something on the ceiling, `x` and `z` from the middle of the room. */
  onCeiling(kind: string, label: string, x: number, z: number, place: Placement = {}) {
    return this.add({ kind, wall: null, ceiling: true, along: 0, x, z }, label, place);
  }

  /** Furniture model; `rotation` 0 faces south, 90 east. */
  model(modelId: string, label: string, x: number, z: number, place: Placement = {}) {
    return this.add({ kind: "model", modelId, wall: null, along: 0, x, z }, label, place);
  }

  /** Furniture model with its back to a wall; `offset` is from the wall to the model's centre. */
  againstWall(modelId: string, label: string, wall: WallId, along: number, offset: number, place: Placement = {}) {
    return this.add({ kind: "model", modelId, wall, along, x: 0, z: 0 }, label, { ...place, params: { ...place.params, offset } });
  }

  /** What to use for a job; `tilt` is how far it has to lean there, degrees. */
  private product(role: Role, change: Partial<RoleSpec> = {}, tilt?: number): ProductChoice {
    const spec = { ...GENERIC[role], ...change };
    const special = spec.prefer && this.catalog.get(spec.prefer);
    if (special) {
      const apart = ({ lumens, lumensPerFt }: LightOption) => Math.abs((lumensPerFt ?? lumens ?? Infinity) - (spec.lumens ?? 0));
      const option = special.options.reduce((best, item) => (apart(item) < apart(best) ? item : best));
      return inColor(special, defaultChoice(special, option), closestWhite(special, spec.cctK ?? this.cctK));
    }
    const job = JOBS[role];
    const branded = job && brandProduct(job, this.catalog, this.brands, { beamDeg: spec.beamDeg, output: spec.lumens, tilt, used: this.used });
    if (branded) {
      const real = this.catalog.get(branded.familyId)!;
      this.used.add(real.libraryId ?? real.id);
      return {
        ...inColor(real, branded, closestWhite(real, spec.cctK ?? this.cctK)),
        finish: real.finishes.find((finish) => spec.finish && finish.toLowerCase().includes(spec.finish.toLowerCase())) ?? branded.finish,
      };
    }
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
  ceiling(role: Role, zone: string, fromMiddleX: number, fromMiddleZ: number, options: { at?: Vec3; heading?: number; drop?: number } & Partial<RoleSpec> = {}) {
    const x = toBuildable(fromMiddleX);
    const z = toBuildable(fromMiddleZ);
    const { at, heading, drop, ...change } = options;
    const position: Vec3 = [x, ceilingHeightAt(this.document.room, x, z), z];
    const aim = at ? aimAt(position, [0, -1, 0], at) : { tilt: 0, heading: heading ?? 0 };
    const product = this.product(role, change, aim.tilt);
    const versions = this.catalog.get(product.familyId)!.options;
    const mount = mountFor(versions.find((option) => option.id === product.optionId) ?? versions[0]);
    this.document = addFixtures(this.document, [
      {
        product,
        mount: mount === "pendant" ? "pendant" : "ceiling",
        position,
        normal: [0, -1, 0],
        ...aim,
        drop: drop === undefined ? undefined : toBuildable(drop),
        zoneId: this.zoneId(zone),
      },
    ]).document;
    return this;
  }

  /** Light on a wall, `along` from its centre. */
  wall(role: Role, zone: string, wall: WallId, along: number, height: number, change: Partial<RoleSpec> & { offset?: number } = {}) {
    const { offset = 0, ...spec } = change;
    const { room } = this.document;
    const normal = wallNormal(room, wall);
    const right: Vec3 = wall === "north" ? [1, 0, 0] : wall === "south" ? [-1, 0, 0] : wall === "east" ? [0, 0, 1] : [0, 0, -1];
    const side = toBuildable(along);
    const position: Vec3 = [
      right[0] * side - normal[0] * (room.width / 2 - offset),
      toBuildable(height),
      right[2] * side - normal[2] * (room.depth / 2 - offset),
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

  /** Levels by zone name, 0 to 1; zones left out are off. `white` sets tunable lights. With `outdoors` the scene has its own time of day. */
  scene(name: string, levels: Record<string, number>, white: number | null = null, outdoors?: Partial<Moment>) {
    const id = newId("s");
    for (const zone of Object.keys(levels)) this.zoneId(zone);
    this.document.scenes.push({
      id,
      name,
      zones: Object.fromEntries([...this.zoneIds].map(([zone, zoneId]) => [zoneId, { level: levels[zone] ?? 0, cctK: white, color: null }])),
      ...(outdoors ? { outdoors: { ...DEFAULT_OUTDOORS, ...outdoors } } : {}),
    });
    if (!this.document.activeSceneId) this.document.activeSceneId = id;
    return this;
  }

  view(name: string, position: Vec3, target: Vec3, fov = 52) {
    this.document.views!.push({ id: newId("v"), name, position, target, fov });
    return this;
  }

  /** Compass direction that the room's right-hand wall faces, where the windows of the starting rooms are. */
  rightFaces(heading: number) {
    this.document.site = { ...this.document.site, turn: (heading - 90 + 360) % 360 };
    return this;
  }

  build(): StudioDocument {
    const { fixtures, runs } = this.document;
    const zones = this.document.zones.map((zone) => {
      if (!this.openZones.has(zone.id)) return zone;
      const families = [...fixtures, ...runs].flatMap((item) => (item.zoneId === zone.id ? chosenFamily(this.catalog, item.product) ?? [] : []));
      return { ...zone, control: commonControl(families) ?? zone.control };
    });
    return standOnRugs({ ...this.document, zones });
  }
}
