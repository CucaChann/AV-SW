/** Connected load by control zone, for sizing dimmers and for the energy form. */
import type { Catalog } from "../catalog/types";
import type { StudioDocument, Zone } from "../model/types";
import { METERS_PER_FOOT, type UnitSystem } from "../model/units";
import { shellOf } from "../scene/shell";
import type { SceneGeometry } from "../scene/types";
import { controlFindings, type Finding } from "./findings";
import { zoneLabel } from "./format";
import { reportInput, type ReportInput, type ReportOptions } from "./input";

export type Load = {
  fixtureCount: number;
  fixtureWatts: number;
  runCount: number;
  /** Channel length of the linear light, metres. */
  runLength: number;
  runWatts: number;
  /** Fixtures and linear light together, without the lights in `unknown`. */
  watts: number;
  /** Marks of lights whose watts aren't known. */
  unknown: string[];
  /** Marks of placeholders: their watts count, but change with the product that gets picked. */
  placeholders: string[];
};

export type ZoneLoad = Load & {
  /** null for lights that aren't on any zone. */
  zone: Zone | null;
  zoneName: string;
};

export type LoadSummary = {
  /** Every zone in the design, empty ones too. */
  zones: ZoneLoad[];
  total: Load;
  /** Square metres. */
  floorArea: number;
  wattsPerSquareMeter: number;
  wattsPerSquareFoot: number;
  /** Zones whose control type doesn't match what is on them. */
  findings: Finding[];
  /** Uses numbers a person hasn't compared with the source yet. */
  unverified: boolean;
  units: UnitSystem;
};

const emptyLoad = (): Load => ({
  fixtureCount: 0,
  fixtureWatts: 0,
  runCount: 0,
  runLength: 0,
  runWatts: 0,
  watts: 0,
  unknown: [],
  placeholders: [],
});

function addUp(input: Pick<ReportInput, "fixtures" | "runs">): Load {
  const load = emptyLoad();
  for (const { fixture, product } of input.fixtures) {
    load.fixtureCount += 1;
    if (product.placeholder) load.placeholders.push(fixture.tag);
    if (product.watts === null) load.unknown.push(fixture.tag);
    else load.fixtureWatts += product.watts;
  }
  for (const { run, product, watts, start, end } of input.runs) {
    load.runCount += 1;
    load.runLength += Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    if (product.placeholder) load.placeholders.push(run.tag);
    if (watts === null) load.unknown.push(run.tag);
    else load.runWatts += watts;
  }
  load.watts = load.fixtureWatts + load.runWatts;
  return load;
}

export function summarizeLoads(input: ReportInput): LoadSummary {
  const { zones, room, view } = input.document;
  const onZone = (zone: Zone | null): ZoneLoad => ({
    ...addUp({
      fixtures: input.fixtures.filter((facts) => facts.zone === zone),
      runs: input.runs.filter((facts) => facts.zone === zone),
    }),
    zone,
    zoneName: zoneLabel(zone),
  });
  const loose = onZone(null);
  const total = addUp(input);
  const floorArea = shellOf(room).spaces.reduce((sum, { size }) => sum + size, 0);
  const wattsPerSquareMeter = floorArea > 0 ? total.watts / floorArea : 0;
  return {
    zones: [...zones.map(onZone), ...(loose.fixtureCount + loose.runCount > 0 ? [loose] : [])],
    total,
    floorArea,
    wattsPerSquareMeter,
    wattsPerSquareFoot: wattsPerSquareMeter * METERS_PER_FOOT * METERS_PER_FOOT,
    findings: controlFindings(input),
    unverified: [...input.fixtures, ...input.runs].some(({ product }) => product.unverified),
    units: view.units,
  };
}

/** Watts, fixtures and linear length for every zone and for the room. */
export function loadSummary(document: StudioDocument, scene: SceneGeometry, catalog: Catalog, options?: ReportOptions): LoadSummary {
  return summarizeLoads(reportInput(document, scene, catalog, options));
}
