/** Fixture schedule: one row per type, with how many there are and where. */
import type { Catalog, Citation } from "../catalog/types";
import type { StudioDocument } from "../model/types";
import type { SceneGeometry } from "../scene/types";
import { groupBy, lightList, oneLine, sortTags, typeMark, unique, zoneLabel } from "./format";
import { reportInput, type FixtureFacts, type ReportInput, type ReportOptions } from "./input";
import type { NumbersFrom } from "./product";

export type FixtureScheduleRow = {
  /** Type mark: A, B, C ... */
  mark: string;
  brand: string;
  product: string;
  /** Beam, output or lens. */
  option: string;
  /** As printed by the maker; empty when the catalog has none. */
  orderCode: string;
  cct: string;
  cri: number | null;
  finish: string;
  /** Delivered lumens each; null when nobody printed them. */
  lumens: number | null;
  watts: number | null;
  quantity: number;
  totalWatts: number | null;
  /** D1, D2 ... */
  tags: string[];
  fixtureIds: string[];
  zones: string[];
  notes: string[];
  assumptions: string[];
  citations: Citation[];
  /** Stands in for a product still to be picked, also when an IES file gives it real numbers. */
  placeholder: boolean;
  numbersFrom: NumbersFrom;
  /** Name of the loaded IES file, when the numbers come from one. */
  iesFile: string;
  /** Catalog numbers a person hasn't compared with the source yet. */
  unverified: boolean;
};

export type FixtureSchedule = {
  rows: FixtureScheduleRow[];
  quantity: number;
  /** Without the types whose watts aren't known. */
  totalWatts: number;
};

/** Notes typed on fixtures of one type; each says which fixtures it is for unless it is for all of them. */
function typedNotes(group: FixtureFacts[]) {
  const written = group.map(({ fixture }) => ({ tag: fixture.tag, text: oneLine(fixture.notes) }));
  return groupBy(
    written.filter(({ text }) => text !== ""),
    ({ text }) => text,
  ).map((same) => (same.length === group.length ? same[0].text : `${lightList(same.map(({ tag }) => tag))}: ${same[0].text}`));
}

export function scheduleFixtures(input: ReportInput): FixtureSchedule {
  const zoneNames = [...input.document.zones, null].map(zoneLabel);
  const rows = groupBy(input.fixtures, ({ product }) => product.key).map((group, index): FixtureScheduleRow => {
    const { product } = group[0];
    const used = new Set(group.map(({ zone }) => zoneLabel(zone)));
    return {
      mark: typeMark(index),
      brand: product.brand,
      product: product.name,
      option: product.optionText,
      orderCode: product.orderCode,
      cct: product.cct,
      cri: product.cri,
      finish: product.finish,
      lumens: product.lumens,
      watts: product.watts,
      quantity: group.length,
      totalWatts: product.watts === null ? null : product.watts * group.length,
      tags: sortTags(group.map(({ fixture }) => fixture.tag)),
      fixtureIds: group.map(({ fixture }) => fixture.id),
      zones: unique(zoneNames).filter((name) => used.has(name)),
      notes: [...product.notes, ...typedNotes(group)],
      assumptions: product.assumptions,
      citations: product.citations,
      placeholder: product.placeholder,
      numbersFrom: product.numbersFrom,
      iesFile: product.iesFile,
      unverified: product.unverified,
    };
  });
  return {
    rows,
    quantity: rows.reduce((sum, row) => sum + row.quantity, 0),
    totalWatts: rows.reduce((sum, row) => sum + (row.totalWatts ?? 0), 0),
  };
}

/** Fixtures grouped by type: same product, option, color temperature, finish and IES file. */
export function fixtureSchedule(
  document: StudioDocument,
  scene: SceneGeometry,
  catalog: Catalog,
  options?: ReportOptions,
): FixtureSchedule {
  return scheduleFixtures(reportInput(document, scene, catalog, options));
}
