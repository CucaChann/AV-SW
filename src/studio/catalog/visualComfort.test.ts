import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import { defaultChoice } from "../model/operations";
import { resolveProduct } from "./resolve";
import { washTilt } from "./types";
import { studioCatalog } from "./index";

/** The Element, Entra and Reflections sheets, checked the way a designer meets them: version by version in the studio. */
describe("Visual Comfort lights", () => {
  const catalog = studioCatalog();
  const lines = catalog.families.filter(({ libraryId }) => libraryId?.startsWith("visual-comfort-"));
  const { photometry, sources } = bundledLibrary();
  const rows = photometry.filter(({ familyId }) => familyId.startsWith("visual-comfort-"));
  const line = (name: string) => catalog.get(`visual-comfort-${name}`)!;
  const version = (name: string, optionId: string, cctK = 3000) =>
    resolveProduct(catalog, { ...defaultChoice(line(name)), optionId: `visual-comfort-${optionId}`, cctK });
  const notesOf = (name: string, optionId: string) => (version(name, optionId).option.orderingNotes ?? []).map(({ text }) => text).join("; ");
  /** Every number of an excerpt: "18° - 4,793" gives 18 and 4793. */
  const numbersIn = (excerpt = "") => excerpt.replace(/(\d),(\d{3})/g, "$1$2").split(/[^\d.]+/).map(Number);

  const is48V = (id: string) => /-element-(point|rail|track)-/.test(id);
  /** Lights known from a product page or an old sheet that leaves out the watts, or the CRI the lumens belong to. */
  const noWatts = (id: string) => is48V(id) || /-(essence|encl-4|vale)-/.test(id);
  const noCri = (id: string) => /-(essence|vale|element-multiples-open|element-4-pro-fixed)-/.test(id);

  it("offers as an order code only what the maker sells under that code", () => {
    for (const { id, orderCode, packageCode } of rows) {
      // The LED module of the new ENTRA and the trims of VERSE are articles. Everywhere else the maker prints parts of a code.
      if (orderCode) expect(orderCode, id).toMatch(/^(EN[23]MD-9(30|WD)AA|V3[RS](D|DS|W)WH)$/);
      // A 48 V head has one output, so the type of head names it.
      if (is48V(id)) expect(packageCode, id).toMatch(/^([RS][12]F|R[12]A|T1|L5|L12)$/);
      // ESSENCE names an output by a number. SENA and VALE have an item number for each version.
      else if (/-essence-/.test(id)) expect(packageCode, id).toMatch(/^\d{2,3}$/);
      else if (/-(sena|vale)-/.test(id)) expect(packageCode, id).toMatch(/^(SN4[RS][AF]|GLST151|GLOST150)$/);
      else if (packageCode) expect(packageCode, id).toMatch(/^([HMLX]|LV|L[HO](9?WD|9?TW52|9?TW41)?|L(05|07|08|10|11|12|15|17|19|20|24|27|29|36)(9WD|WD31|TW52|TW41)?)$/);
    }
    expect(version("element-2-adjustable", "element-2-adjustable-30deg-low").option.packageCode).toBe("LO");
    expect(version("element-2-adjustable:warm-dim-1800-3000", "element-2-adjustable-30deg-low-warm-dim").option.packageCode).toBe("LO9WD");
    const modules = [...line("entra-2").options, ...line("entra-2:warm-dim-1800-3000").options].map(({ orderCode, packageCode }) => `${orderCode} ${packageCode}`);
    expect([...new Set(modules)].sort()).toEqual(["EN2MD-930AA L05", "EN2MD-930AA L07", "EN2MD-9WDAA L05", "EN2MD-9WDAA L07"]);
  });

  it("takes numbers from the sheet the row cites", () => {
    const kinds = new Map(sources.map(({ id, kind }) => [id, kind]));
    for (const row of rows) {
      expect(row.notes ?? "", row.id).not.toMatch(/doesn't print this version/);
      // Where the maker prints no watts or no CRI, the row says so. Everything else has them.
      const power = row.inputPowerW ?? row.wattsPerFt;
      if (!power) expect([noWatts(row.id), row.notes], row.id).toEqual([true, expect.stringMatching(/no watts/i)]);
      if (is48V(row.id)) expect(power, row.id).toBeUndefined();
      if (row.cri) expect(row.cri, row.id).toBeGreaterThanOrEqual(80);
      else expect([noCri(row.id), row.notes], row.id).toEqual([true, expect.stringMatching(/CRI/)]);
      // The EXO with two lamps: the sheet prints the watts of each.
      const watts = power ? [/-exo-dual-/.test(row.id) ? power / 2 : power] : [];
      if (kinds.get(row.source.sourceId) === "photometric-file") {
        // The maker's test of this very version; what the sheet prints instead is in the note.
        expect([row.lumens, row.measured?.lumens], row.id).toEqual([undefined, expect.any(Number)]);
        expect(row.notes, row.id).toMatch(/^The (sheet|maker's page) prints .*the maker's test/);
        continue;
      }
      const printed = numbersIn(row.source.excerpt);
      expect(printed, row.id).toEqual(expect.arrayContaining([row.lumens ?? row.lumensPerFt, ...watts]));
      if (row.centerBeamCd) expect(printed, row.id).toContain(row.centerBeamCd);
    }
  });

  it("borrows numbers only where the maker gives none", () => {
    const borrowed = lines.filter(({ options }) => options.some(({ assumptions = [] }) => assumptions.join().includes("no output for this light source")));
    expect(borrowed.map(({ id }) => id).sort()).toEqual([
      "visual-comfort-element-1:warm-dim-1800-3000",
      ...["point-adjustable", "point-fixed", "point-twist", "rail-adjustable", "rail-fixed", "rail-linear", "track-adjustable"].map((name) => `visual-comfort-element-${name}:warm-dim-1800-3000`),
      "visual-comfort-encl-3-ic-remodel:warm-dim-1800-3000",
      "visual-comfort-encl-4-remodel:warm-dim-1800-3000",
      "visual-comfort-encl-4:warm-dim-1800-3000",
      "visual-comfort-reflections-remodel:warm-dim-2000-3000",
      "visual-comfort-reflections-retrofit:warm-dim-2000-3000",
      "visual-comfort-reflections:warm-dim-2000-3000",
    ]);
  });

  it("says when a beam shape comes from a test of static white", () => {
    for (const { id, colorMode, measured } of rows) {
      if (colorMode === "static-white" || !measured) continue;
      const ownTest = /WD|Warm Dim|TW/.test(measured.source.locator ?? "");
      expect(ownTest || measured.notes?.includes("static white"), id).toBe(true);
    }
  });

  it("gives warm dim and tunable white the lumens and watts printed for them", () => {
    const printed: Array<[line: string, packageCode: string, beams: Array<number | undefined>, lumens: number, watts: number]> = [
      ["element-2-adjustable:warm-dim-1800-3000", "LO9WD", [20, 30, 40, 60], 850, 12],
      ["element-2-adjustable:tunable-white-2700-5000", "LH9TW52", [20, 30, 40, 60], 919, 16],
      ["element-2-adjustable:tunable-white-1800-4000", "LH9TW41", [20, 30, 40, 60], 830, 16],
      ["element-3-adjustable:warm-dim-1800-3000", "LHWD", [18, 25, 40, 60], 1225, 16],
      ["element-3-adjustable:warm-dim-1800-3000", "LOWD", [18, 25, 40, 60], 941, 12],
      ["element-3-adjustable:tunable-white-2700-5000", "LHTW52", [18, 25, 40, 60], 1174, 15],
      ["element-3-adjustable:tunable-white-1800-4000", "LHTW41", [18, 25, 40, 60], 1209, 15],
      ["element-3-shallow:warm-dim-1800-3000", "LHWD", [18, 25, 40, 60], 1225, 16],
      ["element-3-shallow:warm-dim-1800-3000", "LOWD", [18, 25, 40, 60], 941, 12],
      ["element-3-fixed:warm-dim-1800-3000", "LHWD", [18, 25, 40, 60], 1300, 17],
      ["element-3-fixed:warm-dim-1800-3000", "LOWD", [18, 25, 40, 60], 900, 12],
      ["element-3-fixed:tunable-white-2700-5000", "LHTW52", [18, 25, 40, 60], 1272, 18],
      ["element-3-fixed:tunable-white-1800-4000", "LHTW41", [18, 25, 40, 60], 1150, 18],
      ["element-3-wall-wash:warm-dim-1800-3000", "LH", [undefined], 900, 17],
      ["element-3-wall-wash:warm-dim-1800-3000", "LO", [undefined], 600, 12],
      ["element-3-wall-wash:tunable-white-2700-5000", "LH", [undefined], 870, 15],
      ["element-3-wall-wash:tunable-white-1800-4000", "LH", [undefined], 800, 15],
      ["element-4-adjustable:warm-dim-1800-3000", "LHWD", [18, 25, 40, 60], 2374, 31],
      ["element-4-adjustable:warm-dim-1800-3000", "LOWD", [18, 25, 40, 60], 1300, 17],
      ["element-4-adjustable:tunable-white-2700-5000", "LHTW52", [18, 25, 40, 60], 2157, 28],
      ["element-4-adjustable:tunable-white-1800-4000", "LHTW41", [18, 25, 40, 60], 1900, 28],
      ["entra-3-remodel:warm-dim-1800-3000", "LH9WD", [20, 40, 65], 925, 18],
      ["entra-3-remodel:warm-dim-1800-3000", "LO9WD", [20, 40, 65], 715, 12],
      ["entra-2-cylinder:warm-dim-1800-3000", "L129WD", [20, 30, 40, 60], 850, 12],
      ["entra-2-cylinder:warm-dim-1800-3000", "L089WD", [20, 30, 40, 60], 479, 8],
      ["entra-3-cylinder:warm-dim-1800-3000", "L129WD", [18, 25, 40, 60], 1000, 12],
      ["entra-3-cylinder:warm-dim-1800-3000", "L159WD", [18, 25, 40, 60], 1300, 15],
      ["entra-3-cylinder:warm-dim-1800-3000", "L199WD", [18, 25, 40, 60], 1600, 19],
      ["element-2-shallow:warm-dim-1800-3000", "LO9WD", [20, 30, 40, 60], 850, 12],
      ["element-2-shallow:tunable-white-2700-5000", "LH9TW52", [20, 30, 40, 60], 919, 16],
      ["element-2-shallow:tunable-white-1800-4000", "LH9TW41", [20, 30, 40, 60], 830, 16],
      ["element-2-remodel:warm-dim-1800-3000", "LO9WD", [20, 30, 40, 60], 850, 12],
      ["element-3-remodel-ic:warm-dim-1800-3000", "LOWD", [20, 30, 40, 60], 739, 12],
      ["element-3-remodel-ic:tunable-white-2700-5000", "LOTW52", [20, 30, 40, 60], 938, 14],
      ["element-3-remodel-ic:tunable-white-1800-4000", "LOTW41", [20, 30, 40, 60], 914, 15],
      ["element-3-remodel-non-ic:warm-dim-1800-3000", "LHWD", [18, 25, 40, 60], 1225, 16],
      ["element-3-remodel-non-ic:warm-dim-1800-3000", "LOWD", [18, 25, 40, 60], 941, 12],
      ...["element-3-shallow-adjustable", "element-3-low-profile", "element-3-remodel-fixed"].flatMap((name): typeof printed => [
        [`${name}:warm-dim-1800-3000`, "LHWD", [18, 25, 40, 60], 1300, 17],
        [`${name}:warm-dim-1800-3000`, "LOWD", [18, 25, 40, 60], 900, 12],
      ]),
      ["element-3-dual:warm-dim-1800-3000", "LHWD", [18, 25, 40, 60], 2600, 34],
      ["element-3-dual:warm-dim-1800-3000", "LOWD", [18, 25, 40, 60], 1800, 24],
      ["element-4-fixed:warm-dim-1800-3000", "LHWD", [18, 25, 40, 60], 2374, 31],
      ["element-4-fixed:warm-dim-1800-3000", "LOWD", [18, 25, 40, 60], 1300, 17],
      ["element-4-fixed:tunable-white-2700-5000", "LHTW52", [18, 25, 40, 60], 2157, 28],
      ["element-4-fixed:tunable-white-1800-4000", "LHTW41", [18, 25, 40, 60], 1900, 28],
      ["element-4-wall-wash:warm-dim-1800-3000", "LH", [undefined], 1875, 29],
      ["element-4-wall-wash:warm-dim-1800-3000", "LO", [undefined], 1000, 17],
      ["element-4-wall-wash:tunable-white-2700-5000", "LH", [undefined], 1742, 28],
      ["element-4-wall-wash:tunable-white-1800-4000", "LH", [undefined], 1550, 28],
      ...([["08", 551, 464, 8], ["12", 826, 697, 12], ["17", 1170, 987, 17], ["24", 1569, 1393, 24], ["29", 2137, 1800, 29]] as const).flatMap(([name, warm, tunable, watts]): typeof printed => [
        ["element-4-pro-adjustable:warm-dim-1800-3000", `L${name}WD31`, [18, 25, 40, 60], warm, watts],
        ["element-4-pro-adjustable:tunable-white-2700-5000", `L${name}TW52`, [18, 25, 40, 60], tunable, watts],
        ["element-4-pro-adjustable:tunable-white-1800-4000", `L${name}TW41`, [18, 25, 40, 60], tunable, watts],
      ]),
      ["entra-3-adjustable:warm-dim-1800-3000", "LH9WD", [20, 40, 65], 981, 15],
      ["entra-3-adjustable:warm-dim-1800-3000", "LO9WD", [20, 40, 65], 721, 11],
      ["entra-3-cylinder-fixed:warm-dim-1800-3000", "L129WD", [18, 25, 40, 60], 1000, 12],
      ["entra-3-cylinder-fixed:warm-dim-1800-3000", "L159WD", [18, 25, 40, 60], 1300, 15],
      ["entra-3-cylinder-fixed:warm-dim-1800-3000", "L199WD", [18, 25, 40, 60], 1600, 19],
      ["entra-2-cylinder-fixed:warm-dim-1800-3000", "L089WD", [20, 30, 40, 60], 479, 8],
    ];
    for (const [name, packageCode, beams, lumens, watts] of printed) {
      const options = line(name).options.filter((option) => option.packageCode === packageCode);
      // Square versions repeat the numbers of the round light, some of them in fewer beams.
      const beamsOf = (square: boolean) => options.filter(({ label }) => /\bsquare\b/.test(label) === square).map(({ beamDeg }) => beamDeg);
      expect(beamsOf(false), `${name} ${packageCode}`).toEqual(beams);
      expect(beams, `${name} ${packageCode} square`).toEqual(expect.arrayContaining(beamsOf(true)));
      for (const option of options) expect([option.lumens, option.watts, option.cri], option.id).toEqual([lumens, watts, 90]);
    }
  });

  it("sells each light source only in the outputs and optics it comes in", () => {
    // Warm dim is Low Output only and tunable white High Output only; the 10° optic has a module of its own.
    const packages = (name: string) => [...new Set(line(name).options.map(({ packageCode }) => packageCode))];
    expect(packages("element-2-adjustable:warm-dim-1800-3000")).toEqual(["LO9WD"]);
    expect(packages("element-2-adjustable:tunable-white-1800-4000")).toEqual(["LH9TW41"]);
    expect(packages("encl-3:warm-dim-1800-3000")).toEqual(["L12"]);
    for (const { colorMode, options, id } of lines) {
      if (colorMode !== "static" && id.includes("-element-")) expect(options.map(({ beamDeg }) => beamDeg), id).not.toContain(10);
    }
    const only = (mode: "warm-dim" | "tunable-white") =>
      rows.filter(({ notOfferedIn }) => notOfferedIn?.colorModes?.includes(mode)).map(({ id }) => id.replace("visual-comfort-", ""));
    const beams = ["20deg", "30deg", "40deg", "60deg"];
    // The Xicato modules come in white of one color only.
    const xicato = (name: string, degrees = [21, 43, 60]) => ["xicato", "xicato-artist"].flatMap((series) => degrees.map((degree) => `${name}-${degree}deg-${series}`));
    const tenDegrees = ["element-3-adjustable-10deg", ...xicato("element-3-adjustable"), "element-3-fixed-10deg", ...xicato("element-3-fixed"), "element-4-adjustable-10deg-low", ...xicato("element-4-adjustable")];
    const brightest = ["18deg", "25deg", "40deg", "60deg"].map((beam) => `element-4-pro-adjustable-${beam}-36w`);
    const highAndLow = (name: string, output: string) => ["", "-90cri"].flatMap((cri) => beams.map((beam) => `${name}-${beam}-${output}${cri}`));
    expect(only("warm-dim")).toEqual([
      ...highAndLow("element-2-adjustable", "high"),
      "element-2-adjustable-wall-wash-high",
      ...[...beams, "wall-wash"].map((beam) => `element-2-adjustable-${beam}-high-square`),
      ...tenDegrees,
      ...["wall-wash", "20deg", "40deg"].map((beam) => `encl-3-${beam}-15w`),
      ...highAndLow("element-2-shallow", "high"),
      ...beams.map((beam) => `element-2-shallow-${beam}-high-square`),
      ...highAndLow("element-2-remodel", "high"),
      "element-2-remodel-wall-wash-high",
      "element-3-remodel-non-ic-10deg-high",
      ...xicato("element-3-remodel-non-ic", [43, 60]),
      ...["element-3-shallow-adjustable", "element-3-low-profile", "element-3-remodel-fixed"].map((name) => `${name}-10deg-high`),
      "element-4-fixed-10deg-low",
      ...xicato("element-4-fixed"),
      ...brightest,
      // On the 48 V rail warm dim comes with the 60° optic only.
      "element-rail-linear-5in-30deg",
      "element-rail-linear-12in-30deg",
    ]);
    expect(only("tunable-white")).toEqual([
      ...highAndLow("element-2-adjustable", "low"),
      ...tenDegrees,
      ...highAndLow("element-2-shallow", "low"),
      "element-4-fixed-10deg-low",
      ...xicato("element-4-fixed"),
      ...brightest,
    ]);
  });

  it("works out other color temperatures with the maker's table", () => {
    const lumens = (name: string, optionId: string, cctK: number) => version(name, optionId, cctK).lumens;
    // At 2200 K this light used to keep the 1440 lm it has at 3000 K.
    expect(lumens("element-3-adjustable", "element-3-adjustable-40deg", 2200)).toBeCloseTo(1440 * 0.6, 6);
    expect(lumens("element-3-adjustable", "element-3-adjustable-40deg", 2400)).toBeCloseTo(1440 * 0.83, 6);
    expect(lumens("element-2-adjustable", "element-2-adjustable-40deg-high", 2700)).toBeCloseTo(1565 * 0.95, 6);
    expect(lumens("element-3-wall-wash", "element-3-wall-wash-high-90cri", 2700)).toBeCloseTo((942 * 0.8) / 0.85, 6);
    expect(lumens("encl-2", "encl-2-wall-wash-8w", 3500)).toBeCloseTo(480 * 1.05, 6);
    expect(lumens("entra-3-remodel", "entra-3-remodel-40deg-low", 4000)).toBeCloseTo(979 * 1.07, 6);
    // The Reflections sheet has no table, but the maker tested the 5 in dome in two colors.
    expect(lumens("reflections", "reflections-5in", 2700)).toBeCloseTo((684 * 461.8) / 668.6, 6);
    const without = lines.filter(({ colorMode, options }) => colorMode === "static" && !options.every(({ outputByCct }) => outputByCct));
    expect(without.map(({ id }) => id.replace("visual-comfort-", "")).filter((id) => !id.startsWith("essence-"))).toEqual([
      // The tables have no factor for the 95 CRI of the Xicato Artist Series.
      ...["3-adjustable", "3-remodel-non-ic", "3-fixed", "4-adjustable", "4-fixed"].map((name) => `element-${name}`),
      "element-multiples-trimmed",
      ...["point-adjustable", "point-twist", "point-fixed", "track-adjustable", "rail-adjustable", "rail-fixed"].map((name) => `element-${name}`),
      "exo-pendant",
      "tellium-head",
      "reflections",
      "reflections-remodel",
      "reflections-retrofit",
      "verse-3-remodel",
      "element-1",
      "entra-2",
      "entra-2-remodel",
      "entra-3",
      "entra-3-remodel-2026",
      // Product pages and old sheets without a table.
      "encl-4",
      "encl-4-remodel",
      "encl-3-ic-remodel",
      "element-4-pro-fixed",
      "element-multiples-open",
      "sena-4",
      "element-rail-linear",
      "ace-head",
      "exo-dual-ceiling",
      "vale-step",
    ]);
    // The cylinders come in 80 CRI at 3500 K and in 90 CRI below it.
    const cylinder = ([2700, 3000, 3500] as const).map((cctK) => version("entra-2-cylinder", "entra-2-cylinder-20deg", cctK));
    expect(cylinder.map(({ option }) => option.cri)).toEqual([90, 90, 80]);
    expect(cylinder.map((product) => product.lumens / 907)).toEqual([0.75 / 0.8, 1, 1 / 0.8].map((factor) => expect.closeTo(factor, 6)));
  });

  it("names no color temperature in a version that comes in several", () => {
    for (const { options } of lines.filter(({ colorMode }) => colorMode === "static")) {
      for (const { label, id } of options) expect(label, id).not.toMatch(/\d{4}\s?K/);
    }
  });

  it("gives the printed tilt of a wall washer without tilting its tested beam again", () => {
    for (const [washer, tilt] of [
      [version("element-2-adjustable", "element-2-adjustable-wall-wash-high"), 15],
      [version("entra-3-remodel", "entra-3-remodel-wall-wash-low"), 30],
    ] as const) {
      expect(washer.option.wallWash?.tiltDeg).toBe(tilt);
      expect(washer.option.measured!.peakDeg).toBeGreaterThanOrEqual(25);
      expect(washTilt(washer)).toBe(0);
    }
  });

  it("dims tunable white with the two drivers made for it", () => {
    const tunable = lines.filter(({ colorMode }) => colorMode === "tunable");
    expect(tunable).toHaveLength(21);
    for (const { controls, id } of tunable) expect(controls, id).toEqual(["0-10v", "dali"]);
    expect(line("element-3-adjustable").controls).toEqual(expect.arrayContaining(["phase", "lutron-ecosystem"]));
  });

  it("tells the person who orders what the code leaves out", () => {
    for (const { options, id } of lines) for (const { orderingNotes } of options) expect(orderingNotes?.length, id).toBeGreaterThan(0);
    expect(notesOf("element-2-adjustable", "element-2-adjustable-30deg-high")).toMatch(/Order the housing and the trim; each has its own code/);
    expect(notesOf("element-2-adjustable", "element-2-adjustable-wall-wash-high")).toMatch(/30° optic/);
    expect(notesOf("element-2-adjustable:tunable-white-1800-4000", "element-2-adjustable-40deg-high-tunable-4000-1800k")).toMatch(/ELT0 .* ELTD/);
    expect(notesOf("element-3-adjustable", "element-3-adjustable-10deg")).toMatch(/its own LED module/);
    expect(notesOf("element-3-shallow", "element-3-shallow-80deg")).toMatch(/B8/);
    expect(notesOf("encl-2", "encl-2-20deg-12w")).toMatch(/20° optic/);
    expect(notesOf("entra-3-remodel", "entra-3-remodel-40deg-low")).toMatch(/insulation/);
    expect(notesOf("entra-2-cylinder", "entra-2-cylinder-40deg")).toMatch(/stem/);
    expect(notesOf("entra-3", "entra-3-40deg-l11")).toMatch(/housing, the LED module and the trim/);
    expect(notesOf("reflections", "reflections-5in")).toMatch(/LED dome/);
  });

  it("warns about versions the maker doesn't list for order", () => {
    const warned = lines.flatMap(({ options }) => options.filter(({ orderingNotes = [] }) => orderingNotes.some(({ warning }) => warning)));
    expect(warned.map(({ id }) => id)).toEqual([
      // The order table has no code for it.
      "visual-comfort-element-3-wall-wash-tunable-4000-1800k",
      // The sheet has High Output, but the maker's page now lists only Low Output.
      ...["20deg-high", "40deg-high", "65deg-high", "20deg-high-warm-dim", "40deg-high-warm-dim", "65deg-high-warm-dim"].map((name) => `visual-comfort-entra-3-adjustable-${name}`),
      // Its transformer may be loaded to a third only.
      "visual-comfort-ace-head-40deg",
    ]);
  });

  it("says where a sheet contradicts itself", () => {
    const doubtful = rows.filter(({ orderingNotes = [] }) => orderingNotes.some(({ text }) => /don't agree/.test(text)));
    expect(doubtful.map(({ id }) => id.replace("visual-comfort-", ""))).toEqual([
      ...["25deg", "60deg", "25deg-square", "60deg-square"].map((beam) => `element-3-fixed-${beam}`),
      ...["element-3-shallow-adjustable", "element-3-low-profile", "element-3-remodel-fixed"].flatMap((name) => [`${name}-25deg-high`, `${name}-60deg-high`]),
    ]);
  });
});
