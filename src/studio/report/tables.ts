/**
 * The reports as tables: text ready to show or print, and the same cells for a
 * spreadsheet with numbers left as numbers.
 */
import type { Citation } from "../catalog/types";
import type { Zone } from "../model/types";
import { formatInches, METERS_PER_FOOT, toFeet, type UnitSystem } from "../model/units";
import { encodeCsv, type CsvCell } from "./csv";
import type { DeviceSchedule, DeviceScheduleRow } from "./deviceSchedule";
import type { DriverGroup, DriverLoad, DriverOutput, DriverPlan, DriverSupply } from "./driverPlan";
import type { Finding, Severity } from "./findings";
import type { FixtureSchedule, FixtureScheduleRow } from "./fixtureSchedule";
import {
  capitalize,
  controlText,
  decimal,
  groupBy,
  lightList,
  millimeters,
  oneLine,
  rangeList,
  roundTo,
  sentences,
  tagList,
  unique,
  wordList,
} from "./format";
import { citationText, uniqueCitations } from "./library";
import type { LinearSchedule, LinearScheduleRow } from "./linearSchedule";
import type { LoadSummary, ZoneLoad } from "./loadSummary";
import type { CodeStatus } from "./product";

export type TableColumn = { key: string; label: string; align: "left" | "right" };

export type ReportTable = {
  title: string;
  columns: TableColumn[];
  /** Text ready to show, one entry per column; empty where nothing is known. */
  rows: string[][];
  /** What to say instead of a table without rows. */
  empty: string;
  /** Closing row with sums; null for tables that don't add up. */
  total: string[] | null;
  /** What to know before ordering: what is still open, and what the numbers leave out. */
  footnotes: string[];
  /** Where it was printed, a line for every document. */
  sources: string[];
  /** Header, rows and sums for a spreadsheet. */
  csv: CsvCell[][];
};

/** A column reads one value from a row; a number then prints one way on paper and another in a spreadsheet. */
type Column<Row> = TableColumn & {
  read: (row: Row) => CsvCell;
  show: (value: number) => string;
  store: (value: number) => number;
};

function columnsFor<Row>(units: UnitSystem = "imperial") {
  const number = (key: string, label: string, read: (row: Row) => number | null, digits = 0): Column<Row> => ({
    key,
    label,
    align: "right",
    read,
    show: (value) => decimal(value, digits),
    store: (value) => roundTo(value, digits),
  });
  return {
    number,
    text: (key: string, label: string, read: (row: Row) => string): Column<Row> => ({ ...number(key, label, () => null), align: "left", read }),
    /** Inches: sixteenths on paper, decimals in a spreadsheet. Metric rooms: whole millimetres in both. */
    length: (key: string, label: string, read: (row: Row) => number | null): Column<Row> =>
      units === "imperial"
        ? { ...number(key, `${label} (in)`, read, 2), show: formatInches }
        : { ...number(key, `${label} (mm)`, read), show: (value) => String(millimeters(value)), store: millimeters },
  };
}

function buildTable<Row>(input: {
  title: string;
  columns: Column<Row>[];
  rows: Row[];
  /** By column key; the first column says "Total". */
  sums?: Record<string, number>;
  empty: string;
  footnotes: string[];
  sources?: string[];
}): ReportTable {
  const { title, columns, rows, sums, empty, footnotes, sources = [] } = input;
  const cells = rows.map((row) => columns.map((column) => column.read(row)));
  const total = sums && rows.length > 0 ? columns.map(({ key }, index) => (index === 0 ? "Total" : sums[key] ?? null)) : null;
  const shown = (row: CsvCell[]) => row.map((cell, index) => (typeof cell === "number" ? columns[index].show(cell) : cell ?? ""));
  const stored = (row: CsvCell[]) => row.map((cell, index) => (typeof cell === "number" ? columns[index].store(cell) : cell));
  return {
    title,
    columns: columns.map(({ key, label, align }) => ({ key, label, align })),
    rows: cells.map(shown),
    empty,
    total: total && shown(total),
    footnotes: rows.length > 0 ? footnotes : [],
    sources: rows.length > 0 ? sources : [],
    csv: [columns.map(({ label }) => label), ...cells.map(stored), ...(total ? [stored(total)] : [])],
  };
}

/**
 * The table as a file. The footnotes and sources come after a blank line, so a
 * schedule that travels alone still says which numbers are placeholders or unchecked.
 */
export function toCsv(table: ReportTable, { footnotes = true }: { footnotes?: boolean } = {}) {
  const below = footnotes ? [...table.footnotes, ...table.sources].map((note) => [note]) : [];
  return encodeCsv([...table.csv, ...(below.length > 0 ? [[], ...below] : [])]);
}

const UNCHECKED = "nobody has compared these numbers with the manufacturer's documents yet";
/** For a table whose numbers can't be told apart by row. */
const DATA_UNCHECKED = `Product data: ${UNCHECKED}.`;
/** The catalog has one code per option, so it can't follow every choice. Many makers number the parts of a downlight one by one. */
const CODE_FIXED =
  "the order code is the one listed for the option, sometimes only for the LED module. Beam, trim, housing and driver can need codes of their own. " +
  "Check the color temperature, finish, location rating (dry, damp or wet) and driver or dimming type before ordering";
/** A linear part # also names the clip or channel and the rating it was tested with, which nobody chooses here, and can stop before the wiring and the length. */
const PART_FIXED =
  "the part # is the one listed for the option, and the full one can be longer. " +
  "Check its color temperature, finish, mounting, length, location rating (dry, damp or wet) and wire feed before ordering";
const LENGTH_OPEN = "no length from the product library, so the actual run length is left open";
const PIECES_OPEN = "the length of each piece isn't known, so the feet can't be rounded up yet";
const TYPE_OPEN = "the product library names no length type. If the maker sells both Optimal and Exact lengths, choose one on the order";

/** Turns rows into the words a footnote names them by: "A to F, H". */
type Names<Row> = (about: readonly Row[]) => string;

function namesFor<Row>(rows: readonly Row[], name: (row: Row) => string): Names<Row> {
  return (about) => rangeList(about.map(name), (index) => rows.indexOf(about[index + 1]) === rows.indexOf(about[index]) + 1);
}

/** Which rows a caveat is about, "A, B: ..."; nothing when it is about none. */
function caveat<Row>(rows: readonly Row[], names: Names<Row>, applies: (row: Row) => boolean, note: string) {
  const about = rows.filter(applies);
  return about.length > 0 ? [sentences([`${names(about)}: ${note}`])] : [];
}

/** Remarks that rows can share, each with the rows it is about. */
const remarkCaveats = <Row,>(rows: readonly Row[], names: Names<Row>, remarks: (row: Row) => readonly string[]) =>
  unique(rows.flatMap(remarks)).flatMap((remark) => caveat(rows, names, (row) => remarks(row).includes(remark), remark));

/** Nobody says here how wet a place gets, so the ratings are listed to choose from. */
function ratingCaveat<Row extends Pick<FixtureScheduleRow, "ordering">>(rows: readonly Row[], names: Names<Row>) {
  const rated = groupBy(
    rows.filter(({ ordering }) => ordering.ratings.length > 0),
    ({ ordering }) => wordList(ordering.ratings),
  ).map((same) => `${names(same)}: ${wordList(same[0].ordering.ratings)}`);
  if (rated.length === 0) return [];
  return [`Location ratings the makers list (${rated.join("; ")}). Check what the place needs: a rating can take its own version, lens or trim.`];
}

/** What the maker needs besides the row itself. `code` is what the table calls a code, `check` what its codes leave open. */
function orderingCaveats<Row extends Pick<FixtureScheduleRow, "ordering">>(rows: readonly Row[], names: Names<Row>, code: string, check: string) {
  const first: Names<Row> = (some) => capitalize(names(some));
  const about = (statuses: CodeStatus[], note: string) => caveat(rows, first, ({ ordering }) => statuses.includes(ordering.code), note);
  return [
    ...about(["missing"], `the product library has no ${code}. Get it from the maker`),
    ...about(["package"], `the package only names the output. Get the full ${code} from the maker`),
    ...about(["shared"], `other versions have the same ${code}, so it doesn't say which one to send. Write the version on the order as well`),
    ...about(["listed", "shared"], check),
    ...remarkCaveats(rows, first, ({ ordering: { supply } }) => (supply === null ? [] : [`order the power supply too (${supply})`])),
    ...remarkCaveats(rows, first, ({ ordering }) => ordering.remarks),
    ...ratingCaveat(rows, names),
  ];
}

/** An IES file gives a placeholder real numbers, but still no product to order. */
const placeholderCaveats = <Row extends Pick<FixtureScheduleRow, "placeholder" | "numbersFrom">>(rows: readonly Row[], names: Names<Row>) =>
  [false, true].flatMap((fromFile) =>
    caveat(
      rows,
      names,
      (row) => row.placeholder && (row.numbersFrom === "ies") === fromFile,
      `placeholder with ${fromFile ? "numbers from an IES file" : "typed-in numbers"}. Pick the real product before ordering`,
    ),
  );

/** One line for every document; when rows don't all use the same places in it, each place says whose it is. */
function sourcesFor<Row>(rows: readonly Row[], names: Names<Row>, citations: (row: Row) => Citation[]) {
  const uses = rows.flatMap((row) => citations(row).map((citation) => ({ row, citation })));
  const rowsOf = (some: typeof uses) => unique(some.map(({ row }) => row));
  return groupBy(uses, ({ citation }) => JSON.stringify([citation.title, citation.url])).map((document) => {
    const { citation } = document[0];
    const all = rowsOf(document);
    const places = groupBy(document, (use) => use.citation.locator).filter(([use]) => use.citation.locator !== "");
    const about = `Source for ${names(all)}`;
    if (places.every((some) => rowsOf(some).length === all.length)) {
      return `${about}: ${citationText({ ...citation, locator: places.map(([use]) => use.citation.locator).join("; ") })}`;
    }
    const where = places.map((some) => `${names(rowsOf(some))}: ${some[0].citation.locator}`);
    return `${about}: ${citationText({ ...citation, locator: "" })} (${where.join("; ")})`;
  });
}

/** The same for a table whose numbers can't be told apart by row. */
const sourcesOf = (citations: Citation[]) =>
  groupBy(uniqueCitations(citations), ({ title, url }) => JSON.stringify([title, url])).map(
    (places) => `Source: ${citationText({ ...places[0], locator: places.map(({ locator }) => locator).filter(Boolean).join("; ") })}`,
  );

function numbersFromText({ numbersFrom, iesFile }: Pick<FixtureScheduleRow, "numbersFrom" | "iesFile">) {
  switch (numbersFrom) {
    case "ies":
      return `IES file ${iesFile}`.trim();
    case "sheet":
      return "Manufacturer";
    case "placeholder":
      return "Placeholder";
    case "uncited":
      return "Catalog, no source";
    case "missing":
      return "Not known";
  }
}

export function fixtureScheduleTable({ rows, quantity, totalWatts }: FixtureSchedule): ReportTable {
  const marks = namesFor(rows, (row) => row.mark);
  const { number, text } = columnsFor<FixtureScheduleRow>();
  return buildTable({
    title: "Fixture schedule",
    columns: [
      text("mark", "Type", (row) => row.mark),
      text("brand", "Brand", (row) => row.brand),
      text("product", "Product", (row) => row.product),
      text("option", "Option", (row) => row.option),
      text("orderCode", "Order code", (row) => row.orderCode),
      text("cct", "CCT", (row) => row.cct),
      number("cri", "CRI", (row) => row.cri, 1),
      text("finish", "Finish", (row) => row.finish),
      text("mounting", "Mounting", (row) => row.mounting),
      number("lumens", "Lumens each", (row) => row.lumens),
      number("watts", "Watts each", (row) => row.watts, 2),
      number("quantity", "Qty", (row) => row.quantity),
      number("totalWatts", "Total watts", (row) => row.totalWatts, 1),
      text("tags", "Tags", (row) => tagList(row.tags)),
      text("zones", "Zones", (row) => row.zones.join(", ")),
      text("control", "Control", (row) => capitalize(wordList(row.controls.map(controlText)))),
      text("numbersFrom", "Numbers from", numbersFromText),
      text("notes", "Notes", (row) => sentences(row.notes)),
    ],
    rows,
    sums: { quantity, totalWatts },
    empty: "There are no fixtures here yet.",
    footnotes: [
      ...placeholderCaveats(rows, marks),
      ...caveat(rows, marks, (row) => row.watts === null, "no watts are listed, so the total leaves them out"),
      ...orderingCaveats(rows, marks, "order code", CODE_FIXED),
      ...remarkCaveats(rows, marks, (row) => row.assumptions),
      ...caveat(rows, marks, (row) => row.unverified, UNCHECKED),
    ],
    sources: sourcesFor(rows, marks, (row) => row.citations),
  });
}

export function linearScheduleTable({ rows, units }: LinearSchedule): ReportTable {
  const numbers = namesFor(rows, (row) => String(row.item));
  const items: Names<LinearScheduleRow> = (about) => `${about.length > 1 ? "items" : "item"} ${numbers(about)}`;
  const itemsFirst: Names<LinearScheduleRow> = (about) => capitalize(items(about));
  const { number, text, length } = columnsFor<LinearScheduleRow>(units);
  return buildTable({
    title: "Linear light schedule",
    columns: [
      number("item", "Item no.", (row) => row.item),
      text("location", "Location", (row) => row.location),
      text("position", "Location within area", (row) => row.position),
      text("description", "Description", (row) => row.description),
      length("requested", "Requested run length", (row) => row.requestedIn),
      number("quantity", "Qty", (row) => row.quantity),
      text("partNumber", "Product part #", (row) => row.partNumber),
      text("lengthMode", "Optimal/Exact", (row) => capitalize(row.lengthMode ?? "")),
      length("actual", "Actual run length", (row) => row.actualIn),
      length("tapeCentered", "LED tape length centered", (row) => row.tapeCenteredIn),
      length("tapeOffset", "LED tape length offset", (row) => row.tapeOffsetIn),
      text("offsetPosition", "Offset position", (row) => capitalize(row.offsetPosition ?? "")),
      number("watts", "Run watts", (row) => row.watts, 1),
      number("feet", "Ft", (row) => row.feet, 2),
      number("roundedFeet", "Rounded-up ft", (row) => row.roundedFeet),
      number("totalFeet", "Total ft", (row) => row.totalFeet),
      text("powerSupply", "Power supply", (row) => row.powerSupply),
      text("notes", "Notes", (row) => sentences(row.notes)),
    ],
    rows,
    empty: "There is no linear light here yet.",
    footnotes: [
      "Ft is the length of the LED, not of the channel. Every cut is rounded up to the next whole foot.",
      ...caveat(rows, itemsFirst, (row) => row.actualIn === null, LENGTH_OPEN),
      ...caveat(rows, itemsFirst, (row) => row.roundedFeet === null, PIECES_OPEN),
      ...caveat(rows, itemsFirst, (row) => row.ordering.code !== "open" && row.lengthMode === null, TYPE_OPEN),
      ...orderingCaveats(rows, items, "part #", PART_FIXED),
      ...caveat(rows, itemsFirst, (row) => row.watts === null, "no watts are listed"),
      ...placeholderCaveats(rows, itemsFirst),
      ...remarkCaveats(rows, itemsFirst, (row) => row.assumptions),
      ...caveat(rows, itemsFirst, (row) => row.unverified, UNCHECKED),
    ],
    sources: sourcesFor(rows, items, (row) => row.citations),
  });
}

export function deviceScheduleTable({ rows, quantity, units }: DeviceSchedule): ReportTable {
  const { number, text, length } = columnsFor<DeviceScheduleRow>(units);
  return buildTable({
    title: "Device schedule",
    columns: [
      text("device", "Device", (row) => row.device),
      text("details", "Details", (row) => row.details),
      text("finish", "Finish", (row) => row.finish),
      number("quantity", "Qty", (row) => row.quantity),
      length("height", "Height", (row) => row.heightIn),
      text("place", "On", (row) => row.place),
      text("names", "Names", (row) => row.names.join(", ")),
    ],
    rows,
    sums: { quantity },
    empty: "There are no keypads, outlets, speakers or other devices here yet. They are in the Furnish panel, under Devices.",
    footnotes: [
      "Heights are from the floor to the middle of the device, or to the ceiling it is on.",
      "These are plain shapes in everyday sizes, not products. Choose the products with the trades that supply them, and let them check heights and places against the local code.",
    ],
  });
}

type DriverRow = { group: DriverGroup; supply: DriverSupply | null; output: DriverOutput | null; first: boolean };

const loadText = (loads: DriverLoad[]) => {
  const whole = lightList(loads.filter((load) => load.piece === null).map((load) => load.tag));
  const pieces = loads.filter((load) => load.piece !== null).map((load) => `${oneLine(load.tag) || "unmarked light"} piece ${load.piece}`);
  return [whole, ...pieces].filter(Boolean).join(", ");
};

const zoneControl = (zone: Zone | null) => (zone ? capitalize(controlText(zone.control)) : "");

/** One row for every supply output in use, and one for every group still without a supply. */
export function driverPlanTable({ groups, reservePct, units }: DriverPlan): ReportTable {
  const markOf = ({ group, supply }: DriverRow) => {
    if (supply) return supply.mark;
    if (group.status === "one-each") return `${group.fixtureIds.length} needed`;
    return group.status === "no-load" ? "None needed" : "To choose";
  };
  const rows = groups.flatMap((group): DriverRow[] =>
    group.supplies.length === 0
      ? [{ group, supply: null, output: null, first: true }]
      : group.supplies
          .flatMap((supply) => supply.outputs.map((output) => ({ group, supply, output })))
          .map((row, index) => ({ ...row, first: index === 0 })),
  );
  const drop = ({ group, output }: DriverRow) => (output ? output.voltageDrop : group.voltageDrop);
  const { number, text, length } = columnsFor<DriverRow>(units);
  const drops = rows.flatMap((row) => drop(row) ?? []);
  const targets = unique(drops.map(({ percent, nominalV }) => `${decimal(percent, 1)}% of ${decimal(nominalV, 1)} V`));
  const lowered = unique(drops.filter(({ calculationV, nominalV }) => calculationV < nominalV).map(({ calculationV }) => `${decimal(calculationV, 1)} V`));
  return buildTable({
    title: "Power supplies",
    columns: [
      text("mark", "Power supply", markOf),
      text("model", "Model", ({ group, supply }) => (supply ? `${supply.brand} ${supply.model}` : group.needs)),
      number("capacity", "Size (W)", ({ supply }) => supply && supply.capacityW),
      number("output", "Output", ({ output }) => output && output.number),
      number("limit", "Most per output (W)", ({ supply }) => supply && supply.maxPerOutputW),
      text("zone", "Zone", ({ group }) => group.zoneName),
      text("control", "Control", ({ group }) => zoneControl(group.zone)),
      text("product", "Product", ({ group }) => group.product),
      text("runs", "Lights", ({ group, output }) => (output ? loadText(output.loads) : lightList(group.tags))),
      length("led", "LED length", ({ group, output }) =>
        output ? output.loads.reduce((sum, load) => sum + load.ledIn, 0) : group.ledIn,
      ),
      number("watts", "Load (W)", ({ group, output }) => (output ? output.watts : group.status === "watts-missing" ? null : group.watts), 1),
      number("current", "Current (A)", (row) => drop(row)?.currentA ?? null, 2),
      number("maxDrop", "Max voltage drop (V)", (row) => drop(row)?.maxDropV ?? null, 2),
      text("notes", "Notes", ({ group, first }) => (first ? sentences(group.notes) : "")),
    ],
    rows,
    // An empty list can look like somebody checked every light, and the library doesn't know them all.
    empty: "As far as the product library knows, no light here needs a separate power supply. Check the data sheets for fixtures sold without a driver.",
    footnotes: [
      "Loads are the watts listed for the light. A separate power supply uses some more.",
      "A fixture is only on this list when the product library says that it needs a separate power supply. Check the data sheets of the others.",
      ...(reservePct === 0 && groups.some(({ supplies }) => supplies.length > 0)
        ? ["No spare capacity is set for this project, so a power supply can be loaded up to its full size."]
        : []),
      ...(targets.length > 0
        ? [`The max voltage drop is a design target (${targets.join(", ")}). Choose the cable so that no more than that is lost on the way to the light.`]
        : []),
      ...(lowered.length > 0 ? [`Current is at full output. On dimmed zones it is worked out at ${lowered.join(", ")}, as in the voltage drop guidance.`] : []),
      ...(groups.some((group) => group.unverified) ? [DATA_UNCHECKED] : []),
    ],
    sources: sourcesOf(groups.flatMap((group) => group.citations)),
  });
}

const SQUARE_FEET = 1 / METERS_PER_FOOT ** 2;

export function loadSummaryTable(summary: LoadSummary): ReportTable {
  const { zones, total, floorArea, units } = summary;
  const lengthOf = (meters: number) => (units === "imperial" ? toFeet(meters) : meters);
  const { number, text } = columnsFor<ZoneLoad>();
  // Energy forms ask for either unit, so both are printed, the room's own first.
  const area = [`${decimal(floorArea * SQUARE_FEET, 0)} ft²`, `${decimal(floorArea, 1)} m²`];
  const density = [`${decimal(summary.wattsPerSquareFoot, 2)} W per ft²`, `${decimal(summary.wattsPerSquareMeter, 1)} W per m²`];
  const both = ([imperial, metric]: string[]) => (units === "imperial" ? `${imperial} (${metric})` : `${metric} (${imperial})`);
  return buildTable({
    title: "Connected load",
    columns: [
      text("zone", "Zone", (row) => row.zoneName),
      text("control", "Control", (row) => zoneControl(row.zone)),
      number("fixtures", "Fixtures", (row) => row.fixtureCount),
      number("fixtureWatts", "Fixture watts", (row) => row.fixtureWatts, 1),
      number("runs", "Linear runs", (row) => row.runCount),
      number("runLength", units === "imperial" ? "Linear length (ft)" : "Linear length (m)", (row) => lengthOf(row.runLength), units === "imperial" ? 1 : 2),
      number("runWatts", "Linear watts", (row) => row.runWatts, 1),
      number("watts", "Total watts", (row) => row.watts, 1),
    ],
    rows: zones,
    sums: {
      fixtures: total.fixtureCount,
      fixtureWatts: total.fixtureWatts,
      runs: total.runCount,
      runLength: lengthOf(total.runLength),
      runWatts: total.runWatts,
      watts: total.watts,
    },
    empty: "There are no zones or lights here yet.",
    footnotes: [
      `Floor: ${both(area)}. Connected load: ${both(density)}.`,
      ...(total.watts > 0 ? ["Watts are the ones listed for each light. A separate driver or power supply can use some more."] : []),
      ...(total.placeholders.length > 0 ? [`${lightList(total.placeholders)}: placeholder, so the watts can still change.`] : []),
      ...(total.unknown.length > 0 ? [`${lightList(total.unknown)}: no watts are listed, so the real load is higher.`] : []),
      ...(summary.unverified ? [DATA_UNCHECKED] : []),
      ...summary.findings.map((finding) => finding.detail),
    ],
  });
}

const SEVERITY_WORDS: Record<Severity, string> = { problem: "Problem", check: "Check", info: "Info" };

export function findingsTable(findings: Finding[]): ReportTable {
  const { text } = columnsFor<Finding>();
  return buildTable({
    title: "Checks",
    columns: [
      text("severity", "Level", (row) => SEVERITY_WORDS[row.severity]),
      text("title", "What", (row) => row.title),
      text("detail", "Details", (row) => row.detail),
      text("tags", "Lights", (row) => tagList(row.tags)),
    ],
    rows: findings,
    empty: "Nothing to report.",
    footnotes: findings.some((finding) => finding.unverified) ? [DATA_UNCHECKED] : [],
    sources: sourcesOf(findings.flatMap((finding) => finding.citations)),
  });
}
