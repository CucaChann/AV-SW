import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog, type LightFamily, type LightOption } from "../catalog/types";
import { addIes, updateFixture } from "../model/operations";
import type { StudioDocument } from "../model/types";
import { beamTable } from "../photometry/distribution";
import { writeIes } from "../photometry/ies";
import { fixtureSchedule } from "./fixtureSchedule";
import { catalog, choose, emptyRoom, sceneOf, TEST_SPOT, TestRoom } from "./testRoom";

const schedule = (document: StudioDocument) => fixtureSchedule(document, sceneOf(document), catalog);

describe("fixture schedule", () => {
  it("is empty for an empty room", () => {
    expect(schedule(emptyRoom())).toEqual({ rows: [], quantity: 0, totalWatts: 0 });
  });

  it("groups fixtures that are ordered the same way", () => {
    const room = new TestRoom();
    const kitchen = room.zone("Kitchen", "0-10v");
    const art = room.zone("Art", "0-10v");
    const spot = choose("test-spot");
    room.fixture(art, spot, 0, 0);
    room.fixture(kitchen, spot, 1, 0);
    room.fixture(kitchen, { ...spot, finish: "Black" }, 2, 0);
    room.fixture(kitchen, { ...spot, cctK: 2700 }, 3, 0);
    room.fixture(kitchen, spot, 4, 0);
    const { rows, quantity, totalWatts } = schedule(room.document);

    expect(rows.map((row) => [row.mark, row.quantity, row.finish, row.cct, row.tags])).toEqual([
      ["A", 3, "White", "3000 K", ["D1", "D2", "D5"]],
      ["B", 1, "Black", "3000 K", ["D3"]],
      ["C", 1, "White", "2700 K", ["D4"]],
    ]);
    // Zones in the order of the zone list, not of the fixtures.
    expect(rows[0].zones).toEqual(["Kitchen", "Art"]);
    expect(rows[0]).toMatchObject({
      brand: "Test brand",
      product: "Test spot",
      option: "20°",
      orderCode: "TS-20",
      cri: 95,
      lumens: 810,
      watts: 12.4,
      numbersFrom: "sheet",
      assumptions: ["Beam rebuilt from published beam data"],
      notes: [],
      unverified: false,
    });
    expect(rows[0].citations.map((citation) => citation.locator)).toEqual(["p.1"]);
    // 3 x 12.4 = 37.2 W; 5 x 12.4 = 62 W.
    expect(rows[0].totalWatts).toBeCloseTo(37.2, 9);
    expect(quantity).toBe(5);
    expect(totalWatts).toBeCloseTo(62, 9);
  });

  it("marks placeholders and keeps different typed-in numbers apart", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1");
    const downlight = choose("generic-downlight");
    room.fixture(zone, { ...downlight, generic: { beamDeg: 40, lumens: 750, watts: 9 } }, 0, 0);
    room.fixture(zone, { ...downlight, generic: { beamDeg: 40, lumens: 750, watts: 9 } }, 1, 0);
    room.fixture(zone, { ...downlight, generic: { beamDeg: 25, lumens: 750, watts: 9 } }, 2, 0);
    const { rows, totalWatts } = schedule(room.document);
    expect(rows.map((row) => [row.option, row.quantity, row.numbersFrom, row.lumens, row.watts])).toEqual([
      ["40° beam", 2, "placeholder", 750, 9],
      ["25° beam", 1, "placeholder", 750, 9],
    ]);
    // 3 x 9 W.
    expect(totalWatts).toBe(27);
  });

  it("takes lumens and watts from a loaded IES file", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    const added = addIes(room.document, {
      name: "spot-25.ies",
      text: writeIes(beamTable({ beamDeg: 25 }), { lumens: 900, watts: 11, name: "25 degree beam" }),
    });
    room.document = added.document;
    room.fixture(zone, choose("test-spot", { iesId: added.id }), 0, 0);
    room.fixture(zone, choose("test-spot"), 1, 0);
    const { rows, totalWatts } = schedule(room.document);
    expect(rows.map((row) => [row.numbersFrom, row.iesFile, row.watts])).toEqual([
      ["ies", "spot-25.ies", 11],
      ["sheet", "", 12.4],
    ]);
    // The file's lumens come from adding up its candela values, so they are close to 900 rather than exact.
    expect(Math.abs((rows[0].lumens ?? 0) / 900 - 1)).toBeLessThan(0.02);
    expect(totalWatts).toBeCloseTo(11 + 12.4, 9);
  });

  it("says so when an IES file can't be read", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    const added = addIes(room.document, { name: "broken.ies", text: "not an IES file" });
    room.document = added.document;
    room.fixture(zone, choose("test-spot", { iesId: added.id }), 0, 0);
    const [row] = schedule(room.document).rows;
    expect(row).toMatchObject({ numbersFrom: "sheet", iesFile: "", lumens: 810 });
    expect(row.assumptions).toContain("The loaded IES file can't be read, so the catalog beam is used");
  });

  it("leaves unknown lumens and watts empty instead of zero", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    room.fixture(zone, choose("test-spot", { optionId: "bare" }), 0, 0);
    room.fixture(zone, choose("test-spot"), 1, 0);
    const { rows, totalWatts } = schedule(room.document);
    expect(rows[0]).toMatchObject({ lumens: null, watts: null, totalWatts: null, cri: null, orderCode: "", numbersFrom: "uncited" });
    expect(totalWatts).toBeCloseTo(12.4, 9);
  });

  it("keeps products and options this version doesn't know visible", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    room.fixture(zone, { familyId: "gone", optionId: "x", cctK: 3000, finish: "" }, 0, 0);
    room.fixture(zone, choose("test-spot", { optionId: "gone-too" }), 1, 0);
    const [gone, option] = schedule(room.document).rows;
    expect(gone).toMatchObject({ product: "Product not in this version's catalog", brand: "", numbersFrom: "missing", watts: null, lumens: null });
    expect(gone.notes).toEqual(['Saved as "gone", which this version\'s catalog doesn\'t have']);
    expect(option.notes).toEqual(["The chosen option isn't in the catalog any more; 20° is used instead"]);
  });

  it("asks to confirm a code that was printed for another color temperature", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    room.fixture(zone, choose("test-spot", { cctK: 2700 }), 0, 0);
    expect(schedule(room.document).rows[0].notes).toEqual(["The order code is listed with 3000 K data; confirm it for 2700 K"]);
    // Without a code, the name can still be about another color temperature than the one in the next column.
    const notes = (label: string) => {
      const own = createCatalog([{ ...TEST_SPOT, options: [{ ...TEST_SPOT.options[0], label, orderCode: undefined }] }]);
      return fixtureSchedule(room.document, sceneOf(room.document), own).rows[0].notes;
    };
    expect(notes("20° beam, 10 W, 3000K")).toEqual(["The option is listed with 3000 K data; confirm it for 2700 K"]);
    expect(notes("20° beam, 10 W")).toEqual([]);
  });

  it("says which fixtures a typed note is for", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    const spot = choose("test-spot");
    room.fixture(zone, spot, 0, 0, { notes: "Over the\nsink" });
    room.fixture(zone, spot, 1, 0, { notes: "Over the sink" });
    const third = room.fixture(zone, spot, 2, 0);
    expect(schedule(room.document).rows[0].notes).toEqual(["D1, D2: Over the sink"]);
    const all = updateFixture(room.document, third, { notes: " Over the sink " });
    expect(schedule(all).rows[0].notes).toEqual(["Over the sink"]);
    // A fixture whose mark was cleared is counted, so the note doesn't start with a bare colon.
    const unmarked = updateFixture(room.document, room.document.fixtures[1].id, { tag: "" });
    expect(schedule(unmarked).rows[0].notes).toEqual(["D1 and 1 unmarked light: Over the sink"]);
  });

  it("cites the file a beam was measured from, until the user loads another", () => {
    const measured = { peakDeg: 0, peakCdPerLumen: 3, half: [10, 10], tenth: [20, 20], sideHalf: 10, sideTenth: 20 } satisfies LightOption["measured"];
    const file = { title: "TS-20 photometry", url: "https://example.com/ts-20.ies", locator: "TS-20.ies" };
    const own = (change: Partial<LightOption>) =>
      createCatalog([{ ...TEST_SPOT, options: [{ ...TEST_SPOT.options[0], measured, measuredCitation: file, ...change }] }]);
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    room.fixture(zone, choose("test-spot"), 0, 0);
    const cited = (from = own({})) => fixtureSchedule(room.document, sceneOf(room.document), from).rows[0].citations.map(({ locator }) => locator);
    // Lumens and watts from the sheet, the beam from the file.
    expect(cited()).toEqual(["p.1", "TS-20.ies"]);
    expect(cited(own({ measured: undefined }))).toEqual(["p.1"]);
    // One document for both is named once.
    expect(cited(own({ citation: file }))).toEqual(["TS-20.ies"]);

    const added = addIes(room.document, { name: "mine.ies", text: writeIes(beamTable({ beamDeg: 25 }), { lumens: 900, watts: 11, name: "Mine" }) });
    room.document = updateFixture(added.document, room.document.fixtures[0].id, { product: choose("test-spot", { iesId: added.id }) });
    expect(cited()).toEqual(["p.1"]);
  });

  it("names the range of lights that change color, not the color shown", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    const tunable: LightFamily = { ...TEST_SPOT, id: "test-tunable", colorMode: "tunable", cctRange: [1800, 6500] };
    const warm: LightFamily = { ...TEST_SPOT, id: "test-warm", colorMode: "warm-dim", cctOptions: [3000], cctRange: [1800, 3000] };
    room.fixture(zone, { familyId: "test-tunable", optionId: "narrow", cctK: 2700, finish: "White" }, 0, 0);
    room.fixture(zone, { familyId: "test-tunable", optionId: "narrow", cctK: 4000, finish: "White" }, 1, 0);
    room.fixture(zone, { familyId: "test-warm", optionId: "narrow", cctK: 3000, finish: "White" }, 2, 0);
    const { rows } = fixtureSchedule(room.document, sceneOf(room.document), createCatalog([tunable, warm]));
    expect(rows.map((row) => [row.quantity, row.cct])).toEqual([
      [2, "1800 to 6500 K, tunable"],
      [1, "3000 K, warm dim to 1800 K"],
    ]);
  });

  it("lists fixtures without a zone", () => {
    const room = new TestRoom();
    room.zone("Zone 1", "0-10v");
    room.fixture("deleted-zone", choose("test-spot"), 0, 0);
    expect(schedule(room.document).rows[0].zones).toEqual(["No zone"]);
    // Nobody knows how that one dims, so it doesn't share a row with the 0-10V ones.
    room.fixture(room.zone("", "0-10v"), choose("test-spot"), 1, 0);
    expect(schedule(room.document).rows.map((row) => [row.zones, row.controls])).toEqual([
      [["No zone"], []],
      [["Unnamed zone"], ["0-10v"]],
    ]);
  });

  it("gives every control type its own row, because each needs its own driver", () => {
    const room = new TestRoom();
    const [hall, living, dining, den] = [room.zone("Hall", "0-10v"), room.zone("Living", "dali"), room.zone("Dining", "lutron-ecosystem"), room.zone("Den", "0-10v")];
    const spot = choose("test-spot");
    [hall, hall, living, dining, den].forEach((zone, x) => room.fixture(zone, spot, x, 0));
    const { rows, quantity } = schedule(room.document);
    expect(rows.map((row) => [row.mark, row.quantity, row.controls, row.zones, row.orderCode])).toEqual([
      ["A", 3, ["0-10v"], ["Hall", "Den"], "TS-20"],
      ["B", 1, ["dali"], ["Living"], "TS-20"],
      ["C", 1, ["lutron-ecosystem"], ["Dining"], "TS-20"],
    ]);
    expect(quantity).toBe(5);
  });

  it("leaves a placeholder in one row until the real product is picked", () => {
    const room = new TestRoom();
    const [living, hall] = [room.zone("Living", "dali"), room.zone("Hall", "phase")];
    room.fixture(hall, choose("generic-downlight"), 0, 0);
    room.fixture(living, choose("generic-downlight"), 1, 0);
    expect(schedule(room.document).rows.map((row) => [row.quantity, row.zones, row.controls])).toEqual([[2, ["Living", "Hall"], ["dali", "phase"]]]);
  });

  it("says when the version on the order isn't listed for the control of its zone", () => {
    const own = createCatalog([
      {
        ...TEST_SPOT,
        controls: ["phase", "0-10v"],
        // The library knows which dimming this article takes, although the product line comes with more.
        options: [TEST_SPOT.options[0], { ...TEST_SPOT.options[0], id: "article", orderCode: "TS-20-DALI", controls: ["dali"] }],
      },
      ...GENERIC_FAMILIES,
    ]);
    const room = new TestRoom();
    const [living, hall, closet] = [room.zone("Living", "0-10v"), room.zone("Hall", "dali"), room.zone("Closet", "switched")];
    const article = choose("test-spot", { optionId: "article" });
    for (const [zone, product] of [[living, article], [hall, article], [hall, choose("test-spot")], [closet, article], [hall, choose("generic-downlight")]] as const) {
      room.fixture(zone, product, room.document.fixtures.length, 0);
    }
    const { rows } = fixtureSchedule(room.document, sceneOf(room.document), own);
    expect(rows.map((row) => [row.orderCode, row.controls, row.notes])).toEqual([
      ["TS-20-DALI", ["0-10v"], ["Listed for DALI, but its zone is set to 0-10V"]],
      ["TS-20-DALI", ["dali"], []],
      ["TS-20", ["dali"], ["Listed for phase dimming and 0-10V, but its zone is set to DALI"]],
      // Dimmable lights work on a plain switch, and a placeholder has no code to get wrong.
      ["TS-20-DALI", ["switched"], []],
      ["", ["dali"], []],
    ]);
  });
});
