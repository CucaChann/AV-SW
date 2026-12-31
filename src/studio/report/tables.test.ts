import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog, type LightFamily, type LightOption } from "../catalog/types";
import { addIes, updateRun } from "../model/operations";
import type { StudioDocument } from "../model/types";
import { inches } from "../model/units";
import { beamTable } from "../photometry/distribution";
import { writeIes } from "../photometry/ies";
import {
  driverPlanTable,
  findingsTable,
  fixtureScheduleTable,
  linearScheduleTable,
  loadSummaryTable,
  studioReport,
  toCsv,
  type ReportTable,
} from "./index";
import { catalog, choose, emptyRoom, KURV, sceneOf, TEST_BAR, TEST_SPOT, TestRoom } from "./testRoom";

function tables(document: StudioDocument, own = catalog) {
  const report = studioReport(document, sceneOf(document), own);
  return {
    fixtures: fixtureScheduleTable(report.fixtures),
    linear: linearScheduleTable(report.linear),
    drivers: driverPlanTable(report.drivers),
    loads: loadSummaryTable(report.loads),
    checks: findingsTable(report.checks),
  };
}

const labels = (table: ReportTable) => table.columns.map((column) => column.label);

/** One row by column key, empty cells left out. */
function row(table: ReportTable, index: number) {
  const cells = table.rows[index].map((cell, i) => [table.columns[i].key, cell] as const);
  return Object.fromEntries(cells.filter(([, cell]) => cell !== ""));
}

/** The same row as the spreadsheet gets it. */
function stored(table: ReportTable, index: number) {
  const cells = table.csv[index + 1].map((cell, i) => [table.columns[i].key, cell] as const);
  return Object.fromEntries(cells.filter(([, cell]) => cell !== null && cell !== ""));
}

const metric = (document: StudioDocument): StudioDocument => ({ ...document, view: { ...document.view, units: "metric" } });

/** A cove in QTL light with one LED that stops short, and a few downlights. */
function sample() {
  const room = new TestRoom();
  const lights = room.zone("Downlights");
  const cove = room.zone("Cove");
  const downlight = choose("generic-downlight", { generic: { beamDeg: 40, lumens: 750, watts: 9.5 } });
  for (let i = 0; i < 3; i += 1) room.fixture(lights, downlight, i, 0);
  room.run(cove, choose("qtl-qcap-kurv"), 72.98);
  room.run(cove, choose("qtl-qcap-kurv"), 48, { led: "end", ledLength: inches(27.1875) });
  room.run(cove, choose("qtl-qcap-kurv"), 240);
  return room.document;
}

describe("linear light table", () => {
  it("has QTL's columns in QTL's order", () => {
    const { linear } = tables(sample());
    expect(linear.title).toBe("Linear light schedule");
    expect(labels(linear)).toEqual([
      "Item no.",
      "Location",
      "Location within area",
      "Description",
      "Requested run length (in)",
      "Qty",
      "Product part #",
      "Optimal/Exact",
      "Actual run length (in)",
      "LED tape length centered (in)",
      "LED tape length offset (in)",
      "Offset position",
      "Run watts",
      "Ft",
      "Rounded-up ft",
      "Total ft",
      "Power supply",
      "Notes",
    ]);
    expect(linear.columns.find((column) => column.key === "requested")?.align).toBe("right");
    expect(linear.columns.find((column) => column.key === "notes")?.align).toBe("left");
    expect(linear.total).toBeNull();
  });

  it("prints sixteenths and stores decimals", () => {
    const { linear } = tables(sample());
    // 27.1875 in = 27 3/16". 27.1875 / 12 = 2.27 ft -> 3 ft. 2.2656 x 5 = 11.33 W.
    expect(row(linear, 1)).toMatchObject({
      item: "2",
      requested: '48"',
      actual: '48"',
      tapeOffset: '27 3/16"',
      offsetPosition: "End",
      watts: "11.3",
      feet: "2.27",
      roundedFeet: "3",
      totalFeet: "3",
    });
    expect(row(linear, 1)).not.toHaveProperty("tapeCentered");
    expect(stored(linear, 1)).toMatchObject({ item: 2, requested: 48, tapeOffset: 27.19, watts: 11.3, feet: 2.27, roundedFeet: 3 });
    // 72.98 in prints as 73" and is stored as 72.98.
    expect(row(linear, 0)).toMatchObject({ requested: '73"', actual: '72"', tapeCentered: '72"' });
    expect(stored(linear, 0)).toMatchObject({ requested: 72.98, actual: 72 });
    expect(row(linear, 0).notes).toBe('L1. Zone: Cove. Shortened from 72.98" to a length QTL makes.');
    // The zone: 6 ft + 2.27 ft + 20 ft at 5 W/ft = 141.3 W. The largest supply takes 288 W, two outputs of 96 W give 192 W.
    expect(row(linear, 2).powerSupply).toBe("PS1: QTL QZ-PRO-PH/0-10V, 192 W");
  });

  it("switches to millimetres in a metric room, on paper and in the file", () => {
    const { linear } = tables(metric(sample()));
    expect(labels(linear).slice(4, 11)).toEqual([
      "Requested run length (mm)",
      "Qty",
      "Product part #",
      "Optimal/Exact",
      "Actual run length (mm)",
      "LED tape length centered (mm)",
      "LED tape length offset (mm)",
    ]);
    // 72.98 x 25.4 = 1853.7, 72 x 25.4 = 1828.8, 27.1875 x 25.4 = 690.6. LED is still sold by the foot.
    expect(row(linear, 0)).toMatchObject({ requested: "1854", actual: "1829", feet: "6" });
    expect(stored(linear, 1)).toMatchObject({ requested: 1219, tapeOffset: 691, feet: 2.27 });
  });

  it("says what is left open and where the numbers come from", () => {
    const { linear } = tables(sample());
    expect(linear.footnotes).toEqual([
      "Ft is the length of the LED, not of the channel. Every cut is rounded up to the next whole foot.",
      "Items 1 to 3: the product library names no length type. If the maker sells both Optimal and Exact lengths, choose one on the order.",
      "Items 1 to 3: the part # is the one listed for the option, and the full one can be longer. " +
        "Check its color temperature, finish, mounting, length, location rating (dry, damp or wet) and wire feed before ordering.",
      "Location ratings the makers list (items 1 to 3: dry, wet and submersible). Check what the place needs: a rating can take its own version, lens or trim.",
      "Items 1 to 3: nobody has compared these numbers with the manufacturer's documents yet.",
    ]);
    expect(linear.sources).toEqual([
      "Source for items 1 to 3: KURV-SW photometric reports, p.172, https://www.qtl.lighting/Customer-Content/www/products/Files/KURV-SW.pdf",
      "Source for items 1 to 3: Q-CAP KURV, Technical Information > Rated; Technical Information > Length, https://www.qtl.lighting/products/kurv/",
    ]);
    const room = new TestRoom();
    room.run(room.zone("Cove"), choose("qtl-vers-flush-02"), 240);
    const open = tables(room.document).linear;
    expect(row(open, 0)).not.toHaveProperty("actual");
    expect(row(open, 0)).not.toHaveProperty("roundedFeet");
    expect(open.footnotes.slice(1, 4)).toEqual([
      "Item 1: no length from the product library, so the actual run length is left open.",
      "Item 1: the length of each piece isn't known, so the feet can't be rounded up yet.",
      // QTL's sheet asks for one of the two on every order, also where the library knows no length.
      "Item 1: the product library names no length type. If the maker sells both Optimal and Exact lengths, choose one on the order.",
    ]);
    // A placeholder isn't ordered.
    const generic = new TestRoom();
    generic.run(generic.zone("Cove"), choose("generic-linear"), 48);
    expect(tables(generic.document).linear.footnotes.filter((note) => note.includes("length type"))).toEqual([]);
  });

  it("explains watts that are missing or worked out", () => {
    const unlisted: LightFamily = { ...KURV, options: [{ ...KURV.options[0], wattsPerFt: undefined }] };
    const room = new TestRoom();
    const zone = room.zone("Cove", "0-10v");
    room.run(zone, choose("qtl-qcap-kurv"), 48);
    room.run(zone, choose("test-bar"), 96);
    const { linear } = tables(room.document, createCatalog([unlisted, TEST_BAR]));
    expect(row(linear, 0)).not.toHaveProperty("watts");
    expect(linear.footnotes).toContain("Item 1: no watts are listed.");
    expect(linear.footnotes).toContain("Item 2: Sold as one 25.04 in piece; its output is spread over that length.");
  });
});

describe("fixture table", () => {
  it("prints one row per type and the totals", () => {
    const { fixtures } = tables(sample());
    expect(row(fixtures, 0)).toEqual({
      mark: "A",
      brand: "Generic",
      product: "Downlight",
      option: "40° beam",
      cct: "3000 K",
      finish: "White",
      mounting: "Recessed in the ceiling",
      lumens: "750",
      watts: "9.5",
      quantity: "3",
      // 3 x 9.5 W.
      totalWatts: "28.5",
      tags: "D1 to D3",
      zones: "Downlights",
      control: "Phase dimming",
      numbersFrom: "Placeholder",
    });
    expect(fixtures.total?.filter(Boolean)).toEqual(["Total", "3", "28.5"]);
    expect(fixtures.csv).toHaveLength(3);
    expect(fixtures.csv[2].filter((cell) => cell !== null)).toEqual(["Total", 3, 28.5]);
    expect(fixtures.footnotes).toEqual(["A: placeholder with typed-in numbers. Pick the real product before ordering."]);
  });

  it("shows the control type of every row, also in the file", () => {
    const room = new TestRoom();
    for (const [name, control] of [["Hall", "0-10v"], ["Living", "dali"]] as const) {
      const zone = room.zone(name, control);
      room.fixture(zone, choose("test-spot"), 0, 0);
      room.fixture(zone, choose("generic-downlight"), 1, 0);
    }
    const { fixtures } = tables(room.document);
    const cells = (index: number) => {
      const { mark, product, orderCode = "", quantity, zones, control } = row(fixtures, index);
      return [mark, product, orderCode, quantity, zones, control];
    };
    expect(fixtures.rows.map((_, index) => cells(index))).toEqual([
      ["A", "Test spot", "TS-20", "1", "Hall", "0-10V"],
      ["B", "Downlight", "", "2", "Hall, Living", "0-10V and DALI"],
      ["C", "Test spot", "TS-20", "1", "Living", "DALI"],
    ]);
    expect(stored(fixtures, 2)).toMatchObject({ mark: "C", zones: "Living", control: "DALI", notes: "Listed for 0-10V, but its zone is set to DALI." });
  });

  it("puts assumptions and sources under the table", () => {
    const room = new TestRoom();
    const zone = room.zone("Art", "0-10v");
    room.fixture(zone, choose("test-spot"), 0, 0);
    room.fixture(zone, choose("test-spot", { finish: "Black" }), 1, 0);
    room.fixture(zone, choose("test-spot", { optionId: "bare" }), 2, 0);
    const { fixtures } = tables(room.document);
    expect(fixtures.footnotes).toEqual([
      "C: no watts are listed, so the total leaves them out.",
      "C: the product library has no order code. Get it from the maker.",
      "A, B: the order code is the one listed for the option, sometimes only for the LED module. Beam, trim, housing and driver can need codes of their own. " +
        "Check the color temperature, finish, location rating (dry, damp or wet) and driver or dimming type before ordering.",
      "A to C: Beam rebuilt from published beam data.",
      "C: The sheet doesn't print lumens for this option.",
      "C: The sheet doesn't print watts for this option.",
    ]);
    expect(fixtures.sources).toEqual(["Source for A, B: Test sheet, p.1, https://example.com/sheet.pdf"]);
    expect(row(fixtures, 0)).toMatchObject({ orderCode: "TS-20", cri: "95", lumens: "810", watts: "12.4", numbersFrom: "Manufacturer" });
    expect(row(fixtures, 2)).toMatchObject({ mark: "C", numbersFrom: "Catalog, no source" });
    expect(row(fixtures, 2)).not.toHaveProperty("watts");
  });
});

describe("what an order needs besides the numbers", () => {
  const sheet = (locator: string) => ({ title: "Test sheet", url: "https://example.com/sheet.pdf", locator });
  const [narrow] = TEST_SPOT.options;
  const [bar] = TEST_BAR.options;
  const catalogOf = (spots: Array<Partial<LightOption> & { id: string }>, bars: Array<Partial<LightOption> & { id: string }> = []) =>
    createCatalog([
      ...GENERIC_FAMILIES,
      { ...TEST_SPOT, options: spots.map((change) => ({ ...narrow, label: change.id, ...change })) },
      { ...TEST_BAR, options: bars.map((change) => ({ ...bar, pieceLength: undefined, assumptions: undefined, label: change.id, ...change })) },
    ]);
  /** One light of every version, all on a zone they are made for. */
  function each(own: ReturnType<typeof catalogOf>, change: Partial<ReturnType<typeof choose>> = {}) {
    const room = new TestRoom();
    const zone = room.zone("Hall", "0-10v");
    own.get("test-spot")?.options.forEach(({ id }, x) => room.fixture(zone, choose("test-spot", { optionId: id, ...change }), x / 2, 0));
    own.get("test-bar")?.options.forEach(({ id }) => room.run(zone, choose("test-bar", { optionId: id, ...change }), 48));
    room.fixture(zone, choose("generic-downlight"), 0, 1);
    room.run(zone, choose("generic-linear"), 48);
    return tables(room.document, own);
  }
  const about = (table: ReportTable, word: RegExp) => [...table.footnotes, ...table.sources].filter((note) => word.test(note));

  it("never shows part of a code, or an empty cell, as something to order", () => {
    const own = catalogOf(
      [
        { id: "15°", orderCode: undefined, packageCode: "9010D" },
        { id: "50°", orderCode: undefined, packageCode: "9010D" },
        { id: "25°", orderCode: undefined },
        { id: "20°" },
      ],
      [{ id: "8.3 W/ft", orderCode: undefined, packageCode: "7WDC" }, { id: "6 W/ft", orderCode: undefined }, { id: "4 W/ft" }],
    );
    const { fixtures, linear } = each(own);
    expect(fixtures.rows.map((_, index) => [row(fixtures, index).option, row(fixtures, index).orderCode])).toEqual([
      ["15°, package 9010D", undefined],
      ["50°, package 9010D", undefined],
      ["25°", undefined],
      ["20°", "TS-20"],
      ["40° beam", undefined],
    ]);
    expect(about(fixtures, /code/)).toEqual([
      "C: the product library has no order code. Get it from the maker.",
      "A, B: the package only names the output. Get the full order code from the maker.",
      "D: the order code is the one listed for the option, sometimes only for the LED module. Beam, trim, housing and driver can need codes of their own. " +
        "Check the color temperature, finish, location rating (dry, damp or wet) and driver or dimming type before ordering.",
    ]);
    expect(linear.rows.map((_, index) => [row(linear, index).description, row(linear, index).partNumber])).toEqual([
      ["Test brand Test bar, 8.3 W/ft, package 7WDC, 3000 K, White", undefined],
      ["Test brand Test bar, 6 W/ft, 3000 K, White", undefined],
      ["Test brand Test bar, 4 W/ft, 3000 K, White", "TB-25"],
      ["Generic Linear, diffused, 200 lm/ft, 2.5 W/ft, 3000 K, White", undefined],
    ]);
    expect(about(linear, /part #/)).toEqual([
      "Item 2: the product library has no part #. Get it from the maker.",
      "Item 1: the package only names the output. Get the full part # from the maker.",
      "Item 3: the part # is the one listed for the option, and the full one can be longer. " +
        "Check its color temperature, finish, mounting, length, location rating (dry, damp or wet) and wire feed before ordering.",
    ]);
    for (const table of [fixtures, linear]) {
      const file = toCsv(table);
      for (const note of [...table.footnotes, ...table.sources]) expect(file).toContain(note.slice(0, 40));
      expect(table.csv.flat()).not.toContain("9010D");
      expect(table.csv.flat()).not.toContain("7WDC");
    }
  });

  it("says when one code stands for several versions", () => {
    const own = catalogOf([{ id: "500 mA" }, { id: "350 mA" }, { id: "wide", orderCode: "TS-60" }], [{ id: "low" }, { id: "high" }]);
    const { fixtures, linear } = each(own);
    expect(about(fixtures, /same/)).toEqual([
      "A, B: other versions have the same order code, so it doesn't say which one to send. Write the version on the order as well.",
    ]);
    expect(about(linear, /same/)).toEqual([
      "Items 1, 2: other versions have the same part #, so it doesn't say which one to send. Write the version on the order as well.",
    ]);
  });

  it("prints what the maker says about ordering, warnings next to the version", () => {
    const parts = { text: "Order the housing and the trim too; each has its own code", citation: sheet("p.4") };
    const letter = { text: "The last letter of the code is the dimming", citation: sheet("p.5") };
    const abroad = { text: "220-240 V article, not for 120 V", warning: true, citation: sheet("p.6") };
    const own = catalogOf([{ id: "a", orderingNotes: [parts, letter] }, { id: "b", orderingNotes: [parts, abroad] }], [{ id: "c", orderingNotes: [parts, abroad] }]);
    const { fixtures, linear } = each(own);
    expect(row(fixtures, 0)).not.toHaveProperty("notes");
    expect(row(fixtures, 1).notes).toBe("220-240 V article, not for 120 V.");
    expect(row(linear, 0).notes).toContain("220-240 V article, not for 120 V.");
    expect(about(fixtures, /Order the housing|last letter|220/)).toEqual([
      "A, B: Order the housing and the trim too; each has its own code.",
      "A: The last letter of the code is the dimming.",
    ]);
    expect(about(linear, /Order the housing|220/)).toEqual(["Item 1: Order the housing and the trim too; each has its own code."]);
    expect(about(fixtures, /^Source/)).toEqual(["Source for A, B: Test sheet, https://example.com/sheet.pdf (A, B: p.1; A, B: p.4; A: p.5; B: p.6)"]);
    for (const table of [fixtures, linear]) expect(toCsv(table)).toContain("220-240 V article, not for 120 V.");
  });

  it("follows the color temperature, and names the table the lumens come from", () => {
    const outputByCct = { values: [{ cctK: 2700, factor: 0.9, cri: 92 }, { cctK: 3000, factor: 1 }], citation: sheet("p.3") };
    const own = catalogOf([{ id: "table", outputByCct }, { id: "single" }], [{ id: "table", outputByCct, measuredCctK: 3000 }, { id: "single", measuredCctK: 3000 }]);
    const warm = each(own, { cctK: 2700 });
    // 810 x 0.9 = 729 lm.
    expect(row(warm.fixtures, 0)).toMatchObject({ cct: "2700 K", lumens: "729", cri: "92" });
    expect(stored(warm.fixtures, 0)).toMatchObject({ lumens: 729 });
    expect(row(warm.fixtures, 1)).toMatchObject({ lumens: "810" });
    expect(about(warm.fixtures, /Lumens/)).toEqual([
      "A: Lumens at 2700 K are worked out from the ones at 3000 K with the maker's table.",
      "B: Lumens were measured at 3000 K.",
    ]);
    // The linear schedule prints no lumens, but its watts per foot buy less light than the sheet's.
    expect(about(warm.linear, /Lumens/)).toEqual([
      "Item 1: Lumens at 2700 K are worked out from the ones at 3000 K with the maker's table.",
      "Item 2: Lumens were measured at 3000 K.",
    ]);
    expect(about(warm.fixtures, /^Source/)).toEqual(["Source for A, B: Test sheet, https://example.com/sheet.pdf (A, B: p.1; A: p.3)"]);
    expect(about(warm.linear, /^Source/)).toEqual(["Source for items 1, 2: Test sheet, https://example.com/sheet.pdf (items 1, 2: p.2; item 1: p.3)"]);
    expect(toCsv(warm.linear)).toContain("Lumens were measured at 3000 K");
    // In the color it was measured in, nothing comes from the table.
    expect(about(each(own).fixtures, /^Source|Lumens/)).toEqual(["Source for A, B: Test sheet, p.1, https://example.com/sheet.pdf"]);
  });

  it("lists the location ratings there are to choose from", () => {
    const room = new TestRoom();
    const cove = room.zone("Cove");
    for (const id of ["qtl-qcap-kurv", "qtl-vers-flush-02", "generic-linear"]) room.run(cove, choose(id), 48);
    const { linear } = tables(room.document);
    // Read from the product library, where VERS-FLUSH has no wet version.
    expect(about(linear, /^Location ratings/)).toEqual([
      "Location ratings the makers list (item 1: dry, wet and submersible; item 2: dry and damp). " +
        "Check what the place needs: a rating can take its own version, lens or trim.",
    ]);
    expect(about(linear, /^Source.*Rated/)).toHaveLength(2);
  });
});

describe("footnotes", () => {
  it("shortens types in a row, also across the letters that marks skip", () => {
    const room = new TestRoom();
    const zone = room.zone("Hall");
    // Nine types: A to H, then J.
    for (let i = 0; i < 9; i += 1) {
      room.fixture(zone, choose("generic-downlight", { generic: { beamDeg: 40, lumens: 500 + i, watts: 8 } }), i / 2, 0);
    }
    const { fixtures } = tables(room.document);
    expect(fixtures.rows.map((cells) => cells[0]).join("")).toBe("ABCDEFGHJ");
    expect(fixtures.footnotes).toEqual(["A to J: placeholder with typed-in numbers. Pick the real product before ordering."]);
  });

  it("never claims a type in between", () => {
    const room = new TestRoom();
    const zone = room.zone("Hall", "0-10v");
    // B is a real product, so "A to D" would be wrong.
    room.fixture(zone, choose("generic-downlight"), 0, 0);
    room.fixture(zone, choose("test-spot"), 1, 0);
    room.fixture(zone, choose("generic-adjustable"), 2, 0);
    room.fixture(zone, choose("generic-surface"), 3, 0);
    expect(tables(room.document).fixtures.footnotes[0]).toBe(
      "A, C, D: placeholder with typed-in numbers. Pick the real product before ordering.",
    );
  });

  it("asks for a real product, also when an IES file gives the placeholder its numbers", () => {
    const room = new TestRoom();
    const zone = room.zone("Hall");
    const added = addIes(room.document, { name: "spot.ies", text: writeIes(beamTable({ beamDeg: 25 }), { lumens: 900, watts: 11, name: "Spot" }) });
    room.document = added.document;
    room.fixture(zone, choose("generic-downlight"), 0, 0);
    room.fixture(zone, choose("generic-downlight", { iesId: added.id }), 1, 0);
    const { fixtures } = tables(room.document);
    expect(row(fixtures, 1).numbersFrom).toBe("IES file spot.ies");
    expect(fixtures.footnotes).toEqual([
      "A: placeholder with typed-in numbers. Pick the real product before ordering.",
      "B: placeholder with numbers from an IES file. Pick the real product before ordering.",
    ]);
  });

  it("names a document once and says who uses which page", () => {
    const room = new TestRoom();
    const zone = room.zone("Cove");
    room.run(zone, choose("qtl-qcap-kurv"), 72);
    room.run(zone, choose("qtl-qcap-kurv", { optionId: "qtl-qcap-kurv-6he-etl" }), 72);
    room.run(zone, choose("qtl-qcap-kurv"), 48);
    expect(tables(room.document).linear.sources).toEqual([
      "Source for items 1 to 3: KURV-SW photometric reports, https://www.qtl.lighting/Customer-Content/www/products/Files/KURV-SW.pdf (items 1, 3: p.172; item 2: p.69)",
      "Source for items 1 to 3: Q-CAP KURV, Technical Information > Rated; Technical Information > Length, https://www.qtl.lighting/products/kurv/",
    ]);
  });
});

describe("power supply table", () => {
  it("has a row for every output in use", () => {
    const { drivers } = tables(sample());
    // 141.3 W in all: the 240 in run is over one output, so its two 50 W pieces are fed apart.
    // Largest first: 50 + 30 + 11.3 = 91.3 W on the first output, 50 W on the second.
    expect(row(drivers, 0)).toMatchObject({
      mark: "PS1",
      model: "QTL QZ-PRO-PH/0-10V",
      capacity: "192",
      output: "1",
      limit: "96",
      zone: "Cove",
      control: "Phase dimming",
      product: "QTL Q-CAP KURV",
      maxDrop: "0.72",
    });
    expect(drivers.rows).toHaveLength(2);
    const watts = drivers.csv.slice(1).map((cells) => Number(cells[drivers.columns.findIndex((column) => column.key === "watts")]));
    expect(watts[0] + watts[1]).toBeCloseTo(141.3, 1);
    expect(Math.max(...watts)).toBeLessThanOrEqual(96);
    // The notes are about the group, so they appear once.
    expect(row(drivers, 0).notes).toContain("L3: more than one output can carry");
    expect(row(drivers, 1)).not.toHaveProperty("notes");
    const feeds = [row(drivers, 0).runs, row(drivers, 1).runs].join(", ");
    for (const part of ["L1", "L2", "L3 piece 1", "L3 piece 2"]) expect(feeds).toContain(part);
    expect(drivers.footnotes).toEqual([
      "Loads are the watts listed for the light. A separate power supply uses some more.",
      "A fixture is only on this list when the product library says that it needs a separate power supply. Check the data sheets of the others.",
      "No spare capacity is set for this project, so a power supply can be loaded up to its full size.",
      "The max voltage drop is a design target (3% of 24 V). Choose the cable so that no more than that is lost on the way to the light.",
      // 24 V x 0.917 = 22.008 V.
      "Current is at full output. On dimmed zones it is worked out at 22 V, as in the voltage drop guidance.",
      "Product data: nobody has compared these numbers with the manufacturer's documents yet.",
    ]);
    const documents = drivers.sources.map((note) => note.split(", ")[0]);
    expect(documents.length).toBeGreaterThan(1);
    expect(new Set(documents).size).toBe(documents.length);
    expect(drivers.sources.some((note) => note.includes("Page 1 > Secondary Voltage; Page 2 > PH/010 Dimming, https://"))).toBe(true);
  });

  it("warns about full supplies only when none of them is kept free", () => {
    const spare = (document: StudioDocument) => tables(document).drivers.footnotes.filter((note) => note.includes("spare capacity"));
    expect(spare(sample())).toHaveLength(1);
    expect(spare({ ...sample(), driverReservePct: 10 })).toEqual([]);
    // Nothing is sized yet, so nothing is full.
    const waiting = new TestRoom();
    waiting.run(waiting.zone("Cove"), choose("generic-linear"), 48);
    expect(spare(waiting.document)).toEqual([]);
  });

  it("lists the supply that a fixture is sold without as something to buy", () => {
    const supply = { text: "48 V DC power supply for the track", voltageV: 48, citation: { title: "Test sheet", url: "https://example.com/sheet.pdf", locator: "p.8" } };
    const own = createCatalog([{ ...TEST_SPOT, options: TEST_SPOT.options.map((option) => ({ ...option, supply })) }]);
    const room = new TestRoom();
    const zone = room.zone("Art", "0-10v");
    for (let x = 0; x < 6; x += 1) room.fixture(zone, choose("test-spot"), x / 2, 0);
    const { drivers, fixtures } = tables(room.document, own);
    expect(row(drivers, 0)).toEqual({
      mark: "To choose",
      model: "48 V DC power supply for the track",
      zone: "Art",
      control: "0-10V",
      product: "Test brand Test spot",
      runs: "D1 to D6",
      watts: "74.4",
      notes: "Ask Test brand which model works with 0-10V and how many are needed.",
    });
    expect(labels(drivers).slice(7, 9)).toEqual(["Product", "Lights"]);
    expect(drivers.footnotes).toEqual([
      "Loads are the watts listed for the light. A separate power supply uses some more.",
      "A fixture is only on this list when the product library says that it needs a separate power supply. Check the data sheets of the others.",
    ]);
    expect(drivers.sources).toEqual(["Source: Test sheet, p.8, https://example.com/sheet.pdf"]);
    expect(toCsv(drivers)).toContain("To choose,48 V DC power supply for the track,,,,Art,0-10V,Test brand Test spot,D1 to D6,,74.4,,,Ask Test brand");
    // Whoever orders from the fixture schedule alone reads it there as well.
    expect(fixtures.footnotes).toContain("A: order the power supply too (48 V DC power supply for the track).");
    expect(fixtures.sources).toEqual(["Source for A: Test sheet, p.1; p.8, https://example.com/sheet.pdf"]);
  });

  it("has one row for a group that still needs a supply", () => {
    const room = new TestRoom();
    room.run(room.zone("Cove"), choose("generic-linear"), 96);
    room.run(room.zone("Fire", "switched"), choose("generic-flame"), 48);
    const { drivers } = tables(room.document);
    // 8 ft x 2.5 W/ft = 20 W.
    expect(row(drivers, 0)).toEqual({
      mark: "To choose",
      zone: "Cove",
      control: "Phase dimming",
      product: "Generic Linear, diffused",
      runs: "L1",
      led: '96"',
      watts: "20",
      notes: "Placeholder product. Choose the power supply once the real product is picked.",
    });
    expect(row(drivers, 1)).toMatchObject({ mark: "None needed", watts: "0", notes: "Draws no power." });
  });

  it("leaves the current open while some watts aren't known", () => {
    const unlisted: LightFamily = { ...KURV, options: [{ ...KURV.options[0], wattsPerFt: undefined }, KURV.options[1]] };
    const room = new TestRoom();
    const zone = room.zone("Cove");
    room.run(zone, choose("qtl-qcap-kurv"), 48);
    room.run(zone, choose("qtl-qcap-kurv", { optionId: "qtl-qcap-kurv-6he-etl" }), 48);
    const { drivers } = tables(room.document, createCatalog([unlisted]));
    expect(row(drivers, 0)).toMatchObject({ mark: "To choose", runs: "L1, L2" });
    for (const key of ["watts", "current", "maxDrop"]) expect(row(drivers, 0)).not.toHaveProperty(key);
  });

  it("only explains a lower voltage where a dimmer causes it", () => {
    const room = new TestRoom();
    room.run(room.zone("Closet", "switched"), choose("qtl-qcap-kurv"), 48);
    // 20 W / 24 V = 0.83 A.
    expect(row(tables(room.document).drivers, 0).current).toBe("0.83");
    expect(tables(room.document).drivers.footnotes.filter((note) => note.startsWith("Current"))).toEqual([]);
  });

  it("has words for runs without a mark", () => {
    const design = sample();
    const cleared = design.runs.reduce((next, run) => updateRun(next, run.id, { tag: "" }), design);
    const { drivers, linear } = tables(cleared);
    expect([row(drivers, 0).runs, row(drivers, 1).runs]).toEqual(["2 unmarked lights, unmarked light piece 1", "unmarked light piece 2"]);
    expect(row(drivers, 0).notes).toMatch(/^1 unmarked light: more than one output can carry/);
    expect(row(linear, 0).notes).toMatch(/^Zone: Cove\./);
    const waiting = new TestRoom();
    waiting.run(waiting.zone("Cove"), choose("generic-linear"), 48, { tag: "" });
    expect(row(tables(waiting.document).drivers, 0)).toMatchObject({ mark: "To choose", runs: "1 unmarked light" });
  });
});

describe("load table", () => {
  it("lists zones, the total and the load per area", () => {
    const { loads } = tables(sample());
    // Downlights: 3 x 9.5 = 28.5 W. Cove: 30 + 11.33 + 100 = 141.33 W, 72.98 + 48 + 240 = 360.98 in = 30.1 ft.
    expect(row(loads, 0)).toEqual({
      zone: "Downlights",
      control: "Phase dimming",
      fixtures: "3",
      fixtureWatts: "28.5",
      runs: "0",
      runLength: "0",
      runWatts: "0",
      watts: "28.5",
    });
    expect(row(loads, 1)).toMatchObject({ zone: "Cove", runs: "3", runLength: "30.1", runWatts: "141.3", watts: "141.3" });
    expect(loads.total).toEqual(["Total", "", "3", "28.5", "3", "30.1", "141.3", "169.8"]);
    // 169.83 W / 50 m2 = 3.4 W/m2; 169.83 / 538.2 ft2 = 0.316 W/ft2.
    expect(loads.footnotes[0]).toBe("Floor: 538 ft² (50 m²). Connected load: 0.32 W per ft² (3.4 W per m²).");
    const inMetric = tables(metric(sample())).loads;
    expect(labels(inMetric)).toContain("Linear length (m)");
    // 360.98 in = 9.17 m.
    expect(row(inMetric, 1).runLength).toBe("9.17");
    expect(inMetric.footnotes[0]).toBe("Floor: 50 m² (538 ft²). Connected load: 3.4 W per m² (0.32 W per ft²).");
  });

  it("says which watts can still change and that nobody has checked the rest", () => {
    expect(tables(sample()).loads.footnotes.slice(1)).toEqual([
      "Watts are the ones listed for each light. A separate driver or power supply can use some more.",
      "D1 to D3: placeholder, so the watts can still change.",
      "Product data: nobody has compared these numbers with the manufacturer's documents yet.",
    ]);
    const room = new TestRoom();
    const zone = room.zone("Art", "0-10v");
    room.fixture(zone, choose("test-spot", { optionId: "bare" }), 0, 0, { tag: "" });
    room.fixture(zone, choose("generic-downlight"), 1, 0, { tag: "" });
    expect(tables(room.document).loads.footnotes.slice(2)).toEqual([
      "1 unmarked light: placeholder, so the watts can still change.",
      "1 unmarked light: no watts are listed, so the real load is higher.",
    ]);
  });
});

describe("checks table", () => {
  it("lists findings with their lights", () => {
    const { checks } = tables(sample());
    expect(labels(checks)).toEqual(["Level", "What", "Details", "Lights"]);
    expect(checks.rows).toEqual([
      ["Check", "Run needs more than one piece", 'L3: the longest QTL Q-CAP KURV in this version is 191", so the run takes at least 2 pieces. Check where the joints land.', "L3"],
      ["Info", "LED is shorter than the channel", 'L2: 27 3/16" of LED in a 48" channel. The rest stays dark.', "L2"],
      ["Info", "Placeholder product", "D1 to D3: Downlight stands in for a product still to be picked. Pick it before ordering.", "D1 to D3"],
    ]);
    expect(checks.footnotes).toEqual(["Product data: nobody has compared these numbers with the manufacturer's documents yet."]);
    expect(checks.sources).toEqual(["Source: Q-CAP KURV, Technical Information > Length, https://www.qtl.lighting/products/kurv/"]);
  });
});

describe("tables without rows", () => {
  it("say why, because an empty list of power supplies can look like nobody checked", () => {
    const room = new TestRoom();
    room.fixture(room.zone("Hall"), choose("generic-downlight"), 0, 0);
    const { fixtures, linear, drivers } = tables(room.document);
    expect(fixtures.rows).toHaveLength(1);
    expect(linear.empty).toBe("There is no linear light here yet.");
    expect(drivers.empty).toBe(
      "As far as the product library knows, no light here needs a separate power supply. Check the data sheets for fixtures sold without a driver.",
    );
  });
});

describe("tables as files", () => {
  it("keeps the header and nothing else for an empty room", () => {
    const { fixtures, linear, drivers, loads, checks } = tables(emptyRoom());
    for (const table of [fixtures, linear, drivers, loads, checks]) {
      expect(table.rows).toEqual([]);
      expect(table.total).toBeNull();
      expect(table.footnotes).toEqual([]);
      expect(table.sources).toEqual([]);
      expect(toCsv(table)).toBe(`\uFEFF${labels(table).join(",")}\r\n`);
    }
  });

  it("puts the footnotes after a blank line, unless asked not to", () => {
    const { fixtures } = tables(sample());
    const width = fixtures.columns.length;
    const lines = toCsv(fixtures).slice(1).split("\r\n");
    expect(lines).toHaveLength(6);
    expect(lines[1]).toBe("A,Generic,Downlight,40° beam,,3000 K,,White,Recessed in the ceiling,750,9.5,3,28.5,D1 to D3,Downlights,Phase dimming,Placeholder,");
    expect(lines[2]).toBe("Total,,,,,,,,,,,3,28.5,,,,,");
    expect(lines[3]).toBe(",".repeat(width - 1));
    expect(lines[4]).toBe(`A: placeholder with typed-in numbers. Pick the real product before ordering.${",".repeat(width - 1)}`);
    expect(lines[5]).toBe("");
    expect(toCsv(fixtures, { footnotes: false }).slice(1).split("\r\n")).toEqual([...lines.slice(0, 3), ""]);
  });

  it("puts the sources last", () => {
    const { linear } = tables(sample());
    const below = toCsv(linear).split("\r\n").slice(1 + linear.rows.length + 1, -1);
    expect(below).toHaveLength(linear.footnotes.length + linear.sources.length);
    expect(below.map((line) => line.includes("Source for "))).toEqual([...linear.footnotes.map(() => false), ...linear.sources.map(() => true)]);
  });

  it("disarms names and notes that a spreadsheet would run", () => {
    const room = new TestRoom();
    const zone = room.zone('=HYPERLINK("https://example.com")');
    room.run(zone, choose("generic-linear"), 48, { notes: "=1+1" });
    room.fixture(zone, choose("generic-downlight", { finish: "@SUM(A1)" }), 0, 0);
    const { fixtures, loads } = tables(room.document);
    expect(toCsv(fixtures)).toContain(",'@SUM(A1),");
    expect(toCsv(fixtures)).toContain(`,"'=HYPERLINK(""https://example.com"")",`);
    expect(toCsv(loads)).toContain(`\r\n"'=HYPERLINK(""https://example.com"")",`);
    // On paper it stays as typed.
    expect(row(loads, 0).zone).toBe('=HYPERLINK("https://example.com")');
  });
});
