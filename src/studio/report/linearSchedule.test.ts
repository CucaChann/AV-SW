import { describe, expect, it } from "vitest";
import { lineOf } from "../catalog/bodies";
import { resolveProduct } from "../catalog/resolve";
import { HANGING_BAR, SHELF_LIGHT } from "../catalog/testing/lines";
import { createCatalog, type LightFamily, type LightOption } from "../catalog/types";
import { addElement, addIes, addRun, removeSelection, updateElement } from "../model/operations";
import type { StudioDocument } from "../model/types";
import { formatLength, inches } from "../model/units";
import { lambertTable } from "../photometry/distribution";
import { writeIes } from "../photometry/ies";
import { hasLengthChoice, linearSchedule } from "./linearSchedule";
import type { ReportOptions } from "./input";
import { catalog, choose, emptyRoom, KURV, sceneOf, TestRoom } from "./testRoom";

const schedule = (document: StudioDocument, options?: ReportOptions) => linearSchedule(document, sceneOf(document), catalog, options).rows;

const kurv = choose("qtl-qcap-kurv");
const vers = choose("qtl-vers-flush-02");
const generic = choose("generic-linear", { generic: { beamDeg: 120, lumens: 200, watts: 2.5 } });

/** A room with one phase-dimmed zone and a single free run. */
function single(product: typeof kurv, lengthIn: number, change: Parameters<TestRoom["run"]>[3] = {}, options?: ReportOptions) {
  const room = new TestRoom();
  room.run(room.zone("Cove"), product, lengthIn, change);
  return schedule(room.document, options)[0];
}

describe("linear schedule with QTL's own length rules", () => {
  it("is empty for an empty room", () => {
    expect(linearSchedule(emptyRoom(), sceneOf(emptyRoom()), catalog)).toEqual({ rows: [], units: "imperial" });
  });

  it("orders the longest length that fits and counts its LED", () => {
    // 72.98 in drops to 72 in: 72 / 12 = 6 ft, 6 x 5 W/ft = 30 W, one cut of 6 ft.
    const row = single(kurv, 72.98);
    expect(row).toMatchObject({
      item: 1,
      location: "Room",
      position: "Free run",
      description: "QTL Q-CAP KURV, 5.0 W/ft, Encapsulated Translucent, 3000 K",
      requestedIn: 72.98,
      quantity: 1,
      partNumber: "KURV-SW-WSC-DRY-30-5.0-ENC/TL",
      lengthMode: null,
      actualIn: 72,
      tapeCenteredIn: 72,
      tapeOffsetIn: null,
      offsetPosition: null,
      watts: 30,
      feet: 6,
      roundedFeet: 6,
      totalFeet: 6,
      unverified: true,
    });
    expect(row.notes).toEqual(["L1", "Zone: Cove", 'Shortened from 72.98" to a length QTL makes']);
    expect(row.citations.map(({ title, locator }) => [title, locator])).toEqual([
      ["KURV-SW photometric reports", "p.172"],
      ["Q-CAP KURV", "Technical Information > Rated"],
      ["Q-CAP KURV", "Technical Information > Length"],
    ]);
  });

  it("rounds each piece of a long run up on its own", () => {
    // 240 in is over the 191 in limit: 120 + 120. 10 ft + 10 ft = 20 ft, 20 x 5 = 100 W.
    expect(single(kurv, 240)).toMatchObject({ actualIn: 240, piecesIn: [120, 120], feet: 20, roundedFeet: 20, watts: 100 });
    expect(single(kurv, 240).notes).toContain('2 pieces of 120"');
    // 383 in: 128 + 128 + 127. 10.67 -> 11, 10.67 -> 11, 10.58 -> 11, so 33 ft, where one cut of 31.92 ft would be 32.
    const long = single(kurv, 383);
    expect(long).toMatchObject({ actualIn: 383, piecesIn: [128, 128, 127], roundedFeet: 33, totalFeet: 33 });
    expect(long.notes).toContain('3 pieces: 128" + 128" + 127"');
    expect(long.feet).toBeCloseTo(383 / 12, 9);
    // 383 / 12 x 5 = 159.58 W.
    expect(long.watts).toBeCloseTo(159.583, 3);
  });

  it("says what to buy when a light is cut on site", () => {
    // PureEdge sells this one by the foot: 22 in is cut from 2 ft. 22 / 12 x 2.5 W/ft = 4.58 W.
    const option = { ...KURV.options[0], id: "2wdc", label: "Diffused lens, 2.5 W/ft, 3000K", lens: undefined, wattsPerFt: 2.5, orderCode: "2WDC" };
    const line: LightFamily = { ...KURV, id: "truline", libraryId: "pureedge-truline-5a", brand: "PureEdge", name: "TruLine", options: [option] };
    const room = new TestRoom();
    const zone = room.zone("Low glow");
    const product = { ...kurv, familyId: "truline", optionId: "2wdc" };
    room.run(zone, product, 22);
    room.run(zone, product, 500);
    const { rows } = linearSchedule(room.document, sceneOf(room.document), createCatalog([line]));
    expect(rows[0]).toMatchObject({ requestedIn: 22, actualIn: 22, tapeCenteredIn: 22, roundedFeet: 2, totalFeet: 2 });
    expect(rows[0].watts).toBeCloseTo(4.583, 3);
    expect(rows[0].notes).toEqual(["L1", "Zone: Low glow", 'Order 24" and cut it on site']);
    // 500 in is cut from 42 ft, two lengths of 21 ft: 252 + 248, both 21 ft on the order.
    expect(rows[1]).toMatchObject({ actualIn: 500, piecesIn: [252, 248], roundedFeet: 42 });
    expect(rows[1].notes.slice(2)).toEqual(['2 pieces: 252" + 248"', 'Order 504" and cut it on site']);
    // The option's name already says 3000K, so the description doesn't repeat it.
    expect(rows[0].description).toBe("PureEdge TruLine, Diffused lens, 2.5 W/ft, 3000K");
  });

  it("says which color temperature the lumens are for", () => {
    const at = (cctK: number, own = catalog) => {
      const room = new TestRoom();
      room.run(room.zone("Cove"), { ...kurv, cctK }, 72);
      return linearSchedule(room.document, sceneOf(room.document), own).rows[0].assumptions;
    };
    expect(at(3000)).toEqual([]);
    expect(at(2400)).toEqual(["Lumens were measured at 3000 K"]);
    const citation = { title: "Output by color", url: "https://example.com", locator: "p. 4" };
    const outputByCct = { values: [{ cctK: 2400, factor: 0.9 }, { cctK: 3000, factor: 1 }], citation };
    const withTable = createCatalog([{ ...KURV, options: KURV.options.map((option) => ({ ...option, outputByCct })) }]);
    expect(at(2400, withTable)).toEqual(["Lumens at 2400 K are worked out from the ones at 3000 K with the maker's table"]);
    expect(at(2200, withTable)).toEqual(["The maker's table has no lumens for 2200 K, so these are the ones at 3000 K"]);
  });

  it("finds the length rule by the package when the sheet prints no complete code", () => {
    // 5WDC is made up to 20 ft and 7WDC up to 12 ft, at the same watts per foot here so only the package can tell.
    const version = (packageCode: string) => ({ ...KURV.options[0], id: packageCode, label: packageCode, lens: undefined, wattsPerFt: 6, orderCode: undefined, packageCode });
    const line: LightFamily = { ...KURV, id: "truline", libraryId: "pureedge-truline-5a", brand: "PureEdge", name: "TruLine", options: [version("5WDC"), version("7WDC")] };
    const room = new TestRoom();
    const zone = room.zone("Cove");
    for (const optionId of ["5WDC", "7WDC"]) room.run(zone, { ...kurv, familyId: "truline", optionId }, 200);
    const { rows } = linearSchedule(room.document, sceneOf(room.document), createCatalog([line]));
    expect(rows.map((row) => [row.partNumber, row.piecesIn.length])).toEqual([["", 1], ["", 2]]);
  });

  it("counts LED, not channel, and says which end it is at", () => {
    // 36 in of LED at the start of a 48 in channel: 3 ft, 15 W. The run goes west to east.
    const start = single(kurv, 48, { led: "start", ledLength: inches(36) });
    expect(start).toMatchObject({
      actualIn: 48,
      tapeCenteredIn: null,
      tapeOffsetIn: 36,
      offsetPosition: "start",
      feet: 3,
      roundedFeet: 3,
      watts: 15,
    });
    expect(start.notes).toContain("LED sits at the west end");
    expect(single(kurv, 48, { led: "end", ledLength: inches(36) }).notes).toContain("LED sits at the east end");
    const centered = single(kurv, 48, { led: "centered", ledLength: inches(36) });
    expect(centered).toMatchObject({ tapeCenteredIn: 36, tapeOffsetIn: null, offsetPosition: null, feet: 3 });
    // LED as long as the channel isn't offset, whatever the setting says.
    expect(single(kurv, 48, { led: "end", ledLength: inches(60) })).toMatchObject({ tapeCenteredIn: 48, offsetPosition: null });
  });

  it("names the ends of a vertical run by height", () => {
    const up = { start: [0, 0.5, 0], end: [0, 0.5 + inches(48), 0] } as const;
    const run = (led: "start" | "end") =>
      single(kurv, 48, { start: [...up.start], end: [...up.end], normal: [0, 0, 1], led, ledLength: inches(36) }).notes;
    expect(run("start")).toContain("LED sits at the bottom end");
    expect(run("end")).toContain("LED sits at the top end");
  });

  it("counts LED piece by piece when it stops partway", () => {
    // 240 in in two pieces of 120 with 150 in of LED from the start: 120 + 30 in, 10 ft + 2.5 -> 3 ft = 13 ft.
    expect(single(kurv, 240, { led: "start", ledLength: inches(150) })).toMatchObject({ tapeOffsetIn: 150, feet: 12.5, roundedFeet: 13 });
    // Centered: 45 in dark at either end, 75 + 75 in, 6.25 -> 7 ft each = 14 ft.
    expect(single(kurv, 240, { led: "centered", ledLength: inches(150) })).toMatchObject({ tapeCenteredIn: 150, roundedFeet: 14 });
    // 100 in all in the first piece: 8.33 -> 9 ft.
    expect(single(kurv, 240, { led: "start", ledLength: inches(100) })).toMatchObject({ roundedFeet: 9 });
    // Which end matters in 128 + 128 + 127 in. 200 in from the start: 128 + 72, 11 + 6 = 17 ft.
    // From the end: 73 + 127, 7 + 11 = 18 ft.
    expect(single(kurv, 383, { led: "start", ledLength: inches(200) })).toMatchObject({ roundedFeet: 17 });
    expect(single(kurv, 383, { led: "end", ledLength: inches(200) })).toMatchObject({ roundedFeet: 18 });
  });

  it("leaves the actual length open where QTL publishes no steps", () => {
    const short = single(vers, 48);
    // 48 / 12 = 4 ft, 4 x 5 = 20 W.
    expect(short).toMatchObject({ actualIn: null, lengthMode: null, feet: 4, roundedFeet: 4, watts: 20 });
    expect(short.notes).toContain("Confirm the length with QTL");
    // Over the 98 in limit the cuts aren't known either: 240 / 98 = 2.45, at least 3 pieces.
    const long = single(vers, 240);
    expect(long).toMatchObject({ actualIn: null, feet: 20, roundedFeet: null, totalFeet: null, watts: 100 });
    expect(long.notes).toEqual(["L1", "Zone: Cove", 'Needs at least 3 pieces of up to 98"', "Confirm the length with QTL"]);
  });

  it("flags runs below the minimum", () => {
    expect(single(kurv, 8)).toMatchObject({ actualIn: null, requestedIn: 8 });
    expect(single(kurv, 8).notes).toEqual(["L1", "Zone: Cove", 'Shorter than the 12" minimum', "Confirm the length with QTL"]);
  });

  it("offers Exact and Optimal where the maker does", () => {
    const tunable: LightFamily = { ...KURV, colorMode: "tunable", cctRange: [1800, 6500] };
    const own = createCatalog([tunable]);
    const room = new TestRoom();
    room.run(room.zone("Cove"), kurv, 241);
    const rows = (options?: ReportOptions) => linearSchedule(room.document, sceneOf(room.document), own, options).rows[0];
    // 2 in steps: 241 drops to 240.
    expect(rows()).toMatchObject({ lengthMode: "exact", actualIn: 240 });
    expect(rows().notes).toContain("The Optimal length has to come from QTL");
    expect(rows({ lengthMode: "optimal" })).toMatchObject({ lengthMode: "optimal", actualIn: null });
    expect(rows({ lengthMode: "optimal" }).notes).toContain("Confirm the length with QTL");
    expect(rows().lengthOptions.map((option) => [option.mode, option.lengthIn])).toEqual([
      ["exact", 240],
      ["optimal", null],
    ]);
    // Nobody has to choose while every light in the room comes in one length type.
    expect(hasLengthChoice(linearSchedule(room.document, sceneOf(room.document), own))).toBe(true);
    expect(hasLengthChoice(linearSchedule(room.document, sceneOf(room.document), catalog))).toBe(false);
    expect(hasLengthChoice(linearSchedule(emptyRoom(), sceneOf(emptyRoom()), own))).toBe(false);
  });
});

describe("linear schedule without a length rule", () => {
  it("doesn't turn floating-point noise into another foot", () => {
    // Eight 3 in steps added up in metres: 24 in = 2 ft, not 3.
    let length = 0;
    for (let i = 0; i < 8; i += 1) length += inches(3);
    const row = single(generic, 24, { start: [0, 1, 0], end: [length + 1e-10, 1, 0] });
    expect(row).toMatchObject({ requestedIn: 24, feet: 2, roundedFeet: 2, watts: 5 });
    expect(single(generic, 24.1)).toMatchObject({ roundedFeet: 3 });
  });

  it("tells placeholders apart by their output", () => {
    const row = single(generic, 96);
    // 96 / 12 = 8 ft, 8 x 2.5 = 20 W.
    expect(row).toMatchObject({
      description: "Generic Linear, diffused, 200 lm/ft, 2.5 W/ft, 3000 K, White",
      partNumber: "",
      actualIn: null,
      watts: 20,
      numbersFrom: "placeholder",
      citations: [],
      powerSupply: "Choose with the manufacturer",
    });
    expect(row.notes).toEqual(["L1", "Zone: Cove", "Confirm the length with the manufacturer", "Placeholder product"]);
  });

  it("doesn't say the brand twice", () => {
    const described = (change: Partial<LightFamily>) => {
      const room = new TestRoom();
      room.run(room.zone("Cove"), kurv, 48);
      return linearSchedule(room.document, sceneOf(room.document), createCatalog([{ ...KURV, ...change }])).rows[0].description;
    };
    expect(described({ brand: "Ketra", name: "Ketra G2 Linear" })).toMatch(/^Ketra G2 Linear, 5\.0 W\/ft/);
    expect(described({ brand: "Element", name: "ELEMENT 3" })).toMatch(/^ELEMENT 3, /);
    // Only a whole word counts.
    expect(described({ brand: "Entra", name: "Entrance line" })).toMatch(/^Entra Entrance line, /);
  });

  it("names the millwork and the edge", () => {
    const room = new TestRoom();
    const zone = room.zone("Shelves");
    const niche = addElement(room.document, {
      kind: "niche",
      name: "Bar niche",
      wall: "north",
      along: 0,
      x: 0,
      z: 0,
      rotation: 0,
      elevation: 0.9,
      params: {},
      finishes: {},
    });
    room.document = niche.document;
    const slot = sceneOf(room.document).slots.find((item) => item.id === `${niche.id}/top`);
    if (!slot) throw new Error("The niche has no top edge");
    room.document = addRun(room.document, { product: generic, slot, zoneId: zone }).document;
    const [row] = schedule(room.document);
    expect(row).toMatchObject({ location: "Bar niche", position: slot.label });
    expect(row.requestedIn).toBeCloseTo((slot.end[0] - slot.start[0]) / 0.0254, 2);

    // Without a name the kind of element has to do.
    expect(schedule(updateElement(room.document, niche.id, { name: " " }))[0].location).toBe("Niche");
    // An edge that is gone leaves the run where it was.
    const gone = { ...room.document, elements: [] };
    expect(schedule(gone)[0]).toMatchObject({ location: "Room", position: "Free run" });
    expect(schedule(gone)[0].notes).toContain("The edge it was mounted on is gone");
    expect(schedule(removeSelection(room.document, { kind: "element", id: niche.id }))).toEqual([]);
  });

  it("says when the light isn't listed for the control of its zone", () => {
    const room = new TestRoom();
    for (const [name, control] of [["Cove", "phase"], ["Bar", "dali"]] as const) room.run(room.zone(name, control), kurv, 48);
    expect(schedule(room.document).map((row) => row.notes)).toEqual([
      ["L1", "Zone: Cove"],
      ["L2", "Zone: Bar", "Listed for phase dimming, 0-10V and on/off switching, but its zone is set to DALI"],
    ]);
  });

  it("merges runs only when everything matches, zone and notes too", () => {
    const room = new TestRoom();
    const cove = room.zone("Cove");
    const bar = room.zone("Bar");
    room.run(cove, generic, 30);
    room.run(bar, generic, 30);
    room.run(cove, generic, 30);
    room.run(cove, generic, 30, { notes: "Behind the mirror" });
    room.run(cove, { ...generic, cctK: 2700 }, 30);
    room.run(cove, generic, 31);
    const rows = schedule(room.document);
    expect(rows.map((row) => [row.item, row.quantity, row.zoneName, row.tags, row.totalFeet])).toEqual([
      // 30 / 12 = 2.5 ft, rounded up to 3 for each: 2 x 3 = 6.
      [1, 2, "Cove", ["L1", "L3"], 6],
      [2, 1, "Bar", ["L2"], 3],
      [3, 1, "Cove", ["L4"], 3],
      [4, 1, "Cove", ["L5"], 3],
      [5, 1, "Cove", ["L6"], 3],
    ]);
    expect(rows[2].notes[rows[2].notes.length - 1]).toBe("Behind the mirror");
  });

  it("merges equal runs wherever they are and however they lean", () => {
    const room = new TestRoom();
    const zone = room.zone("Cove");
    // Six runs of 24 11/16 in a foot apart: 24.6875 lies halfway between two thousandths.
    const half = inches(24.6875) / 2;
    for (let i = 0; i < 6; i += 1) {
      const middle = -1 + i * 0.3048;
      room.run(zone, generic, 24.6875, { start: [middle - half, 1, 0], end: [middle + half, 1, 0], roll: i * 10 });
    }
    // The schedule doesn't show the lean, so a second row would look like a mistake.
    expect(schedule(room.document).map((row) => [row.quantity, row.tags.length])).toEqual([[6, 6]]);
  });

  it("names a zone that was left without a name", () => {
    const room = new TestRoom();
    room.run(room.zone(" "), generic, 48);
    room.run("deleted-zone", generic, 48);
    expect(schedule(room.document).map((row) => [row.zoneName, row.notes[1]])).toEqual([
      ["Unnamed zone", "Zone: Unnamed zone"],
      ["No zone", "No zone"],
    ]);
  });

  it("still calls a placeholder one when an IES file gives it numbers", () => {
    const room = new TestRoom();
    // Width, length and height come last on that line: a sample of 4 ft with 1200 lm and 12 W has 3 W/ft.
    const text = writeIes(lambertTable(), { lumens: 1200, watts: 12, name: "Sample" }).replace(" 1 2 0 0 0", " 1 2 0 1.2192 0");
    const added = addIes(room.document, { name: "strip.ies", text });
    room.document = added.document;
    room.run(room.zone("Cove"), { ...generic, iesId: added.id }, 96);
    const [row] = schedule(room.document);
    // 8 ft x 3 W/ft.
    expect(row.watts).toBeCloseTo(24, 1);
    expect(row).toMatchObject({ placeholder: true, numbersFrom: "ies" });
    expect(single(kurv, 48).placeholder).toBe(false);
  });

  it("keeps what the catalog's lumens assume when an IES file only lends its beam", () => {
    const room = new TestRoom();
    const zone = room.zone("Cove");
    // This sample has no length, so nobody can tell its lumens per foot.
    const added = addIes(room.document, { name: "strip.ies", text: writeIes(lambertTable(), { lumens: 1200, watts: 12, name: "Sample" }) });
    room.document = added.document;
    room.run(zone, { ...kurv, cctK: 2700, iesId: added.id }, 48);
    expect(schedule(room.document)[0]).toMatchObject({ numbersFrom: "sheet", assumptions: ["Lumens were measured at 3000 K"] });
  });

  it("writes metric notes in a metric room", () => {
    const room = new TestRoom();
    room.document = { ...room.document, view: { ...room.document.view, units: "metric" } };
    room.run(room.zone("Cove"), kurv, 72.98);
    room.run(room.document.zones[0].id, kurv, 240);
    const rows = schedule(room.document);
    // 72.98 x 25.4 = 1853.7 mm; 120 x 25.4 = 3048 mm.
    expect(rows[0].notes).toContain("Shortened from 1853.7 mm to a length QTL makes");
    expect(rows[1].notes).toContain("2 pieces of 3048 mm");
  });

  it("counts the pieces of a product that comes in one length", () => {
    const bars = (lengthIn: number) => {
      const room = new TestRoom();
      room.run(room.zone("Cove", "0-10v"), choose("test-bar"), lengthIn);
      return schedule(room.document)[0];
    };
    // Three 25.04 in bars fit in 96 in: 75.12 in. 75.12 / 12 x 4 W/ft = 25.04 W.
    const row = bars(96);
    expect(row).toMatchObject({ actualIn: 75.12, piecesIn: [25.04, 25.04, 25.04], partNumber: "TB-25" });
    expect(row.watts).toBeCloseTo(25.04, 6);
    expect(row.notes.slice(2)).toEqual(['Shortened from 96" to a length Test brand makes', '3 pieces of 25 1/16"', "The part # is for one piece"]);
    expect(row.assumptions).toEqual(["Sold as one 25.04 in piece; its output is spread over that length"]);
    expect(bars(25.04).notes).toHaveLength(2);
    expect(bars(20).notes.slice(2)).toEqual(['Shorter than the 25 1/16" minimum', "Confirm the length with Test brand"]);
  });

  it("keeps quiet about how a beam was rebuilt, which doesn't change an order", () => {
    const measured = { peakDeg: 0, peakCdPerLumen: 0.3, half: [60, 60], tenth: [80, 80], sideHalf: 60, sideTenth: 80 } satisfies LightOption["measured"];
    const own = createCatalog([{ ...KURV, options: [{ ...KURV.options[0], measured, assumptions: ["Watts are typical"] }] }]);
    expect(resolveProduct(own, kurv).assumptions).toEqual(["Beam rebuilt from angles measured in the maker's IES file", "Watts are typical"]);
    const room = new TestRoom();
    room.run(room.zone("Cove"), kurv, 72);
    expect(linearSchedule(room.document, sceneOf(room.document), own).rows[0].assumptions).toEqual(["Watts are typical"]);
  });

  it("says how a line of light hangs, and orders equal ones together only when they hang alike", () => {
    const own = createCatalog([HANGING_BAR, SHELF_LIGHT]);
    const room = new TestRoom();
    const zone = room.zone("Dining");
    const hung = (y: number, z: number) => room.run(zone, { familyId: HANGING_BAR.id, optionId: "o", cctK: 3000, finish: "" }, 48, { start: [-0.6096, y, z], end: [0.6096, y, z], normal: [0, -1, 0] });
    const top = room.document.room.height;
    hung(top - inches(40), 0);
    hung(top - inches(40), 0.5);
    hung(top - inches(30), 1);
    const { rows } = linearSchedule(room.document, sceneOf(room.document), own);
    expect(rows.map(({ quantity }) => quantity)).toEqual([2, 1]);
    // The lens is 40 in below the ceiling. What the profile has above the lens isn't cable, and its rim is a little lower.
    const { behind, before } = lineOf({ family: HANGING_BAR, option: HANGING_BAR.options[0] });
    for (const [i, drop] of [inches(40), inches(30)].entries()) {
      expect(rows[i].notes).toContain(`Hangs on ${formatLength(drop - behind, "imperial")} of cable, lower edge ${formatLength(top - drop - before, "imperial")} above the floor`);
    }
    room.document = { ...room.document, runs: [] };
    room.run(zone, { familyId: SHELF_LIGHT.id, optionId: "o", cctK: 3000, finish: "" }, 48);
    expect(linearSchedule(room.document, sceneOf(room.document), own).rows[0].notes.some((note) => note.startsWith("Hangs on"))).toBe(false);
  });

  it("copes with a run that has no length", () => {
    const row = single(kurv, 0);
    expect(row).toMatchObject({ requestedIn: 0, actualIn: null, feet: 0, roundedFeet: 0, watts: 0 });
    expect(row.notes).toContain("The run has no length");
  });
});
