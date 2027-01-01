/** "Light this room": a complete first layout from what the room, or each room of a home, contains, by published rules. */
import { ceilingReach } from "../catalog/bodies";
import { commonControl, productFor, standInNotes, type BrandChoice, type LayoutRole, type LightTarget, type PickedLayer } from "../catalog/roles";
import { chosenFamily, resolveProduct } from "../catalog/resolve";
import { tiltLimit, type Catalog, type Citation, type LightFamily, type LightOption } from "../catalog/types";
import { DEFAULT_OUTDOORS } from "../daylight/daylight";
import { formatClock, sunAt, SUNSET } from "../daylight/sun";
import { addFixtures, addRun, newId } from "../model/operations";
import type { LightingScene, ProductChoice, StudioDocument, Zone } from "../model/types";
import { formatAbout, METERS_PER_FOOT } from "../model/units";
import { isBlank } from "../model/zones";
import { useOf, type RoomKind } from "../plan/roomKind";
import { roomOf, type Placed } from "../scene/roomOf";
import { shellOf, type Space } from "../scene/shell";
import type { LightSlot, SceneGeometry, SlotKind } from "../scene/types";
import { artLights, downlightGrid, gridText, mountingHeight, tiltRange, type Spot } from "./assist";
import { ART_AIMING_DEG, DOWNLIGHT_SPACING_FT, LARGE_ART_TWO_LIGHTS, SPACING_CRITERION } from "./rules";
import { beamFor, spacingCriterion } from "./spacing";

/** One zone per layer in each room. Each holds a single product, because one dimmer can't mix dimming types. */
type Layer = "Downlights" | "Accents" | "Grazing" | "Cove" | "Shelves" | "Counters" | "Glow" | "Low glow";

/** Which layer of light an edge belongs to, and what kind of product suits it. */
export const SLOT_LAYER: Record<SlotKind, { layer: Layer; role: LayoutRole }> = {
  cove: { layer: "Cove", role: "cove" },
  perimeter: { layer: "Cove", role: "cove" },
  shelf: { layer: "Shelves", role: "shelf" },
  niche: { layer: "Shelves", role: "shelf" },
  closet: { layer: "Shelves", role: "shelf" },
  "under-cabinet": { layer: "Counters", role: "counter" },
  counter: { layer: "Glow", role: "shelf" },
  mirror: { layer: "Glow", role: "shelf" },
  headboard: { layer: "Glow", role: "shelf" },
  panel: { layer: "Grazing", role: "grazer" },
  drapery: { layer: "Grazing", role: "grazer" },
  "toe-kick": { layer: "Low glow", role: "path" },
  stair: { layer: "Low glow", role: "path" },
};

/** The coves of a ceiling belong to the room, every other edge to a piece of millwork. */
export const isOnMillwork = ({ ownerId }: LightSlot) => ownerId !== "room";

const ORDER: Layer[] = ["Downlights", "Accents", "Grazing", "Cove", "Shelves", "Counters", "Glow", "Low glow"];

/** Starting levels for each layer; every one is meant to be tuned by eye. */
const LEVELS: Array<{ name: string; levels: Record<Layer, number> }> = [
  { name: "Evening", levels: { Downlights: 0.15, Accents: 0.75, Grazing: 0.6, Cove: 0.4, Shelves: 0.6, Counters: 0.4, Glow: 0.5, "Low glow": 0.6 } },
  { name: "Entertain", levels: { Downlights: 0.5, Accents: 1, Grazing: 0.8, Cove: 0.8, Shelves: 0.85, Counters: 0.7, Glow: 0.7, "Low glow": 0.8 } },
  { name: "Bright", levels: { Downlights: 1, Accents: 1, Grazing: 1, Cove: 1, Shelves: 1, Counters: 1, Glow: 1, "Low glow": 1 } },
  { name: "Late night", levels: { Downlights: 0, Accents: 0, Grazing: 0, Cove: 0, Shelves: 0, Counters: 0, Glow: 0.05, "Low glow": 0.25 } },
];

export type AutoLightNote = { text: string; citation?: Citation };

export type AutoLightOptions = {
  brands?: BrandChoice;
  /** General downlights as well as the decorative layers. */
  downlights?: boolean;
  /** Which rooms of a home to light, by id; every one when left out. */
  rooms?: readonly string[];
};

/** Rooms people pass through or fetch something from. They are lit while someone is there, so the evening scenes leave them off. */
const VISITED: ReadonlySet<RoomKind> = new Set(["closet", "storage", "laundry", "garage"]);
/** The way to the bathroom at night. */
const NIGHT_WAY: ReadonlySet<RoomKind> = new Set(["hall", "stair", "bath"]);
const NIGHT_LEVEL = 0.03;

/** Level of a layer in one of the scenes set up here; undefined for any other scene. */
function startLevel(scene: string, layer: string, kind: RoomKind): number | undefined {
  const levels = LEVELS.find(({ name }) => name === scene)?.levels;
  if (!levels) return undefined;
  if (VISITED.has(kind) && scene !== "Bright") return 0;
  if (NIGHT_WAY.has(kind) && scene === "Late night" && layer === "Downlights") return NIGHT_LEVEL;
  return levels[layer as Layer] ?? levels.Downlights;
}

type PlacedZone = { space: Space; layer: Layer; zone: Zone; families: LightFamily[] };

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Replaces the lights, zones and scenes of the room. In a home it does so for
 * the rooms asked for: the others keep their lights, and once there are any,
 * the scenes stay too. Furniture and finishes stay as they are.
 */
export function autoLight(
  document: StudioDocument,
  geometry: SceneGeometry,
  catalog: Catalog,
  options: AutoLightOptions = {},
): { document: StudioDocument; notes: AutoLightNote[] } {
  const { brands, downlights = true, rooms } = options;
  const { room } = document;
  const { units } = document.view;
  const spaces = shellOf(room).spaces.filter(({ id }) => !rooms || rooms.includes(id));
  const chosen = new Set(spaces);
  const kindOf = (space: Space) => (room.plan ? useOf(space) : "other");
  const notes: AutoLightNote[] = [];
  const trims: ProductChoice[] = [];
  const pick = (role: LayoutRole, target: LightTarget) => {
    const choice = productFor(role, catalog, brands, { ...target, used: trims });
    if (role === "general" || role === "accent") trims.push(choice);
    return choice;
  };
  const products = new Map<string, ProductChoice>();
  const product = (role: LayoutRole, onMillwork = false) => {
    const job = `${role} ${onMillwork}`;
    let choice = products.get(job);
    if (!choice) products.set(job, (choice = pick(role, { onMillwork })));
    return choice;
  };
  // The lower the ceiling, the wider the beam has to be at the same distance from light to light.
  const beams = new Map<number, { choice: ProductChoice; criterion: number; reach: number }>();
  const suited = (space: Space) => {
    const beamDeg = beamFor(DOWNLIGHT_SPACING_FT.value * METERS_PER_FOOT, mountingHeight(document, space));
    let own = beams.get(beamDeg);
    if (!own) {
      const choice = pick("general", { beamDeg });
      const resolved = resolveProduct(catalog, choice, document.ies);
      beams.set(beamDeg, (own = { choice, criterion: spacingCriterion(resolved.table), reach: ceilingReach(resolved) }));
    }
    return own;
  };
  // Picked before the accents, which then match them: most of what shows in a ceiling is downlights.
  if (downlights) spaces.forEach(suited);

  const zones = new Map<string, PlacedZone>();
  const picked: PickedLayer[] = [];
  const zoneFor = (space: Space, layer: Layer, role: LayoutRole, choice: ProductChoice, name: string = layer) => {
    const key = `${space.id}/${layer}`;
    const family = chosenFamily(catalog, choice);
    if (family && !picked.some((item) => item.layer === name && item.family === family)) picked.push({ layer: name, role, family });
    let own = zones.get(key);
    if (!own) {
      const zone: Zone = { id: newId("z"), name: layer, control: "phase", ...(space.id ? { roomId: space.id } : {}) };
      zones.set(key, (own = { space, layer, zone, families: [] }));
    }
    if (family && !own.families.includes(family)) {
      own.families.push(family);
      own.zone.control = commonControl(own.families) ?? own.zone.control;
    }
    return own.zone;
  };

  const elsewhere = (item: Placed) => !chosen.has(roomOf(room, item));
  let next: StudioDocument = { ...document, fixtures: document.fixtures.filter(elsewhere), runs: document.runs.filter(elsewhere) };
  const kept = [...next.fixtures, ...next.runs];
  const place = (space: Space, spots: Spot[], choice: ProductChoice, layer: Layer, role: LayoutRole) => {
    const zoneId = zoneFor(space, layer, role, choice).id;
    next = addFixtures(next, spots.map((spot) => ({ product: choice, mount: "ceiling", normal: [0, -1, 0], zoneId, ...spot }))).document;
  };

  // Millwork, coves and drapery first: they carry the mood of the room.
  const owners = new Map(document.elements.map((element) => [element.id, element]));
  const bySlot = new Map<Layer, number>();
  for (const slot of geometry.slots) {
    const space = roomOf(room, owners.get(slot.ownerId) ?? slot);
    if (!chosen.has(space)) continue;
    const { layer, role } = SLOT_LAYER[slot.kind];
    const onMillwork = isOnMillwork(slot);
    const choice = product(role, onMillwork);
    // Some makers have a cove for drywall only.
    const name = layer === "Cove" && onMillwork && choice.generic ? "Cove on cabinets" : layer;
    next = addRun(next, { product: choice, slot, zoneId: zoneFor(space, layer, role, choice, name).id }).document;
    bySlot.set(layer, (bySlot.get(layer) ?? 0) + 1);
  }
  for (const [layer, count] of bySlot) notes.push({ text: `${layer}: ${plural(count, "linear run")} built into the ${spaces.length > 1 ? "rooms" : "room"}` });

  // Art and other pieces on the walls.
  let pieces = 0;
  let crossed = 0;
  let halves = 0;
  const aimed: Spot[] = [];
  for (const element of document.elements.filter((item) => item.kind === "art")) {
    const space = roomOf(room, element);
    if (!chosen.has(space)) continue;
    const choice = product("accent");
    const family = catalog.get(choice.familyId);
    const option = family?.options.find((item) => item.id === choice.optionId);
    const lights = family && option ? artLights(document, element, tiltLimit({ family, option }).degrees, ceilingReach({ family, option })) : artLights(document, element, 0);
    if (!lights) continue;
    // The beam that covers the piece, from the ones this product comes in at about the same output.
    const misfit = (item: LightOption) => Math.abs(item.beamDeg! - lights.beamDeg) + 10 * Math.abs(Math.log2((item.lumens ?? 1) / (option?.lumens ?? 1)));
    // It shares a zone and a color with the others, so it has to dim the same way and come in that color.
    const { control } = zoneFor(space, "Accents", "accent", choice);
    const suits = ({ controls = family!.controls, unavailableCctK }: LightOption) =>
      (controls.length === 0 || controls.includes(control)) && !unavailableCctK?.includes(choice.cctK);
    const best = family?.options
      .filter((item) => item.distribution === "spot" && item.form === option?.form && item.beamDeg && (item.lumens || family.review === "generic") && suits(item))
      .reduce((a, b) => (misfit(b) < misfit(a) ? b : a), option!);
    const fitted: ProductChoice = choice.generic
      ? { ...choice, generic: { ...choice.generic, beamDeg: Math.round(Math.min(45, Math.max(12, lights.beamDeg))) } }
      : { ...choice, optionId: best?.id ?? choice.optionId };
    place(space, lights.spots, fitted, "Accents", "accent");
    aimed.push(...lights.spots);
    pieces += 1;
    if (lights.crossed) crossed += 1;
    else if (lights.spots.length > 1) halves += 1;
  }
  if (pieces > 0) notes.push({ text: `Accents: ${plural(pieces, "piece")} of art lit at ${tiltRange(aimed)} from straight down`, citation: ART_AIMING_DEG.citation });
  if (crossed > 0) notes.push({ text: `${plural(crossed, "wide piece gets", "wide pieces get")} two lights with crossed beams`, citation: LARGE_ART_TWO_LIGHTS.citation });
  if (halves > 0) notes.push({ text: `${plural(halves, "wide piece gets", "wide pieces get")} two lights, one for each half. Crossed beams would need more tilt` });

  if (downlights) {
    const grids = spaces.map((space) => {
      const { choice, criterion, reach } = suited(space);
      const grid = downlightGrid(document, { criterion, space, reach });
      const clear = grid.spots.filter((spot) => next.fixtures.every((item) => Math.hypot(item.position[0] - spot.position[0], item.position[2] - spot.position[2]) > 0.35));
      if (clear.length > 0) place(space, clear, choice, "Downlights", "general");
      return { ...grid, count: clear.length };
    });
    const count = grids.reduce((sum, grid) => sum + grid.count, 0);
    if (count === 0) notes.push({ text: "Downlights: none, the ceiling has no free spot for them" });
    else {
      const layout = grids.length === 1 ? gridText(grids[0], count) : `${count} in ${plural(grids.filter((grid) => grid.count > 0).length, "room")}`;
      // Under the lowest ceiling they have to be closest.
      const widest = Math.min(...grids.map((grid) => grid.widest));
      notes.push({ text: `Downlights: ${layout}; up to ${formatAbout(widest, units, true)} apart stays even with ${beams.size > 1 ? "these beams" : "this beam"}`, citation: SPACING_CRITERION.citation });
    }
  }

  if (zones.size === 0) return { document, notes: [{ text: "Nothing to light yet: add art, shelves or a cove, or include downlights" }] };

  notes.push(...standInNotes(picked, brands).map((text) => ({ text })));

  const order = new Map(shellOf(room).spaces.map((space, index) => [space, index]));
  const placed = [...zones.values()].sort((a, b) => order.get(a.space)! - order.get(b.space)! || ORDER.indexOf(a.layer) - ORDER.indexOf(b.layer));
  const levelsIn = (scene: string) => Object.fromEntries(placed.map(({ zone, layer, space }) => [zone.id, { level: startLevel(scene, layer, kindOf(space))!, cctK: null, color: null }]));

  if (kept.length > 0) {
    const used = new Set(kept.map(({ zoneId }) => zoneId));
    const ids = new Set(spaces.map(({ id }) => id));
    // Zones someone made for other rooms stay, with or without lights.
    const others = document.zones.filter((zone) => used.has(zone.id) || (!isBlank(zone) && !ids.has(zone.roomId ?? "")));
    return { document: { ...next, ...joinScenes({ ...document, zones: others }, placed, kindOf) }, notes };
  }

  const scenes: LightingScene[] = LEVELS.map(({ name }) => ({ id: newId("s"), name, zones: levelsIn(name) }));
  // A room with only downlights still needs something on late at night.
  const late = scenes[scenes.length - 1];
  if (Object.values(late.zones).every((setting) => setting.level === 0)) {
    const softest = (placed.find(({ layer }) => layer === "Cove") ?? placed[placed.length - 1]).zone.id;
    late.zones[softest] = { ...late.zones[softest], level: NIGHT_LEVEL };
  }
  const lit: StudioDocument = { ...next, zones: placed.map(({ zone }) => zone), scenes, activeSceneId: scenes[0].id };
  if (document.fixtures.length + document.runs.length > 0 || sunAt(document.site, document.view.outdoors).altitude < SUNSET) return { document: lit, notes };
  // The first lights in a sunny room would hardly show.
  notes.push({ text: `It is ${formatClock(DEFAULT_OUTDOORS.time, units === "metric")} outside now, so that the lights show. The clock at the top changes that` });
  return { document: { ...lit, view: { ...lit.view, outdoors: { ...document.view.outdoors, time: DEFAULT_OUTDOORS.time } } }, notes };
}

/** Adds zones to scenes that exist: at the usual level in those with a usual name, else as bright as the scene is. */
function joinScenes(document: StudioDocument, placed: PlacedZone[], kindOf: (space: Space) => RoomKind): Pick<StudioDocument, "zones" | "scenes" | "activeSceneId"> {
  const { spaces } = shellOf(document.room);
  const kindFor = ({ roomId }: Zone) => kindOf(spaces.find(({ id }) => id === roomId) ?? spaces[0]);
  const usual = document.scenes.some(({ name }) => LEVELS.some((level) => level.name === name));
  // A home that was lit by hand so far has no scenes to speak of.
  const added: LightingScene[] = usual ? [] : LEVELS.map(({ name }) => ({ id: newId("s"), name, zones: Object.fromEntries(document.zones.map((zone) => [zone.id, { level: startLevel(name, zone.name, kindFor(zone))!, cctK: null, color: null }])) }));
  const scenes = [...added, ...document.scenes].map((scene) => {
    const brightest = Math.max(0, ...document.zones.map(({ id }) => scene.zones[id]?.level ?? 0));
    const own = placed.map(({ zone, layer, space }) => [zone.id, { level: startLevel(scene.name, layer, kindOf(space)) ?? brightest, cctK: null, color: null }] as const);
    return { ...scene, zones: { ...scene.zones, ...Object.fromEntries(own) } };
  });
  return { zones: [...document.zones, ...placed.map(({ zone }) => zone)], scenes, activeSceneId: added[0]?.id ?? document.activeSceneId };
}
