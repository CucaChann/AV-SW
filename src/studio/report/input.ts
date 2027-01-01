/**
 * What every report starts from: each light with its product in words, its
 * zone, and for linear light the lengths that go on the bill of materials.
 * Worked out in one place so the schedules, the driver plan and the loads agree.
 */
import { bundledLibrary } from "../../library/load";
import type { Library } from "../../library/schema";
import type { Catalog } from "../catalog/types";
import { assembleLights, LayerTable, type PlacedRun } from "../light/assemble";
import type { Cable } from "../model/hanging";
import type { Element, Fixture, LedPlacement, LinearRun, Room, StudioDocument, Vec3, Zone } from "../model/types";
import { inSentence, withZoneTitles } from "../model/zones";
import { getElementDefinition } from "../scene/elements";
import { roomOf } from "../scene/roomOf";
import type { SceneGeometry } from "../scene/types";
import { controlText, inchesOf, oneLine, piecesFor, roundTo, SAME_LENGTH_IN, wordList } from "./format";
import { lengthOrder, type LengthMode, type LengthOrder } from "./ordering";
import { productFacts, type ProductFacts } from "./product";

export type ReportOptions = {
  /** Product library with the makers' rules; the one that ships with the app when left out. */
  library?: Library;
  /** Length type to order where a product comes in both. Default: exact. */
  lengthMode?: LengthMode;
  /** Part of every power supply to leave unused, percent, 0 to below 100. A project choice, not a maker's rule. Default: what the room says, else 0. */
  driverReservePct?: number;
};

export type FixtureFacts = { fixture: Fixture; product: ProductFacts; zone: Zone | null };

/** LED in one fixture piece, counted from the start of the run. */
type Cut = { piece: number; ledIn: number };

export type RunFacts = {
  run: LinearRun;
  product: ProductFacts;
  zone: Zone | null;
  /** What the run is mounted on, or "Room". */
  location: string;
  /** Which edge of it, or "Free run". */
  position: string;
  /** The edge it was mounted on no longer exists. */
  detached: boolean;
  start: Vec3;
  end: Vec3;
  /** What it hangs on; empty when it is mounted on something. */
  cables: Cable[];
  /** Channel length as drawn. */
  requestedIn: number;
  order: LengthOrder;
  /** Length type to order; null when the maker doesn't name one. */
  lengthMode: LengthMode | null;
  /** Channel length to order; null when the maker has to confirm it. */
  actualIn: number | null;
  /** Fixture pieces from the start of the run; empty when not known. */
  piecesIn: number[];
  minimumPieces: number | null;
  /** Length to buy when installers cut it to size; null when it arrives as `actualIn`. */
  cutFromIn: number | null;
  /** Lit length, and where it sits; "full" when it fills the channel. */
  ledIn: number;
  placement: LedPlacement;
  /** Lit length in each piece that has any; null when the pieces aren't known. */
  cuts: Cut[] | null;
  /** null when the watts per foot aren't known. */
  watts: number | null;
};

type Dimmed = Pick<FixtureFacts, "product" | "zone">;

/** The product is listed for other control types than its zone has. An empty list means nobody recorded them, which proves nothing. */
export function controlDiffers({ product, zone }: Dimmed) {
  const { controls } = product.family;
  return zone !== null && !product.missing && controls.length > 0 && !controls.includes(zone.control);
}

/** For the order: its code can be for a driver the zone can't dim. Most dimmable lights also work on a plain switch. */
export function controlNotes({ product, zone }: Dimmed): string[] {
  if (zone === null || zone.control === "switched" || product.placeholder || !controlDiffers({ product, zone })) return [];
  return [`Listed for ${wordList(product.family.controls.map(controlText))}, but its zone is set to ${controlText(zone.control)}`];
}

export type ReportInput = {
  document: StudioDocument;
  scene: SceneGeometry;
  library: Library;
  driverReservePct: number;
  fixtures: FixtureFacts[];
  runs: RunFacts[];
};

/** Lit stretch in each fixture piece, for LED that may start or stop partway along. */
function ledCuts(channelIn: number, ledIn: number, placement: LedPlacement, pieces: number[]) {
  const spare = channelIn - ledIn;
  const from = placement === "end" ? spare : placement === "centered" ? spare / 2 : 0;
  const cuts: Cut[] = [];
  let at = 0;
  pieces.forEach((length, index) => {
    const lit = roundTo(Math.min(at + length, from + ledIn) - Math.max(at, from), 3);
    if (lit > 0) cuts.push({ piece: index + 1, ledIn: lit });
    at += length;
  });
  return cuts;
}

function place(room: Room, run: LinearRun, slot: PlacedRun["slot"], elements: Map<string, Element>) {
  // Slot ids are "<owner>/<edge>", so the owner is still known when the edge is gone.
  const owner = run.slotId ? elements.get(run.slotId.slice(0, run.slotId.indexOf("/"))) : undefined;
  const name = owner && (oneLine(owner.name) || getElementDefinition(owner.kind)?.label || "Unnamed element");
  const around = oneLine(roomOf(room, owner ?? run).name);
  return {
    location: around ? (name && !name.toLowerCase().includes(around.toLowerCase()) ? `${around}, ${inSentence(name)}` : name ?? around) : name ?? "Room",
    position: slot?.label ?? "Free run",
    detached: run.slotId !== null && slot === null,
  };
}

function runFacts(
  placed: PlacedRun,
  context: { room: Room; product: ProductFacts; zone: Zone | null; elements: Map<string, Element>; library: Library; lengthMode: LengthMode },
): RunFacts {
  const { run } = placed;
  const { product, zone } = context;
  const requestedIn = inchesOf(placed.length);
  const order = lengthOrder(context.library, product.family, product.option, requestedIn);
  const chosen = order.lengths.find((item) => item.mode === context.lengthMode) ?? order.lengths[0];
  const actualIn = chosen?.lengthIn ?? null;
  const piecesIn = chosen?.piecesIn ?? [];
  const minimumPieces = chosen?.minimumPieces ?? (order.longest ? piecesFor(requestedIn, order.longest.value) : null);

  const channelIn = actualIn ?? requestedIn;
  const drawnLedIn = inchesOf(placed.litLength);
  const ledIn = drawnLedIn >= requestedIn ? channelIn : Math.min(channelIn, drawnLedIn);
  const placement = channelIn - ledIn < SAME_LENGTH_IN ? "full" : run.led;
  const oneCut = (minimumPieces ?? 1) < 2;
  const cuts = piecesIn.length > 0 ? ledCuts(channelIn, ledIn, placement, piecesIn) : oneCut ? [{ piece: 1, ledIn }] : null;

  return {
    run,
    product,
    zone,
    ...place(context.room, run, placed.slot, context.elements),
    start: placed.start,
    end: placed.end,
    cables: placed.cables ?? [],
    requestedIn,
    order,
    lengthMode: chosen?.mode ?? null,
    actualIn,
    piecesIn,
    minimumPieces,
    cutFromIn: chosen?.cutFromIn ?? null,
    ledIn,
    placement,
    cuts,
    watts: product.watts === null ? null : (product.watts * ledIn) / 12,
  };
}

export function reportInput(own: StudioDocument, scene: SceneGeometry, catalog: Catalog, options: ReportOptions = {}): ReportInput {
  // Away from the room, "Downlights" could be anywhere in a home.
  const document = withZoneTitles(own);
  const library = options.library ?? bundledLibrary();
  const plan = assembleLights(document, scene, catalog, new LayerTable());
  const zones = new Map(document.zones.map((zone) => [zone.id, zone]));
  const elements = new Map(document.elements.map((element) => [element.id, element]));
  return {
    document,
    scene,
    library,
    driverReservePct: options.driverReservePct ?? document.driverReservePct ?? 0,
    fixtures: plan.fixtures.map(({ fixture, product }) => ({
      fixture,
      product: productFacts({ library, catalog, files: document.ies, choice: fixture.product, product, perFoot: false }),
      zone: zones.get(fixture.zoneId) ?? null,
    })),
    runs: plan.runs.map((placed) =>
      runFacts(placed, {
        room: document.room,
        product: productFacts({ library, catalog, files: document.ies, choice: placed.run.product, product: placed.product, perFoot: true }),
        zone: zones.get(placed.run.zoneId) ?? null,
        elements,
        library,
        lengthMode: options.lengthMode ?? "exact",
      }),
    ),
  };
}
