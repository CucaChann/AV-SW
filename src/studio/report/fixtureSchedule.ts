/** Fixture schedule: one row per type, with how many there are and where. */
import type { Catalog, Citation } from "../catalog/types";
import type { ControlType, StudioDocument } from "../model/types";
import type { SceneGeometry } from "../scene/types";
import { groupBy, lightList, oneLine, sortTags, typeMark, unique, zoneLabel } from "./format";
import { mountingText } from "./heights";
import { controlNotes, reportInput, type FixtureFacts, type ReportInput, type ReportOptions } from "./input";
import type { NumbersFrom, OrderingFacts } from "./product";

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
  /** Where it sits, and how high: "In the wall, middle 12" above the floor". */
  mounting: string;
  /** Delivered lumens each; null when nobody printed them. */
  lumens: number | null;
  watts: number | null;
  quantity: number;
  totalWatts: number | null;
  /** D1, D2 ... */
  tags: string[];
  fixtureIds: string[];
  zones: string[];
  /** Control types of those zones: one for a real product, none without a zone. */
  controls: ControlType[];
  notes: string[];
  ordering: OrderingFacts;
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

/** What can be said of each fixture of one type; each text says which fixtures it is for unless it is for all of them. */
function saidOf(group: FixtureFacts[], textOf: (facts: FixtureFacts) => string) {
  const said = group.map((facts) => ({ tag: facts.fixture.tag, text: textOf(facts) }));
  return groupBy(
    said.filter(({ text }) => text !== ""),
    ({ text }) => text,
  ).map((same) => (same.length === group.length ? same[0].text : `${lightList(same.map(({ tag }) => tag))}: ${same[0].text}`));
}

/** Notes typed on fixtures. */
const typedNotes = (group: FixtureFacts[]) => saidOf(group, ({ fixture }) => oneLine(fixture.notes));

/** Every control type needs its own driver, so it gets its own row. A placeholder isn't ordered; its row is split once the real product is picked. */
const rowKey = ({ product, zone }: FixtureFacts) => JSON.stringify([product.key, product.placeholder ? null : zone?.control ?? ""]);

export function scheduleFixtures(input: ReportInput): FixtureSchedule {
  const rows = groupBy(input.fixtures, rowKey).map((group, index): FixtureScheduleRow => {
    const { product } = group[0];
    const used = new Set(group.map(({ zone }) => zone));
    const zones = [...input.document.zones, null].filter((zone) => used.has(zone));
    return {
      mark: typeMark(index),
      brand: product.brand,
      product: product.name,
      option: product.optionText,
      orderCode: product.orderCode,
      cct: product.cct,
      cri: product.cri,
      finish: product.finish,
      mounting: saidOf(group, (facts) => mountingText(facts, input.document.room, input.document.view.units)).join("; "),
      lumens: product.lumens,
      watts: product.watts,
      quantity: group.length,
      totalWatts: product.watts === null ? null : product.watts * group.length,
      tags: sortTags(group.map(({ fixture }) => fixture.tag)),
      fixtureIds: group.map(({ fixture }) => fixture.id),
      zones: unique(zones.map(zoneLabel)),
      controls: unique(zones.flatMap((zone) => zone?.control ?? [])),
      notes: [...controlNotes(group[0]), ...product.notes, ...typedNotes(group)],
      ordering: product.ordering,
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

/** Fixtures grouped by type: same product, option, color temperature, finish, IES file and control type. */
export function fixtureSchedule(
  document: StudioDocument,
  scene: SceneGeometry,
  catalog: Catalog,
  options?: ReportOptions,
): FixtureSchedule {
  return scheduleFixtures(reportInput(document, scene, catalog, options));
}
