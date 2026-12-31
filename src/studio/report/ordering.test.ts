import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import type { LightFamily, LightOption } from "../catalog/types";
import { libraryFamily } from "./library";
import { isFixedLength, lengthOrder } from "./ordering";
import { catalog, KURV, TEST_BAR, TEST_SPOT, VERS } from "./testRoom";

const library = bundledLibrary();
const [SW, HE] = KURV.options;
const TUNABLE: LightFamily = { ...KURV, colorMode: "tunable", cctOptions: [], cctRange: [1800, 6500] };

/** Lengths and pieces for a request in inches. */
const order = (family: LightFamily, lengthIn: number, option = family.options[0]) => lengthOrder(library, family, option, lengthIn);

/** The same for one printed output of any linear product in the library. */
function listed(rowId: string, lengthIn: number) {
  const row = library.photometry.find(({ id }) => id === rowId);
  if (!row) throw new Error(`${rowId} isn't in the library`);
  const { id, label, orderCode, packageCode, wattsPerFt, familyId } = row;
  return order({ ...KURV, id: "catalog-id", libraryId: familyId, name: "" }, lengthIn, { ...SW, id, label, orderCode, packageCode, wattsPerFt });
}

describe("library records", () => {
  it("finds a product by id, or by its printed brand and name", () => {
    expect(libraryFamily(library, KURV)?.id).toBe("qtl-qcap-kurv");
    expect(libraryFamily(library, { ...KURV, id: "other-id" })?.id).toBe("qtl-qcap-kurv");
    expect(libraryFamily(library, { ...KURV, id: "other-id", brand: "Someone else", manufacturer: "Someone else" })).toBeNull();
    expect(libraryFamily(library, { ...KURV, id: "other-id", name: "Q-CAP" })).toBeNull();
    // Warm dim, tunable and static white are three catalog entries for one record, and the catalog can shorten the name.
    expect(libraryFamily(library, { ...KURV, id: "qtl-qcap-kurv:warm-dim-1800-3000", libraryId: "qtl-qcap-kurv", name: "KURV" })?.id).toBe("qtl-qcap-kurv");
    expect(libraryFamily(library, TEST_SPOT)).toBeNull();
    // A placeholder never borrows a real product's rules, whatever its name.
    expect(libraryFamily(library, { ...KURV, review: "generic" })).toBeNull();
  });
});

describe("orderable lengths", () => {
  it("drops to the next length QTL makes: static white comes in 1 in steps", () => {
    // 72.98 lies between 72 and 73, and a run has to fit its shelf.
    expect(order(KURV, 72.98).lengths).toEqual([{ mode: null, lengthIn: 72, piecesIn: [72], minimumPieces: 1, cutFromIn: null }]);
    expect(order(KURV, 72).lengths[0].lengthIn).toBe(72);
  });

  it("uses 2 in steps for the high-efficacy version", () => {
    // 71 lies between 70 and 72. 241 drops to 240 and splits into 2 x 120, because one piece stops at 191.
    expect(order(KURV, 71, HE).lengths[0].lengthIn).toBe(70);
    expect(order(KURV, 241, HE).lengths).toEqual([{ mode: null, lengthIn: 240, piecesIn: [120, 120], minimumPieces: 2, cutFromIn: null }]);
  });

  it("splits runs that are longer than one piece", () => {
    // 383 / 191 = 2.005, so 3 pieces: 128 + 128 + 127 = 383.
    expect(order(KURV, 383).lengths[0]).toEqual({ mode: null, lengthIn: 383, piecesIn: [128, 128, 127], minimumPieces: 3, cutFromIn: null });
    // 382 is exactly 2 x 191.
    expect(order(KURV, 382).lengths[0].piecesIn).toEqual([191, 191]);
  });

  it("has no length below the minimum", () => {
    const short = order(KURV, 8);
    expect(short.lengths[0].lengthIn).toBeNull();
    expect(short.shortest?.value).toBe(12);
    expect(short.longest?.value).toBe(191);
    expect(short.shortest?.citation).toMatchObject({ title: "Q-CAP KURV", locator: "Technical Information > Length" });
  });

  it("gives Exact but not Optimal where Optimal needs the maker's chart", () => {
    // Tunable KURV: 2 in steps, both types, and the chart for Optimal isn't in the library.
    expect(order(TUNABLE, 241).lengths).toEqual([
      { mode: "exact", lengthIn: 240, piecesIn: [120, 120], minimumPieces: 2, cutFromIn: null },
      { mode: "optimal", lengthIn: null, piecesIn: [], minimumPieces: 2, cutFromIn: null },
    ]);
  });

  it("never makes up a step: VERS-FLUSH only publishes its limits", () => {
    // 240 / 98 = 2.45, so at least 3 pieces, but which lengths isn't known.
    expect(order(VERS, 240).lengths).toEqual([{ mode: null, lengthIn: null, piecesIn: [], minimumPieces: 3, cutFromIn: null }]);
    expect(order(VERS, 48).lengths).toEqual([{ mode: null, lengthIn: null, piecesIn: [], minimumPieces: 1, cutFromIn: null }]);
    expect(order(VERS, 48).longest?.value).toBe(98);
  });

  it("only answers when every version the product could be agrees", () => {
    // Without a code or label that says HE or not, 71 is orderable in one version and not in the other.
    const unclear = { ...SW, orderCode: undefined, label: "Encapsulated Translucent" };
    expect(order(KURV, 71, unclear).lengths).toEqual([{ mode: null, lengthIn: null, piecesIn: [], minimumPieces: 1, cutFromIn: null }]);
    expect(order(KURV, 72, unclear).lengths[0].lengthIn).toBe(72);
  });

  it("knows high-efficacy light by the ways QTL prints it", () => {
    // HE comes in 2 in steps, standard light in 1 in steps, so only HE drops from 71 to 70.
    const length = (change: Partial<LightOption>) => order(KURV, 71, { ...SW, ...change }).lengths[0].lengthIn;
    expect(length({ orderCode: "KURV-SW-WSC-DRY-30-6.0HE-ENC/TL" })).toBe(70);
    expect(length({ orderCode: undefined, label: "6.0HE W/ft" })).toBe(70);
    expect(length({ orderCode: undefined, label: "6.0WHE-VHO" })).toBe(70);
    expect(length({ orderCode: "KURV-SW-WSC-DRY-30-5.0-ENC/TL" })).toBe(71);
    // Letters that only happen to follow each other.
    expect(length({ label: "5.0 W/ft, White sheen" })).toBe(71);
  });

  it("has nothing to say about light engines without a rule, placeholders and unknown makers", () => {
    const highOutput = { ...SW, orderCode: undefined, label: "6.0HE+ W/ft" };
    expect(order(KURV, 72, highOutput).lengths).toEqual([]);
    expect(order({ ...KURV, colorMode: "warm-dim" }, 72).lengths).toEqual([]);
    const generic = catalog.get("generic-linear");
    expect(generic && order(generic, 72)).toMatchObject({ lengths: [], shortest: null, longest: null, unverified: false });
    expect(order(KURV, 0).lengths).toEqual([]);
  });

  it("finds rules named by package or by output, with their own limits", () => {
    // 229 in is one piece at 1.5 W/ft (up to 768 in) and two at 5 W/ft (up to 228 in).
    expect(listed("qtl-sw24-1-5w-30k", 229)).toMatchObject({ lengths: [{ lengthIn: 229, piecesIn: [229] }], longest: { value: 768 } });
    const strong = listed("qtl-sw24-5w-30k", 229);
    expect(strong).toMatchObject({ lengths: [{ lengthIn: 229, piecesIn: [115, 114] }], shortest: { value: 1 }, longest: { value: 228 } });
    // The record gives no longest length for the whole line, so the rule's own source is cited.
    expect(strong.longest?.citation.locator).toBe("p.1, Ordering, Length");
    // "7WDC" is printed as the code of the 7.5 W/ft version: up to 12 ft on one feed, where 2.5 W/ft goes to 40 ft.
    expect(listed("pureedge-tl5a-7wdc-30k", 156)).toMatchObject({ lengths: [{ lengthIn: 156, piecesIn: [84, 72] }], longest: { value: 144 } });
    expect(listed("pureedge-tl5a-2wdc-30k", 156)).toMatchObject({ lengths: [{ lengthIn: 156, piecesIn: [156] }], longest: { value: 480 } });
    // The high-efficiency strips come in the same packages, so they have the same limits: 5WDC up to 20 ft, 7WDC up to 12 ft.
    expect(listed("pureedge-tl5a-he-6w-30kh", 156)).toMatchObject({ lengths: [{ lengthIn: 156, piecesIn: [156] }], longest: { value: 240 } });
    expect(listed("pureedge-tl5a-he-8-3w-30kh", 360)).toMatchObject({ lengths: [{ lengthIn: 360, piecesIn: [120, 120, 120], minimumPieces: 3 }], longest: { value: 144 } });
  });

  it("gives up an inch or two rather than add a piece", () => {
    // QUOVA comes in 12.16 in plus 2 in steps. For 96 in that is one piece of 12.16 + 41 x 2 = 94.16 in;
    // seven short ones would add up to 95.12 in.
    expect(listed("qtl-quova-standalone-6he-24deg", 96).lengths).toEqual([{ mode: null, lengthIn: 94.16, piecesIn: [94.16], minimumPieces: 1, cutFromIn: null }]);
    // 98.16 in is the longest piece. 144 in takes two: 2 x 12.16 + 59 x 2 = 142.32 in.
    expect(listed("qtl-quova-standalone-6he-24deg", 98.2).lengths[0]).toMatchObject({ lengthIn: 98.16, piecesIn: [98.16] });
    expect(listed("qtl-quova-standalone-6he-24deg", 144).lengths[0]).toMatchObject({ lengthIn: 142.32, piecesIn: [72.16, 70.16] });
    expect(listed("qtl-quova-standalone-6he-24deg", 12).lengths[0].lengthIn).toBeNull();
    // A length it does come in: 12.16 + 10 x 2.
    expect(listed("qtl-quova-standalone-6he-24deg", 32.16).lengths[0].lengthIn).toBe(32.16);
  });

  it("buys the next step up when installers can cut it", () => {
    // PureEdge: "Order in 1' increments, field-cuttable to any length." 22.05 in is a 2 ft length, cut.
    const nightstand = listed("pureedge-tl5a-2wdc-27k", 22.05);
    expect(nightstand.lengths).toEqual([{ mode: null, lengthIn: 22.05, piecesIn: [22.05], minimumPieces: 1, cutFromIn: 24 }]);
    // One foot is the least they sell, and it can be cut too, so nothing is too short.
    expect(listed("pureedge-reveal-cove-5wdc-27k", 8)).toMatchObject({ lengths: [{ lengthIn: 8, cutFromIn: 12 }], shortest: null });
    // Up to 20 ft a piece: 245 in takes 21 ft in two, and only the second is cut. 132 + 113 = 245.
    const wash = listed("pureedge-rvww2-5wdc-27k", 245);
    expect(wash.lengths[0]).toMatchObject({ lengthIn: 245, piecesIn: [132, 113], cutFromIn: 252 });
    expect(wash.citations.map(({ excerpt }) => excerpt)).toContain("sold in 1' increments up to 20' and can be cut in the field.");
    // Whole feet arrive in the right length, and nobody buys another foot to fill half an inch.
    expect(listed("pureedge-tl5a-2wdc-27k", 24).lengths[0]).toMatchObject({ lengthIn: 24, cutFromIn: null });
    expect(listed("pureedge-tl5a-2wdc-27k", 24.5).lengths[0]).toMatchObject({ lengthIn: 24, piecesIn: [24], cutFromIn: null });
    // Ketra's light bar isn't sold that way.
    expect(listed("lutron-ketra-ls0-lightbar-slim-high-output", 95.9).lengths[0]).toMatchObject({ lengthIn: 95, cutFromIn: null });
  });

  it("counts whole pieces of a product that comes in one length", () => {
    // Ketra G2 is a 12 in fixture: 8 of them in 100 in.
    const feet = listed("lutron-ketra-g2-linear-fl-1000", 100);
    expect(feet.lengths).toMatchObject([{ lengthIn: 96, piecesIn: Array.from({ length: 8 }, () => 12) }]);
    expect(isFixedLength(feet)).toBe(true);
    expect(isFixedLength(order(KURV, 72))).toBe(false);
    // The catalog says it for products without a rule. 96 / 25.04 = 3.8, so three; 75.12 in is exactly three.
    const three = [{ mode: null, lengthIn: 75.12, piecesIn: [25.04, 25.04, 25.04], minimumPieces: 3, cutFromIn: null }];
    expect(order(TEST_BAR, 96).lengths).toEqual(three);
    expect(order(TEST_BAR, 75.12).lengths).toEqual(three);
    expect(order(TEST_BAR, 75).lengths[0].piecesIn).toHaveLength(2);
    expect(order(TEST_BAR, 20)).toMatchObject({ lengths: [{ lengthIn: null, piecesIn: [] }], shortest: { value: 25.04, citation: { locator: "p.2" } } });
    expect(isFixedLength(order(TEST_BAR, 96))).toBe(true);
  });

  it("says that nobody has checked these records yet", () => {
    expect(order(KURV, 72).unverified).toBe(true);
    expect(order(KURV, 72).citations).toHaveLength(1);
  });
});
