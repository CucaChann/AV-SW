import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import { defaultChoice } from "../model/operations";
import { inches } from "../model/units";
import { resolveProduct } from "./resolve";
import { studioCatalog } from "./index";

/** The Lucifer sheets, checked the way a designer meets them: version by version in the studio. */
describe("Lucifer lights", () => {
  const catalog = studioCatalog();
  const lines = catalog.families.filter(({ brand }) => brand === "Lucifer Lighting");
  const { families, photometry, sources } = bundledLibrary();
  const rows = photometry.filter(({ familyId }) => familyId.startsWith("lucifer-"));
  const line = (familyId: string) => catalog.get(familyId)!;
  const version = (familyId: string, optionId: string, cctK = 3000) => resolveProduct(catalog, { ...defaultChoice(line(familyId)), optionId, cctK });
  const lumensOf = (familyId: string, packageCode: string) =>
    line(familyId)
      .options.filter((option) => option.packageCode === packageCode)
      .map(({ beamDeg, lumens }) => [beamDeg, lumens]);

  it("names the lumen package, which is not a code anyone can order by", () => {
    for (const { id, orderCode, packageCode } of rows) {
      expect(orderCode, id).toBeUndefined();
      expect(packageCode, id).toMatch(/^(\d{4}(D|H|DW[LD]|DT[RH])|\d{2}S\d{2}[A-EH]|90L\d{2}[ABD]W[LD]|90W\d{2}[BE]WL|90T\d{2}[ABD]T[RH]|9[NMLH]|9W[LD]|9030|90L[LD]|90L0[47][AB])$/);
    }
  });

  it("takes lumens, watts, color and CRI of every version from the sheet", () => {
    const kinds = new Map(sources.map(({ id, kind }) => [id, kind]));
    for (const row of rows) {
      expect([row.inputPowerW, row.cctK, row.cri].every(Boolean), row.id).toBe(true);
      // A few square trims stand in no table: their lumens come from the maker's beam file.
      if (kinds.get(row.source.sourceId) === "photometric-file") {
        expect([row.lumens, row.measured?.source.locator], row.id).toEqual([undefined, row.source.locator]);
        continue;
      }
      expect(kinds.get(row.source.sourceId), row.id).toBe("spec-sheet");
      const printed = row.source.excerpt!.split(/[^\d.]+/).map(Number);
      expect(printed, row.id).toEqual(expect.arrayContaining([row.lumens, row.inputPowerW]));
      expect(row.notes ?? "", row.id).not.toMatch(/doesn't print/);
    }
  });

  it("has numbers of its own for every light source, so none is borrowed from another", () => {
    const sourcesOf = (libraryId: string) => lines.filter((family) => family.libraryId === libraryId).map(({ lightSource }) => lightSource).sort();
    const warm = ["Warm dim, 2700 to 1800 K", "Warm dim, 3000 to 1800 K"];
    const atomos = ["Static white", "Tunable white, 1800 to 4000 K", "Tunable white, 2700 to 5000 K", ...warm];
    expect(sourcesOf("lucifer-atomos2-slim-fixed")).toEqual(atomos);
    expect(sourcesOf("lucifer-atomos2-slim-wallwash")).toEqual(atomos);
    expect(sourcesOf("lucifer-atomos2-adjustable")).toEqual(atomos);
    for (const head of ["ctm1-adjustable", "ctm1-wallwash", "ctm2-adjustable", "ctm2-wallwash"]) expect(sourcesOf(`lucifer-${head}`)).toEqual(["Static white", ...warm]);
    for (const family of lines) {
      for (const { id, assumptions } of family.options) expect((assumptions ?? []).join(), `${family.id} ${id}`).not.toMatch(/no output for this light source/);
    }
  });

  it("gives warm dim and tunable white the lumens printed for each beam", () => {
    const beams = (values: number[], [...degrees] = [15, 25, 35, 50, 80]) => expect.arrayContaining(degrees.map((beam, i) => [beam, values[i]]));
    expect(lumensOf("lucifer-atomos2-slim-fixed:warm-dim-1800-2700", "9011DWL")).toEqual(beams([821, 824, 761, 781, 696]));
    expect(lumensOf("lucifer-atomos2-slim-fixed:warm-dim-1800-3000", "9011DWD")).toEqual(beams([834, 837, 780, 809, 724]));
    expect(lumensOf("lucifer-atomos2-slim-fixed:warm-dim-1800-3000", "9015DWD")).toEqual(beams([1005, 1009, 940, 975, 872]));
    expect(lumensOf("lucifer-atomos2-slim-fixed:tunable-white-1800-4000", "9010DTR")).toEqual(beams([764, 762, 708, 782, 632]));
    expect(lumensOf("lucifer-atomos2-slim-fixed:tunable-white-2700-5000", "9010DTH")).toEqual(beams([672, 671, 623, 688, 556]));
    // Tunable white in the deep housing used to be offered with the 779 lm of static white.
    expect(lumensOf("lucifer-atomos2-adjustable:tunable-white-1800-4000", "9010DTR")).toEqual(beams([694, 696, 612, 685, 582]));
    expect(lumensOf("lucifer-atomos2-adjustable:tunable-white-2700-5000", "9010DTH")).toEqual(beams([611, 613, 539, 603, 512]));
    expect(lumensOf("lucifer-atomos2-adjustable:warm-dim-1800-3000", "9011DWD")).toEqual(beams([717, 715, 633, 657, 605]));
    const track = [15, 20, 25, 40, 60];
    expect(lumensOf("lucifer-ctm1-adjustable:warm-dim-1800-2700", "90L11AWL")).toEqual(beams([830, 945, 920, 851, 918], track));
    expect(lumensOf("lucifer-ctm2-adjustable:warm-dim-1800-3000", "90L17AWD")).toEqual(beams([1314, 1309, 1293, 1238, 1100], track));
    expect(lumensOf("lucifer-ctm2-wallwash:warm-dim-1800-2700", "90L17AWL")).toEqual([[undefined, 910]]);
  });

  it("starts warm dim at the white its profile is named for", () => {
    for (const { cctOptions, cctRange, options, id } of lines.filter(({ colorMode }) => colorMode === "warm-dim")) {
      expect(cctOptions, id).toEqual([cctRange![1]]);
      for (const { measuredCctK, packageCode } of options) expect([measuredCctK, packageCode!.slice(-1)], id).toEqual(cctRange![1] === 2700 ? [2700, "L"] : [3000, "D"]);
    }
  });

  it("keeps the 10° and zoom optics to static white", () => {
    for (const { colorMode, options, id } of lines.filter((family) => family.colorMode !== "static")) {
      for (const option of options) expect(option.beamDeg === 10 || /zoom/i.test(option.label), `${id} ${option.id} ${colorMode}`).toBe(false);
    }
    const only = rows.filter(({ notOfferedIn }) => notOfferedIn?.colorModes).map(({ id }) => id.replace(/^lucifer-/, ""));
    expect(only.sort()).toEqual([
      "atomos2-adj-9009h-10",
      "atomos2-adj-zoom-9007d-24",
      "atomos2-adj-zoom-9007d-30",
      "atomos2-adj-zoom-9007d-36",
      "atomos2-adj-zoom-9007d-42",
      "atomos2-adj-zoom-9007d-48",
      "atomos2-adj-zoom-9010d-24",
      "atomos2-adj-zoom-9010d-30",
      "atomos2-adj-zoom-9010d-36",
      "atomos2-adj-zoom-9010d-42",
      "atomos2-adj-zoom-9010d-48",
      "atomos2-slim-9009h-10",
      "atomos2-square-adjustable-9009h-10",
      "atomos2-square-adjustable-zoom-9007d-24",
      "atomos2-square-adjustable-zoom-9007d-30",
      "atomos2-square-adjustable-zoom-9007d-36",
      "atomos2-square-adjustable-zoom-9007d-42",
      "atomos2-square-adjustable-zoom-9007d-48",
      "atomos2-square-adjustable-zoom-9010d-24",
      "atomos2-square-adjustable-zoom-9010d-30",
      "atomos2-square-adjustable-zoom-9010d-36",
      "atomos2-square-adjustable-zoom-9010d-42",
      "atomos2-square-adjustable-zoom-9010d-48",
      "atomos2-square-slim-fixed-9009h-10",
      "ctm1-adj-90s11a-10",
      "ctm2-adj-90s17a-10",
      "cylinder-0-pendant-90s09h-10",
      "cylinder-0-surface-90s09h-10",
      "cylinder-1-pendant-90s17c-10",
      "cylinder-1-stem-90s17c-10",
      "cylinder-1-surface-90s17c-10",
      "cylinder-2-pendant-90s17c-10",
      "cylinder-2-stem-90s17c-10",
      "cylinder-2-surface-90s17c-10",
      "cylinder-3-pendant-90s17c-10",
      "cylinder-3-stem-90s17c-10",
      "cylinder-3-surface-90s17c-10",
      "monopoint-cm1-hang-straight-90s17a-10",
      "monopoint-cm1-surface-90s17a-10",
      "monopoint-cm1-wall-90s17a-10",
      "monopoint-cm2-hang-straight-90s17a-10",
      "monopoint-cm2-surface-90s17a-10",
      "monopoint-cm2-wall-90s17a-10",
    ]);
  });

  it("works out other color temperatures with the maker's scale", () => {
    expect(version("lucifer-atomos2-adjustable", "lucifer-atomos2-adj-9010d-25", 2400).lumens).toBeCloseTo(773 * 0.76, 6);
    expect(version("lucifer-atomos2-slim-fixed", "lucifer-atomos2-slim-9010d-25", 2700).lumens).toBeCloseTo(848 * 0.95, 6);
    expect(version("lucifer-atomos2-slim-wallwash", "lucifer-atomos2-slim-ww-9010d-round", 4000).lumens).toBeCloseTo(796 * 1.06, 6);
    expect(version("lucifer-ctm1-adjustable", "lucifer-ctm1-adj-90s11a-25", 2400).lumens).toBeCloseTo(941 * 0.85, 6);
    expect(version("lucifer-ctm2-wallwash", "lucifer-ctm2-ww-90s17a", 3500).lumens).toBeCloseTo(1065 * 1.03, 6);
    // 2400 K is made in 90+ CRI only.
    expect(version("lucifer-atomos2-slim-wallwash", "lucifer-atomos2-slim-ww-9510d-round").family.cctOptions).toEqual([2700, 3000, 3500, 4000]);
    expect(version("lucifer-ctm1-wallwash", "lucifer-ctm1-ww-97s11a").family.cctOptions).toEqual([2700, 3000, 3500, 4000]);
  });

  it("dims tunable white with the drivers made for it", () => {
    for (const family of lines.filter(({ colorMode }) => colorMode === "tunable")) {
      expect(family.controls, family.id).toEqual(expect.arrayContaining(["0-10v", "dali"]));
      expect(["0-10v", "dali", "dmx"], family.id).toEqual(expect.arrayContaining(family.controls));
    }
    expect(line("lucifer-atomos2-slim-fixed").controls).toEqual(expect.arrayContaining(["phase", "lutron-ecosystem"]));
  });

  it("puts the recessed wallwash where the sheet recommends", () => {
    for (const { options, id } of lines.filter(({ libraryId }) => libraryId === "lucifer-atomos2-slim-wallwash")) {
      for (const { wallWash } of options) {
        expect(wallWash?.setback, id).toBeCloseTo(inches(36));
        expect(wallWash?.spacing, id).toBeCloseTo(inches(36));
        expect(wallWash?.tiltDeg, id).toBeUndefined();
      }
    }
  });

  it("tells the person who orders what the package leaves out", () => {
    const notes = (familyId: string, optionId: string) => (version(familyId, optionId).option.orderingNotes ?? []).map(({ text }) => text).join("; ");
    expect(notes("lucifer-atomos2-adjustable", "lucifer-atomos2-adj-9010d-25")).toMatch(/trim and the housing/);
    expect(notes("lucifer-atomos2-adjustable:tunable-white-1800-4000", "lucifer-atomos2-adj-9010dtr-25")).toMatch(/remote driver/);
    expect(notes("lucifer-atomos2-slim-fixed", "lucifer-atomos2-slim-9010d-25")).toMatch(/EcoSystem and DMX/);
    expect(notes("lucifer-atomos2-slim-fixed", "lucifer-atomos2-slim-9010d-80")).toMatch(/wide distribution film/);
    expect(notes("lucifer-atomos2-slim-fixed:warm-dim-1800-3000", "lucifer-atomos2-slim-9011dwd-15")).toMatch(/clear film/);
    const onTrack = new Set(families.filter(({ mounting }) => mounting === "track").map(({ id }) => id));
    for (const { options, id } of lines.filter(({ libraryId }) => onTrack.has(libraryId!))) {
      for (const { orderingNotes } of options) expect(orderingNotes, id).toContainEqual(expect.objectContaining({ text: "Fits Lucifer track only", warning: true }));
    }
  });
});
