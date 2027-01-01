/** Linear light bill of materials, laid out the way linear lighting makers take orders. */
import type { Catalog, Citation } from "../catalog/types";
import type { StudioDocument } from "../model/types";
import type { UnitSystem } from "../model/units";
import type { SceneGeometry } from "../scene/types";
import { planDrivers, type DriverPlan } from "./driverPlan";
import { groupBy, lengthText, oneLine, preciseLengthText, sortTags, tagList, unique, wholeFeet, zoneLabel } from "./format";
import { lineMountingText } from "./heights";
import { controlNotes, reportInput, type ReportInput, type ReportOptions, type RunFacts } from "./input";
import { uniqueCitations } from "./library";
import { isFixedLength, type LengthMode, type OrderableLength } from "./ordering";
import { describeProduct, type NumbersFrom, type OrderingFacts } from "./product";

/** Lengths, feet and watts are for one run; `totalFeet` is for the whole row. */
export type LinearScheduleRow = {
  item: number;
  /** What the run is mounted on, or "Room". */
  location: string;
  /** Which edge of it, or "Free run". */
  position: string;
  description: string;
  requestedIn: number;
  quantity: number;
  /** As printed by the maker; empty when the catalog has none. */
  partNumber: string;
  /** The length for every type the maker offers; `actualIn` is the one being ordered. */
  lengthOptions: OrderableLength[];
  /** null when the maker doesn't name a length type. */
  lengthMode: LengthMode | null;
  /** null when the maker has to confirm it. */
  actualIn: number | null;
  /** Fixture pieces from the start of the run; empty when not known. */
  piecesIn: number[];
  /** LED length when it fills the channel or sits in the middle of it. */
  tapeCenteredIn: number | null;
  /** LED length when it sits against one end. */
  tapeOffsetIn: number | null;
  offsetPosition: "start" | "end" | null;
  watts: number | null;
  /** Of LED, not channel. */
  feet: number;
  /** Every cut rounded up to a whole foot; null when the cuts aren't known. */
  roundedFeet: number | null;
  totalFeet: number | null;
  powerSupply: string;
  notes: string[];
  ordering: OrderingFacts;
  tags: string[];
  runIds: string[];
  zoneName: string;
  /** Stands in for a product still to be picked, also when an IES file gives it real numbers. */
  placeholder: boolean;
  numbersFrom: NumbersFrom;
  /** What the catalog says about numbers the sheet doesn't print outright. How a beam was rebuilt isn't here: it doesn't change an order. */
  assumptions: string[];
  citations: Citation[];
  /** Uses numbers a person hasn't compared with the source yet. */
  unverified: boolean;
};

export type LinearSchedule = {
  rows: LinearScheduleRow[];
  /** Units the room is worked in; lengths inside the notes already use them. */
  units: UnitSystem;
};

/** "2 pieces: 10' + 9' 11"", or "8 pieces of 12"". */
function piecesText(piecesIn: number[], units: UnitSystem) {
  const lengths = piecesIn.map((piece) => lengthText(piece, units));
  return unique(lengths).length > 1 ? `${lengths.length} pieces: ${lengths.join(" + ")}` : `${lengths.length} pieces of ${lengths[0]}`;
}

/** What the length on the order still needs, in words. */
function lengthNotes(facts: RunFacts, units: UnitSystem) {
  const { product, order, requestedIn, actualIn, piecesIn, minimumPieces, cutFromIn, lengthMode } = facts;
  const { shortest, longest, lengths } = order;
  const notes: string[] = [];
  if (requestedIn <= 0) return ["The run has no length"];
  if (actualIn !== null) {
    if (actualIn < requestedIn) notes.push(`Shortened from ${preciseLengthText(requestedIn, units)} to a length ${product.maker} makes`);
    if (piecesIn.length > 1) notes.push(piecesText(piecesIn, units));
    if (piecesIn.length > 1 && isFixedLength(order) && product.orderCode) notes.push("The part # is for one piece");
    if (cutFromIn !== null) notes.push(`Order ${lengthText(cutFromIn, units)} and cut it on site`);
  } else {
    if (shortest && requestedIn < shortest.value) notes.push(`Shorter than the ${lengthText(shortest.value, units)} minimum`);
    if (longest && (minimumPieces ?? 1) > 1) notes.push(`Needs at least ${minimumPieces} pieces of up to ${lengthText(longest.value, units)}`);
    notes.push(`Confirm the length with ${product.maker}`);
  }
  if (lengthMode === "exact" && lengths.some((item) => item.mode === "optimal" && item.lengthIn === null)) {
    notes.push(`The Optimal length has to come from ${product.maker}`);
  }
  return notes;
}

/** Which end of the channel holds the LED, by compass or height, because "start" means nothing on site. */
function ledEnd({ start, end, placement }: RunFacts) {
  if (placement !== "start" && placement !== "end") return [];
  const directions = [
    { along: end[0] - start[0], from: "west", to: "east" },
    { along: end[2] - start[2], from: "north", to: "south" },
    { along: end[1] - start[1], from: "bottom", to: "top" },
  ];
  const { along, from, to } = directions.reduce((a, b) => (Math.abs(b.along) > Math.abs(a.along) ? b : a));
  return [`LED sits at the ${along > 0 === (placement === "start") ? from : to} end`];
}

/** Text of the power supply column for each run. */
function supplyTexts({ groups }: DriverPlan) {
  const texts = new Map<string, string>();
  for (const { status, supplies, runIds, maker } of groups) {
    for (const id of runIds) {
      const mine = supplies.filter((supply) => supply.outputs.some((output) => output.loads.some((load) => load.runId === id)));
      const text = mine.map(({ mark, brand, model, capacityW }) => `${mark}: ${brand} ${model}, ${capacityW} W`).join("; ");
      texts.set(id, text || (status === "no-load" || status === "sized" ? "None needed" : `Choose with ${maker}`));
    }
  }
  return texts;
}

type Line = { facts: RunFacts; powerSupply: string; notes: string[] };

/** Everything that has to be the same before two runs can share a row. The lean isn't: it changes the aim, not the order. */
const rowKey = ({ facts, powerSupply, notes }: Line) =>
  JSON.stringify([
    facts.location,
    facts.position,
    facts.product.key,
    facts.zone?.id ?? null,
    facts.requestedIn,
    facts.actualIn,
    facts.piecesIn,
    facts.ledIn,
    facts.placement,
    powerSupply,
    notes,
  ]);

export function scheduleRuns(input: ReportInput, plan: DriverPlan = planDrivers(input)): LinearSchedule {
  const { units } = input.document.view;
  const supplies = supplyTexts(plan);
  const lines = input.runs.map((facts): Line => ({
    facts,
    powerSupply: supplies.get(facts.run.id) ?? "",
    notes: [
      ...(facts.cables.length > 0 ? [lineMountingText(facts, units)] : []),
      ...controlNotes(facts),
      ...(facts.detached ? ["The edge it was mounted on is gone"] : []),
      ...lengthNotes(facts, units),
      ...ledEnd(facts),
      ...(facts.product.placeholder ? ["Placeholder product"] : []),
      ...(facts.product.iesFile ? [`IES file: ${facts.product.iesFile}`] : []),
      ...facts.product.notes,
      ...(oneLine(facts.run.notes) ? [oneLine(facts.run.notes)] : []),
    ],
  }));

  // Runs on the same piece of millwork stay together, in the order they were drawn.
  const rows = groupBy(lines, ({ facts }) => facts.location)
    .flatMap((place) => groupBy(place, rowKey))
    .map((same, index): LinearScheduleRow => {
      const { facts, powerSupply, notes } = same[0];
      const { product, placement, ledIn, cuts, order } = facts;
      const tags = sortTags(same.map((line) => line.facts.run.tag));
      const offset = placement === "start" || placement === "end";
      const roundedFeet = cuts && cuts.reduce((sum, cut) => sum + wholeFeet(cut.ledIn), 0);
      const zoneName = zoneLabel(facts.zone);
      return {
        item: index + 1,
        location: facts.location,
        position: facts.position,
        description: describeProduct(product, true),
        requestedIn: facts.requestedIn,
        quantity: same.length,
        partNumber: product.orderCode,
        lengthOptions: order.lengths,
        lengthMode: facts.lengthMode,
        actualIn: facts.actualIn,
        piecesIn: facts.piecesIn,
        tapeCenteredIn: offset ? null : ledIn,
        tapeOffsetIn: offset ? ledIn : null,
        offsetPosition: offset ? placement : null,
        watts: facts.watts,
        feet: ledIn / 12,
        roundedFeet,
        totalFeet: roundedFeet === null ? null : roundedFeet * same.length,
        powerSupply,
        notes: [...(tagList(tags) ? [tagList(tags)] : []), facts.zone ? `Zone: ${zoneName}` : zoneName, ...notes],
        ordering: product.ordering,
        tags,
        runIds: same.map((line) => line.facts.run.id),
        zoneName,
        placeholder: product.placeholder,
        numbersFrom: product.numbersFrom,
        assumptions: product.assumptions.filter((assumption) => product.option.assumptions?.includes(assumption)),
        citations: uniqueCitations([...product.citations, ...order.citations]),
        unverified: product.unverified || order.unverified,
      };
    });
  return { rows, units };
}

/** Some light in the room is sold in more than one length type, so somebody has to pick one. */
export const hasLengthChoice = ({ rows }: LinearSchedule) => rows.some(({ lengthOptions }) => lengthOptions.length > 1);

/** Linear bill of materials: one row per run, or per set of identical runs. */
export function linearSchedule(
  document: StudioDocument,
  scene: SceneGeometry,
  catalog: Catalog,
  options?: ReportOptions,
): LinearSchedule {
  return scheduleRuns(reportInput(document, scene, catalog, options));
}
