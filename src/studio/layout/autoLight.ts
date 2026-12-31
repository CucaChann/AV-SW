/** "Light this room": a complete first layout from what the room contains, by published rules. */
import { commonControl, productFor, standInNotes, type BrandChoice, type LayoutRole } from "../catalog/roles";
import { chosenFamily, resolveProduct } from "../catalog/resolve";
import { tiltLimit, type Catalog, type Citation, type LightFamily, type LightOption } from "../catalog/types";
import { addFixtures, addRun, newId } from "../model/operations";
import type { ControlType, LightingScene, ProductChoice, StudioDocument, Zone } from "../model/types";
import { formatAbout } from "../model/units";
import type { SceneGeometry, SlotKind } from "../scene/types";
import { artLights, downlightGrid, tiltRange, type Spot } from "./assist";
import { ART_AIMING_DEG, LARGE_ART_TWO_LIGHTS, SPACING_CRITERION } from "./rules";
import { spacingCriterion } from "./spacing";

/** One zone per layer. Each holds a single product, because one dimmer can't mix dimming types. */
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

const ORDER: Layer[] = ["Downlights", "Accents", "Grazing", "Cove", "Shelves", "Counters", "Glow", "Low glow"];

/** Starting levels for each layer; every one is meant to be tuned by eye. */
const LEVELS: Array<{ name: string; levels: Record<Layer, number> }> = [
  { name: "Evening", levels: { Downlights: 0.15, Accents: 0.75, Grazing: 0.6, Cove: 0.4, Shelves: 0.6, Counters: 0.4, Glow: 0.5, "Low glow": 0.6 } },
  { name: "Entertain", levels: { Downlights: 0.5, Accents: 1, Grazing: 0.8, Cove: 0.8, Shelves: 0.85, Counters: 0.7, Glow: 0.7, "Low glow": 0.8 } },
  { name: "Bright", levels: { Downlights: 1, Accents: 1, Grazing: 1, Cove: 1, Shelves: 1, Counters: 1, Glow: 1, "Low glow": 1 } },
  { name: "Late night", levels: { Downlights: 0, Accents: 0, Grazing: 0, Cove: 0, Shelves: 0, Counters: 0, Glow: 0.05, "Low glow": 0.25 } },
];

export type AutoLightNote = { text: string; citation?: Citation };

export type AutoLightOptions = { brands?: BrandChoice; /** General downlights as well as the decorative layers. */ downlights?: boolean };

/** Replaces the room's lights, zones and scenes. Existing furniture and finishes stay. */
export function autoLight(
  document: StudioDocument,
  geometry: SceneGeometry,
  catalog: Catalog,
  options: AutoLightOptions = {},
): { document: StudioDocument; notes: AutoLightNote[] } {
  const { brands, downlights = true } = options;
  const { units } = document.view;
  const notes: AutoLightNote[] = [];
  const products = new Map<LayoutRole, ProductChoice>();
  const product = (role: LayoutRole) => {
    let choice = products.get(role);
    if (!choice) products.set(role, (choice = productFor(role, catalog, brands)));
    return choice;
  };

  const zones = new Map<Layer, Zone>();
  const families = new Map<Layer, LightFamily>();
  const zoneFor = (layer: Layer, choice: ProductChoice) => {
    let zone = zones.get(layer);
    if (!zone) {
      const family = chosenFamily(catalog, choice);
      if (family) families.set(layer, family);
      zones.set(layer, (zone = { id: newId("z"), name: layer, control: (family && commonControl([family])) ?? "phase" }));
    }
    return zone;
  };

  let next: StudioDocument = { ...document, fixtures: [], runs: [] };
  const place = (spots: Spot[], choice: ProductChoice, layer: Layer) => {
    const zoneId = zoneFor(layer, choice).id;
    next = addFixtures(next, spots.map((spot) => ({ product: choice, mount: "ceiling", normal: [0, -1, 0], zoneId, ...spot }))).document;
  };

  // Millwork, coves and drapery first: they carry the mood of the room.
  const bySlot = new Map<Layer, number>();
  for (const slot of geometry.slots) {
    const { layer, role } = SLOT_LAYER[slot.kind];
    const choice = product(role);
    next = addRun(next, { product: choice, slot, zoneId: zoneFor(layer, choice).id }).document;
    bySlot.set(layer, (bySlot.get(layer) ?? 0) + 1);
  }
  for (const [layer, count] of bySlot) notes.push({ text: `${layer}: ${count} linear ${count === 1 ? "run" : "runs"} built into the room` });

  // Art and other pieces on the walls.
  let pieces = 0;
  let crossed = 0;
  let halves = 0;
  const aimed: Spot[] = [];
  for (const element of document.elements.filter((item) => item.kind === "art")) {
    const choice = product("accent");
    const family = catalog.get(choice.familyId);
    const option = family?.options.find((item) => item.id === choice.optionId);
    const lights = artLights(document, element, family && option ? tiltLimit({ family, option }).degrees : 0);
    if (!lights) continue;
    // The beam that covers the piece, from the ones this product comes in at about the same output.
    const misfit = (item: LightOption) => Math.abs(item.beamDeg! - lights.beamDeg) + 10 * Math.abs(Math.log2((item.lumens ?? 1) / (option?.lumens ?? 1)));
    // It shares a zone and a color with the others, so it has to dim the same way and come in that color.
    const { control } = zoneFor("Accents", choice);
    const suits = ({ controls = family!.controls, unavailableCctK }: LightOption) =>
      (controls.length === 0 || controls.includes(control)) && !unavailableCctK?.includes(choice.cctK);
    const best = family?.options
      .filter((item) => item.distribution === "spot" && item.form === option?.form && item.beamDeg && (item.lumens || family.review === "generic") && suits(item))
      .reduce((a, b) => (misfit(b) < misfit(a) ? b : a), option!);
    const fitted: ProductChoice = choice.generic
      ? { ...choice, generic: { ...choice.generic, beamDeg: Math.round(Math.min(45, Math.max(12, lights.beamDeg))) } }
      : { ...choice, optionId: best?.id ?? choice.optionId };
    place(lights.spots, fitted, "Accents");
    aimed.push(...lights.spots);
    pieces += 1;
    if (lights.crossed) crossed += 1;
    else if (lights.spots.length > 1) halves += 1;
  }
  if (pieces > 0) notes.push({ text: `Accents: ${pieces} ${pieces === 1 ? "piece" : "pieces"} of art lit at ${tiltRange(aimed)} from straight down`, citation: ART_AIMING_DEG.citation });
  if (crossed > 0) notes.push({ text: `${crossed} wide ${crossed === 1 ? "piece gets" : "pieces get"} two lights with crossed beams`, citation: LARGE_ART_TWO_LIGHTS.citation });
  if (halves > 0) notes.push({ text: `${halves} wide ${halves === 1 ? "piece gets" : "pieces get"} two lights, one for each half. Crossed beams would need more tilt` });

  if (downlights) {
    const choice = product("general");
    const { table } = resolveProduct(catalog, choice, document.ies);
    const grid = downlightGrid(document, { criterion: spacingCriterion(table) });
    const clear = grid.spots.filter((spot) =>
      next.fixtures.every((item) => Math.hypot(item.position[0] - spot.position[0], item.position[2] - spot.position[2]) > 0.35),
    );
    place(clear, choice, "Downlights");
    notes.push({
      text: `Downlights: ${grid.columns} by ${grid.rows} grid; up to ${formatAbout(grid.widest, units, true)} apart stays even with this beam`,
      citation: SPACING_CRITERION.citation,
    });
  }

  if (zones.size === 0) return { document, notes: [{ text: "Nothing to light yet: add art, shelves or a cove, or include downlights" }] };

  notes.push(...standInNotes(families, brands?.color).map((text) => ({ text })));

  const used = ORDER.filter((layer) => zones.has(layer));
  const scenes: LightingScene[] = LEVELS.map(({ name, levels }) => ({
    id: newId("s"),
    name,
    zones: Object.fromEntries(used.map((layer) => [zones.get(layer)!.id, { level: levels[layer], cctK: null, color: null }])),
  }));
  // A room with only downlights still needs something on late at night.
  const late = scenes[scenes.length - 1];
  if (Object.values(late.zones).every((setting) => setting.level === 0)) {
    const softest = zones.get(used.includes("Cove") ? "Cove" : used[used.length - 1])!.id;
    late.zones[softest] = { ...late.zones[softest], level: 0.03 };
  }
  return { document: { ...next, zones: used.map((layer) => zones.get(layer)!), scenes, activeSceneId: scenes[0].id }, notes };
}
