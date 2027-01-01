import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import type { Family, Library, Photometry } from "../../library/schema";
import { emptyLibrary } from "../../library/validate";
import { placeFixture } from "../light/assemble";
import { addFixtures, defaultChoice } from "../model/operations";
import { TEMPLATES } from "../model/templates";
import { sampleTable, type DistributionTable } from "../photometry/distribution";
import { cylinderOf } from "./bodies";
import { libraryLights } from "./fromLibrary";
import { chosenFamily, resolveProduct } from "./resolve";
import { brandsFor, productFor } from "./roles";
import { createCatalog, tiltLimit, washTilt, type LightFamily } from "./types";
import { studioCatalog } from ".";

const review = { status: "proposed", proposedBy: "test", proposedOn: "2026-01-01" } as const;
const source = { sourceId: "acme-sheet", locator: "p. 2", excerpt: "25° 800 lm" };

const family = (change: Partial<Family> = {}): Family => ({
  id: "acme-d2",
  manufacturerId: "acme",
  ecosystemIds: [],
  name: "Acme D2",
  category: "lighting.downlight",
  mounting: "recessed-ceiling",
  specs: {},
  source,
  review,
  ...change,
});

const row = (change: Partial<Photometry> = {}): Photometry => ({
  id: "acme-d2-25",
  familyId: "acme-d2",
  label: "25°",
  distribution: "spot",
  beamAngleDeg: 25,
  lumens: 800,
  inputPowerW: 10,
  cctK: 3000,
  source,
  review,
  ...change,
});

const library = (families: Family[], photometry: Photometry[]): Library => ({
  ...emptyLibrary(),
  manufacturers: [{ id: "acme", name: "Acme Lighting Inc.", brands: ["Acme"] }],
  sources: [{ id: "acme-sheet", kind: "spec-sheet", title: "D2 sheet", publisher: "acme", url: "https://example.com/d2.pdf" }],
  families,
  photometry,
});

const spec = (value: Family["specs"][string]["value"]) => ({ value, source });

describe("library products in the studio", () => {
  it("carries the printed numbers and where they were printed", () => {
    const [light] = libraryLights(library([family({ specs: { "led.cctOptionsK": spec([2700, 3500]), "optics.apertureIn": spec(2) } })], [row()]));
    expect(light).toMatchObject({ id: "acme-d2", libraryId: "acme-d2", brand: "Acme", name: "D2", group: "Recessed", colorMode: "static", cctOptions: [2700, 3000, 3500], review: "proposed" });
    expect(light.aperture).toBeCloseTo(0.0508);
    expect(light.options[0]).toMatchObject({ form: "downlight", beamDeg: 25, lumens: 800, watts: 10, measuredCctK: 3000 });
    expect(light.options[0].citation).toEqual({ title: "D2 sheet", url: "https://example.com/d2.pdf", locator: "p. 2", excerpt: "25° 800 lm" });
  });

  it("splits a line by light source and keeps the versions together", () => {
    const lights = libraryLights(
      library([family()], [row(), row({ id: "acme-d2-25-wd", colorMode: "warm-dim", cctRangeK: "1800-3000", lumens: 700 })]),
    );
    expect(lights.map(({ id, libraryId, colorMode, lightSource, cctRange }) => ({ id, libraryId, colorMode, lightSource, cctRange }))).toEqual([
      { id: "acme-d2", libraryId: "acme-d2", colorMode: "static", lightSource: "Static white", cctRange: undefined },
      { id: "acme-d2:warm-dim-1800-3000", libraryId: "acme-d2", colorMode: "warm-dim", lightSource: "Warm dim, 3000 to 1800 K", cctRange: [1800, 3000] },
    ]);
  });

  it("offers a light source the library has no output for on the closest numbers, and says so", () => {
    const lights = libraryLights(library([family({ specs: { "led.tunableRangesK": spec(["2700-6500"]) } })], [row()]));
    const tunable = lights.find((item) => item.colorMode === "tunable")!;
    const product = resolveProduct(createCatalog(lights), defaultChoice(tunable));
    expect(product.lumens).toBe(800);
    // Whether the maker prints any is another question: the library may just not have it yet.
    expect(product.assumptions).toContain(
      "The library has no output for this light source yet, so the numbers are the ones for static white; the order code has to come from the maker",
    );
    expect(product.assumptions.join()).not.toMatch(/Lumens were measured at/);
  });

  it("borrows a beam and its numbers, never the code, CRI or color of the light they belong to", () => {
    const rows = [
      row({ id: "wd", label: "25° beam, 12 W, warm dim 3000-1800K", colorMode: "warm-dim", cctRangeK: "1800-3000", cri: 90, orderCode: "D2-9011DWD", packageCode: "9011DWD", orderingNotes: [{ text: "220-240 V article", source }] }),
      row({ id: "white", label: "25° beam, 90+ CRI, 3000K", cri: 90, orderCode: "D2-9010D", centerBeamCd: 3000 }),
    ];
    const lights = libraryLights(library([family({ specs: { "led.warmDimRangesK": spec(["1800-3000", "1800-2700"]), "led.tunableRangesK": spec(["2700-5000"]) } })], rows));
    const [warm] = lights.find((item) => item.lightSource === "Warm dim, 2700 to 1800 K")!.options;
    expect(warm).toMatchObject({ id: "wd", label: "25° beam, 12 W", beamDeg: 25, lumens: 800, watts: 10 });
    const [tunable] = lights.find((item) => item.colorMode === "tunable")!.options;
    expect(tunable).toMatchObject({ id: "white", label: "25° beam", centerBeamCd: 3000 });
    for (const option of [warm, tunable]) {
      expect([option.orderCode, option.packageCode, option.cri, option.orderingNotes]).toEqual([undefined, undefined, undefined, undefined]);
    }
    // The rows' own light sources keep all of it.
    expect(lights.find((item) => item.id === "acme-d2")!.options[0]).toMatchObject({ label: "25° beam, 90+ CRI, 3000K", orderCode: "D2-9010D", cri: 90 });
  });

  it("leaves out versions the sheet doesn't sell with a light source, and the source when none is left", () => {
    const zoom = row({ id: "zoom", label: "Zoom optic", notOfferedIn: { colorModes: ["warm-dim", "tunable-white"], source } });
    const low = row({ id: "low", label: "Low output", lumens: 600, notOfferedIn: { colorModes: ["tunable-white"], source } });
    const lights = libraryLights(
      library([family({ specs: { "led.warmDimRangesK": spec(["1800-3000"]), "led.tunableRangesK": spec(["2700-5000"]) } })], [zoom, low]),
    );
    expect(lights.map((item) => [item.colorMode, item.options.map((option) => option.id)])).toEqual([
      ["static", ["zoom", "low"]],
      ["warm-dim", ["low"]],
    ]);
  });

  it("borrows once where only the CRI sets two versions apart, on the dimmer one", () => {
    const rows = [
      row({ id: "high-80", label: "Wall wash, High Output, 80 CRI", lumens: 1342 }),
      row({ id: "high-90", label: "Wall wash, High Output, 90 CRI", lumens: 942 }),
      row({ id: "low-80", label: "Wall wash, Low Output, 80 CRI", lumens: 853 }),
    ];
    const lights = libraryLights(library([family({ specs: { "led.warmDimRangesK": spec(["1800-3000"]) } })], rows));
    expect(lights[1].options.map(({ id, label, lumens }) => [id, label, lumens])).toEqual([
      ["high-90", "Wall wash, High Output", 942],
      ["low-80", "Wall wash, Low Output", 853],
    ]);
  });

  it("works out other color temperatures from the maker's table", () => {
    const outputByCct = { unit: "factor", values: [{ cctK: 2700, value: 0.92 }, { cctK: 3000, value: 1 }, { cctK: 3500, value: 1.03, cri: 85 }], source: { sourceId: "acme-sheet", locator: "p. 4" } } as const;
    const lights = libraryLights(
      library([family({ specs: { "led.cctOptionsK": spec([2200, 2700, 3000, 3500]) }, outputByCct: { ...outputByCct, values: [...outputByCct.values] } })], [row({ cri: 95, centerBeamCd: 4000, beamAngleDeg: 24 })]),
    );
    const at = (cctK: number) => resolveProduct(createCatalog(lights), { ...defaultChoice(lights[0]), cctK });
    expect(at(3000)).toMatchObject({ lumens: 800, option: { cri: 95, centerBeamCd: 4000 } });
    expect(at(3000).assumptions.join()).not.toMatch(/3000 K/);
    expect(at(2700)).toMatchObject({ lumens: expect.closeTo(736), option: { lumens: expect.closeTo(736), cri: 95, centerBeamCd: expect.closeTo(3680) } });
    expect(at(3500)).toMatchObject({ lumens: expect.closeTo(824), option: { cri: 85 } });
    // The linear schedule prints what the option itself says about its numbers.
    expect(at(2700).option.assumptions).toContain("Lumens at 2700 K are worked out from the ones at 3000 K with the maker's table");
    expect(at(2200).lumens).toBe(800);
    expect(at(2200).option.assumptions).toContain("The maker's table has no lumens for 2200 K, so these are the ones at 3000 K");
    expect(at(2700).option.outputByCct?.citation).toMatchObject({ title: "D2 sheet", locator: "p. 4" });
    // Same beam: more light doesn't change its shape.
    expect(at(2700).table).toBe(at(3000).table);
  });

  it("keeps the measured lumens without a table, and says what they were measured at", () => {
    const lights = libraryLights(library([family({ specs: { "led.cctOptionsK": spec([2700, 3000]) } })], [row()]));
    const product = resolveProduct(createCatalog(lights), { ...defaultChoice(lights[0]), cctK: 2700 });
    expect(product.lumens).toBe(800);
    expect(product.option.assumptions).toContain("Lumens were measured at 3000 K");
    // Asking for one color doesn't change the product for the next light.
    expect(resolveProduct(createCatalog(lights), { ...defaultChoice(lights[0]), cctK: 3000 }).option.assumptions).toBeUndefined();
  });

  it("scales linear light by the foot", () => {
    const outputByCct: Photometry["outputByCct"] = { unit: "lm/ft", values: [{ cctK: 2400, value: 413, cri: 90 }, { cctK: 3000, value: 496, cri: 95 }], source };
    const lights = libraryLights(
      library(
        [family({ category: "lighting.linear", mounting: "linear-recessed", specs: { "led.cctOptionsK": spec([2400, 3000]) } })],
        [row({ distribution: "linear-diffuse", beamAngleDeg: undefined, lumens: undefined, lumensPerFt: 496, wattsPerFt: 7.5, cri: 95, outputByCct })],
      ),
    );
    const { option, lumensPerMeter } = resolveProduct(createCatalog(lights), { ...defaultChoice(lights[0]), cctK: 2400 });
    expect(option).toMatchObject({ lumensPerFt: expect.closeTo(413), wattsPerFt: 7.5, cri: 90 });
    expect(lumensPerMeter).toBeCloseTo(413 / 0.3048);
  });

  it("says so when the sheet doesn't sell a version in the chosen color temperature", () => {
    const lights = libraryLights(
      library([family({ specs: { "led.cctOptionsK": spec([2400, 3000]) } })], [row({ notOfferedIn: { cctK: [2400], source } }), row({ id: "other" })]),
    );
    const at = (cctK: number, optionId: string) => resolveProduct(createCatalog(lights), { ...defaultChoice(lights[0]), cctK, optionId });
    expect(at(2400, "acme-d2-25").option.assumptions).toContain("The sheet doesn't offer this version in 2400 K; choose another color temperature or version");
    expect(at(2400, "acme-d2-25").family.cctOptions).toEqual([3000]);
    expect(at(2400, "other").assumptions.join()).not.toMatch(/doesn't offer/);
    expect(at(2400, "other").family.cctOptions).toEqual([2400, 3000]);
  });

  it("knows the dimming of each version", () => {
    const methods = spec(["reverse-phase", "0-10v", "dali-2"]);
    const lights = libraryLights(
      library(
        [family({ specs: { "dimming.methods": methods, "dimming.tunableMethods": spec(["0-10v", "dali-2"]), "led.tunableRangesK": spec(["2700-6500"]), "led.warmDimRangesK": spec(["1800-3000"]) } })],
        [row({ id: "any" }), row({ id: "dali", label: "DALI", dimmingMethods: { value: ["dali-2"], source } }), row({ id: "dali-too", label: "DALI 2", dimmingMethods: { value: ["dali"], source } })],
      ),
    );
    const catalog = createCatalog(lights);
    const controls = lights.map((light) => light.options.map((option) => chosenFamily(catalog, { ...defaultChoice(light), optionId: option.id })!.controls));
    expect(controls).toEqual([
      [["phase", "0-10v", "dali"], ["dali"], ["dali"]],
      // A row's own dimming is about its own light source; borrowed numbers don't bring it along.
      [["phase", "0-10v", "dali"], ["phase", "0-10v", "dali"], ["phase", "0-10v", "dali"]],
      [["0-10v", "dali"], ["0-10v", "dali"], ["0-10v", "dali"]],
    ]);
    // The control check reads the resolved product, and lists compare families by identity.
    const [any, dali, daliToo] = ["any", "dali", "dali-too"].map((optionId) => resolveProduct(catalog, { ...defaultChoice(lights[0]), optionId }).family);
    expect(any).toBe(lights[0]);
    expect(dali.controls).toEqual(["dali"]);
    expect(dali).toBe(daliToo);
    expect(chosenFamily(catalog, { familyId: "gone", optionId: "", cctK: 3000, finish: "" })).toBeUndefined();
  });

  it("passes on what to know before ordering, with its source", () => {
    const facts = { orderingNotes: [{ text: "Needs a trim", source }], supply: { text: "48 V DC power supply, sold separately", voltageV: 48, source } };
    const lights = libraryLights(
      library(
        [family(facts)],
        [
          row({ id: "plain", packageCode: "9010D" }),
          row({ id: "own", supply: { text: "Remote constant-current driver, sold separately", source }, orderingNotes: [{ text: "220-240 V article", warning: true, source }] }),
        ],
      ),
    );
    const citation = { title: "D2 sheet", locator: "p. 2" };
    const [plain, own] = lights[0].options;
    expect(plain).toMatchObject({ packageCode: "9010D", supply: { text: "48 V DC power supply, sold separately", voltageV: 48, citation }, orderingNotes: [{ text: "Needs a trim", citation }] });
    expect(own.supply).toMatchObject({ text: "Remote constant-current driver, sold separately", citation });
    expect(own.supply?.voltageV).toBeUndefined();
    expect(own.orderingNotes?.map((note) => [note.text, note.warning])).toEqual([["Needs a trim", undefined], ["220-240 V article", true]]);
  });

  it("gives wall washers, and nothing else, the maker's layout", () => {
    const wallWash = { setbackIn: 36, spacingIn: 36, tiltDeg: 15, source };
    const lights = libraryLights(
      library(
        [family({ wallWash })],
        [row(), row({ id: "wash", distribution: "wall-wash", beamAngleDeg: undefined }), row({ id: "close", distribution: "wall-wash", beamAngleDeg: undefined, wallWash: { setbackIn: 20, source } })],
      ),
    );
    const [spot, wash, close] = lights[0].options;
    expect(spot.wallWash).toBeUndefined();
    expect(wash.wallWash).toMatchObject({ tiltDeg: 15, citation: { title: "D2 sheet" } });
    expect(wash.wallWash?.setback).toBeCloseTo(0.9144);
    expect(wash.wallWash?.spacing).toBeCloseTo(0.9144);
    expect(close.wallWash?.setback).toBeCloseTo(0.508);
    expect([close.wallWash?.spacing, close.wallWash?.tiltDeg]).toEqual([undefined, undefined]);
  });

  it("knows which versions aim", () => {
    const lights = libraryLights(
      library(
        [family({ specs: { "optics.maxTiltDeg": spec(40) } })],
        [row({ aiming: "fixed" }), row({ id: "aimed", aiming: "adjustable" }), row({ id: "wash", distribution: "wall-wash", beamAngleDeg: undefined })],
      ),
    );
    const [light] = lights;
    expect(light.options.map((option) => [option.form, tiltLimit({ family: light, option }).degrees])).toEqual([
      ["downlight", 0],
      ["adjustable", 40],
      ["wall-washer", 0],
    ]);
  });

  it("draws what hangs and what is on a wall the way its versions are named", () => {
    const version = (mounting: Family["mounting"], label: string, change: Partial<Photometry> = {}, description = "") =>
      libraryLights(library([family({ mounting, description })], [row({ label, ...change })]))[0].options[0];
    const omni = { distribution: "omni", beamAngleDeg: undefined } as const;
    expect(version("pendant", "20° beam")).toMatchObject({ form: "pendant-cylinder", distribution: "spot", bothWays: undefined });
    expect(version("pendant", "20° beam, wide shade").form).toBe("pendant-shade");
    // A flat ring that glows above and below spreads its light evenly from both.
    expect(version("pendant", "Ring, half up and half down, 40W", omni)).toMatchObject({ form: "pendant-ring", distribution: "spot", bothWays: true });
    expect(version("pendant", "Glass globe, 7W", omni)).toMatchObject({ form: "pendant-globe", distribution: "omni" });
    expect(version("pendant", "59 in long, 34° beams", { lengthIn: 59 })).toMatchObject({ form: "pendant-bar", distribution: "spot" });
    expect(version("wall", "20° beam").form).toBe("wall-cylinder");
    expect(version("wall", "Up and down, 24° each way")).toMatchObject({ form: "wall-up-down", distribution: "spot", beamDeg: 25, bothWays: true, square: true });
    expect(version("wall", "Up and down", {}, "Round wall light").square).toBeUndefined();
    expect(version("wall", "Glass ball, 10W", omni)).toMatchObject({ form: "wall-globe", distribution: "omni" });
    expect(version("wall", "Opal glass, 7W", omni)).toMatchObject({ form: "wall-panel", distribution: "spot" });
    expect(version("wall", "Wall light, 7W", omni, "A smooth cylinder")).toMatchObject({ form: "wall-up-down", distribution: "omni", bothWays: undefined, square: undefined });
  });

  describe("with a glowing tube that hangs as one piece", () => {
    const tube = (description: string, specs: Family["specs"], rows: Array<Partial<Photometry>> = [{}]) =>
      libraryLights(
        library(
          [family({ category: "lighting.linear", mounting: "pendant", description, specs: { "physical.widthIn": spec(1.2), ...specs } })],
          rows.map((change, i) => row({ id: `tube-${i}`, label: "Diffused tube, 7 W/ft", distribution: "omni", beamAngleDeg: undefined, lumens: undefined, lumensPerFt: 1000, wattsPerFt: 7, ...change })),
        ),
      )[0];

    it("makes a light of every size of a ring, with the light of the tube in it", () => {
      const light = tube("Glowing ring that hangs level", { "physical.ringDiametersIn": spec([18, 36]) }, [{}, { label: "Woven tube, 7 W/ft", lumensPerFt: 900 }]);
      expect(light.group).toBe("Pendants");
      expect(light.options.map(({ id, label, form }) => [id, label, form])).toEqual([
        ["tube-0:18", "18 in, Diffused tube, 7 W/ft", "pendant-hoop"],
        ["tube-0:36", "36 in, Diffused tube, 7 W/ft", "pendant-hoop"],
        ["tube-1:18", "18 in, Woven tube, 7 W/ft", "pendant-hoop"],
        ["tube-1:36", "36 in, Woven tube, 7 W/ft", "pendant-hoop"],
      ]);
      const [, wide] = light.options;
      // 36 in across from outside to outside, so the middle of the tube runs around 34.8 in.
      const feet = (Math.PI * 34.8) / 12;
      expect(wide).toMatchObject({ lumens: Math.round(1000 * feet), watts: Math.round(70 * feet) / 10, distribution: "omni" });
      expect([wide.lumensPerFt, wide.wattsPerFt]).toEqual([undefined, undefined]);
      expect(wide.span).toBeCloseTo(0.9144);
      const { lumens, assumptions, table } = resolveProduct(createCatalog([light]), { ...defaultChoice(light), optionId: wide.id });
      expect(lumens).toBe(Math.round(1000 * feet));
      expect(assumptions.join()).toMatch(/times 9\.11 ft of it/);
      expect(totalLight(table)).toBeCloseTo(1, 2);
    });

    it("hangs a ring upright where its description says so", () => {
      expect(tube("Glowing ring that hangs upright from one cable", { "physical.ringDiametersIn": spec([24]) }).options[0]).toMatchObject({ form: "pendant-loop", label: "24 in, Diffused tube, 7 W/ft" });
    });

    it("offers an upright tube in the whole feet it is made in, and no longer than its output allows", () => {
      const lengths = { "linear.minLengthIn": spec(18), "linear.maxLengthIn": spec(96), "linear.lengthIncrementIn": spec(2) };
      const { options } = tube("Slim glowing tube that hangs upright from one cable", lengths, [{}, { lumensPerFt: 500, wattsPerFt: 3, maxLengthIn: { value: 48, source } }]);
      expect(options.every(({ form }) => form === "pendant-tube")).toBe(true);
      expect(options.map(({ id }) => id)).toEqual([...[24, 36, 48, 60, 72, 84, 96].map((inches) => `tube-0:${inches}`), ...[24, 36, 48].map((inches) => `tube-1:${inches}`)]);
      expect(options[0]).toMatchObject({ lumens: 2000, watts: 14 });
      expect(options[6].span).toBeCloseTo(2.4384);
    });

    it("leaves one that is drawn from end to end a line of light", () => {
      expect(tube("Glowing tube on cables", { "physical.longestCableIn": spec(96) }).options[0]).toMatchObject({ form: "linear", lumensPerFt: 1000 });
    });
  });

  it("makes one light of a ring that is plastered into the ceiling, with the load its sheet counts", () => {
    const specs = { "physical.widthIn": spec(0.55), "physical.ringDiametersIn": spec([30, 216]), "linear.ringStripLengthsFt": spec([8, 57]) };
    const ring = (change: Partial<Family>) =>
      libraryLights(
        library([family({ category: "lighting.linear", mounting: "linear-recessed", specs, ...change })], [row({ label: "Diffused lens, 5 W/ft", distribution: "linear-diffuse", beamAngleDeg: undefined, lumens: undefined, lumensPerFt: 300, wattsPerFt: 5 })]),
      )[0];
    const { group, options, profile, flush } = ring({});
    expect([group, profile, flush]).toEqual(["Recessed", undefined, undefined]);
    expect(options.map(({ id, label, form }) => [id, label, form])).toEqual([
      ["acme-d2-25:30", "2.5 ft, Diffused lens, 5 W/ft", "ceiling-ring"],
      ["acme-d2-25:216", "18 ft, Diffused lens, 5 W/ft", "ceiling-ring"],
    ]);
    // Its light is what fits around the ring. Its load is for the 8 ft of strip that the sheet sizes the supply for.
    expect(options[0]).toMatchObject({ lumens: Math.round((300 * Math.PI * 29.45) / 12), watts: 40, distribution: "linear-diffuse" });
    expect(options[0].assumptions!.join()).toMatch(/times 7\.71 ft around the ring\. Watts are for the 8 ft of strip/);
    // Straight ones stay lines, level with the drywall.
    expect(ring({ specs: { "physical.widthIn": spec(0.55) } })).toMatchObject({ group: "Linear", flush: true, options: [{ form: "linear" }] });
  });

  describe("with several cells in a row", () => {
    const rowIn = (change: Partial<Family>, ...rows: Array<Partial<Photometry>>) => libraryLights(library([family(change)], (rows.length ? rows : [{}]).map((item, i) => row({ id: `v${i}`, ...item }))))[0].row;
    const bar = { category: "lighting.fixture", mounting: "track" } as const;

    it("is a row where its record counts the cells or says how wide the light is across them", () => {
      expect(rowIn({})).toBeUndefined();
      expect(rowIn({ specs: { "optics.cellCount": spec(4) } })).toMatchObject({ kind: "cells", count: 4 });
      const narrow = rowIn({ specs: { "physical.shortSideIn": spec(2) } });
      expect(narrow).toMatchObject({ kind: "cells", short: 0.0508 });
      expect(narrow?.count).toBeUndefined();
      // Cells of a strip of light are not worth drawing.
      expect(rowIn({ category: "lighting.linear", mounting: "linear-recessed", specs: { "optics.cellCount": spec(40) } }, { distribution: "linear-diffuse", lumensPerFt: 300, lumens: undefined, inputPowerW: undefined })).toBeUndefined();
    });

    it("tells lamps and heads that turn from cells that don't", () => {
      const two = { "optics.cellCount": spec(2) };
      expect(rowIn({ specs: { ...two, "optics.rotationDeg": spec(355) } })?.kind).toBe("lamps");
      expect(rowIn({ specs: { ...two, "physical.headDiameterIn": spec(3) } })).toMatchObject({ kind: "heads", head: expect.closeTo(0.0762, 6) });
    });

    it("works out how far apart they are from two lengths of a bar", () => {
      const light = rowIn(bar, { lengthIn: 8, cellCount: 8 }, { lengthIn: 14, cellCount: 20, label: "14 in" });
      expect(light?.pitch).toBeCloseTo(0.0127, 6);
      expect(rowIn(bar, { lengthIn: 8, cellCount: 8 })?.pitch).toBeUndefined();
      // A bar on a track is a row even where nobody counted its cells.
      expect(rowIn(bar, { lengthIn: 8 })).toMatchObject({ kind: "cells" });
      expect(rowIn(bar)).toBeUndefined();
    });

    it("has round cells and no trim where its record says so", () => {
      const four = { "optics.cellCount": spec(4) };
      expect(rowIn({ specs: four, description: "Four round cells behind a slot." })?.round).toBe(true);
      expect(rowIn({ specs: four, name: "Acme Slot Trimless" })?.bare).toBe(true);
      expect(rowIn({ specs: four })).toMatchObject({ round: undefined, bare: undefined });
    });
  });

  it("aims a track light unless the sheet says it is fixed", () => {
    const [light] = libraryLights(library([family({ mounting: "track" })], [row(), row({ id: "fixed", aiming: "fixed" }), row({ id: "aimed", aiming: "adjustable" })]));
    expect(light.options.map((option) => tiltLimit({ family: light, option }))).toEqual([
      { degrees: 90, printed: false },
      { degrees: 0, printed: true },
      { degrees: 90, printed: false },
    ]);
  });

  it("spreads a fixed-length bar's output over its length", () => {
    const lights = libraryLights(
      library([family({ category: "lighting.linear", mounting: "track" })], [row({ distribution: "linear-diffuse", beamAngleDeg: undefined, lumens: 800, inputPowerW: 11, lengthIn: 24 })]),
    );
    const { option, assumptions, lumensPerMeter } = resolveProduct(createCatalog(lights), defaultChoice(lights[0]));
    expect(option).toMatchObject({ form: "linear", lumensPerFt: 400, wattsPerFt: 5.5 });
    expect(option.pieceLength).toBeCloseTo(0.6096);
    expect(lumensPerMeter).toBeCloseTo(400 / 0.3048);
    expect(assumptions.join()).toMatch(/one 24 in piece/);
  });

  it("shows a wide beam when no angle is published, never a made-up one", () => {
    const lights = libraryLights(library([family()], [row({ beamAngleDeg: undefined })]));
    const product = resolveProduct(createCatalog(lights), defaultChoice(lights[0]));
    expect(product.beamDeg).toBeNull();
    expect(product.assumptions.join()).toMatch(/No beam angle is published/);
  });

  it("lets a step light without a published beam shine down to the floor", () => {
    const light = family({ mounting: "step" });
    const lights = libraryLights(library([light], [row({ beamAngleDeg: undefined })]));
    const product = resolveProduct(createCatalog(lights), defaultChoice(lights[0]));
    expect(product.option.form).toBe("step");
    expect(product.assumptions.join()).toMatch(/shown falling to the floor/);
    const { document } = addFixtures({ ...TEMPLATES[0].build(studioCatalog()), fixtures: [] }, [{ product: defaultChoice(lights[0]), mount: "wall", position: [0, 0.3, -2], normal: [0, 0, 1] }]);
    const { axis, front } = placeFixture(document.fixtures[0], product, 0);
    const toward = (angle: number) => sampleTable(product.table, angle, 0);
    expect(axis).toEqual([0, 0, 1]);
    expect(front[1]).toBeCloseTo(-1);
    // 45 degrees down against 45 degrees up.
    expect(toward(Math.PI / 4)).toBeGreaterThan(4 * sampleTable(product.table, Math.PI / 4, Math.PI));
  });

  it("lets a step light behind an opal cover glow evenly", () => {
    const light = family({ mounting: "step", description: "Guide light in a wall, behind an opal cover." });
    const lights = libraryLights(library([light], [row({ beamAngleDeg: undefined })]));
    const product = resolveProduct(createCatalog(lights), defaultChoice(lights[0]));
    expect(product.assumptions.join()).toMatch(/a wide, even beam is shown/);
    expect(sampleTable(product.table, Math.PI / 4, 0)).toBeCloseTo(sampleTable(product.table, Math.PI / 4, Math.PI), 6);
  });
});

/** Light in all directions from a table made for one lumen. */
function totalLight({ gammaSteps, cPlanes, cdPerLumen }: DistributionTable) {
  const step = Math.PI / gammaSteps;
  let total = 0;
  for (let plane = 0; plane < cPlanes; plane += 1) {
    for (let g = 0; g <= gammaSteps; g += 1) {
      const weight = g === 0 || g === gammaSteps ? 0.5 : 1;
      total += cdPerLumen[plane * (gammaSteps + 1) + g] * Math.sin(g * step) * weight;
    }
  }
  return (total * step * 2 * Math.PI) / cPlanes;
}

describe("the bundled catalog", () => {
  const catalog = studioCatalog();
  const products = catalog.families.filter((item) => item.review !== "generic");
  const each = (check: (light: LightFamily) => void) => products.forEach(check);

  it("offers every lighting family that publishes its output", () => {
    const { photometry } = bundledLibrary();
    const withOutput = new Set(photometry.map((item) => item.familyId));
    expect(new Set(products.map((item) => item.libraryId))).toEqual(withOutput);
    expect(new Set(catalog.families.map((item) => item.id)).size).toBe(catalog.families.length);
    expect([...new Set(products.map((item) => item.brand))]).toEqual(
      expect.arrayContaining(["QTL", "Ketra", "Rania", "Lumaris", "Orluna", "DMF", "Delta Light", "Modular", "PureEdge Lighting", "Lucifer Lighting", "Element", "Entra"]),
    );
  });

  it("gives every version a beam that adds up and a source to check", () => {
    each((light) => {
      for (const option of light.options) {
        const product = resolveProduct(catalog, { ...defaultChoice(light), optionId: option.id });
        expect(product.option.id, light.id).toBe(option.id);
        expect(option.citation?.url, option.id).toMatch(/^https:/);
        expect(totalLight(product.table), option.id).toBeCloseTo(1, 1);
      }
    });
  });

  it("draws pendants at the size their sheets print", () => {
    const inches = (value: number) => value * 0.0254;
    const body = (id: string) => {
      const family = catalog.get(id)!;
      const { radius, height, diffuser = 0 } = cylinderOf({ family, option: family.options[0] });
      return [radius * 2, height, diffuser].map((size) => Number((size / 0.0254).toFixed(2)));
    };
    // The lower 5.4 in of this one glow; it is no wider there.
    expect(body("dmf-h-series-cylinder-pendant")).toEqual([3.5, 8.5, 5.4]);
    expect(body("visual-comfort-exo-pendant")[0]).toBe(5.2);
    // Cables are made to order, longer than the two lengths in the list.
    const [cylinder] = catalog.get("dmf-x-series-cylinder-pendant")!.options;
    expect(cylinder.longestDrop?.length).toBeCloseTo(inches(156));
    expect(cylinder.stems).toBeUndefined();
    // Rods are not.
    const rods = catalog.families.flatMap(({ brand, options }) => (brand === "Orluna" ? options : [])).filter(({ hangsOn }) => hangsOn === "stem");
    expect(new Set(rods.map(({ stems }) => stems?.text))).toEqual(new Set(["12, 24 and 39 in"]));
  });

  it("has a white or a range to choose from", () => {
    each((light) => {
      if (light.colorMode === "static" || light.colorMode === "warm-dim") expect(light.cctOptions.length, light.id).toBeGreaterThan(0);
      else expect(light.cctRange, light.id).toBeDefined();
    });
  });

  it("keeps each version to its own sheet", () => {
    const chosen = (familyId: string, optionId: string, cctK = 3000) =>
      resolveProduct(catalog, { ...defaultChoice(catalog.get(familyId)!), optionId, cctK });

    // DMF X: tunable white is DALI-2 only, static white in 1000 lm is anything but, and 2700 K gives 0.93 of the light.
    const flood = chosen("dmf-x-series-downlight", "dmf-x-dl-1000lm-flood", 2700);
    expect(flood.family.controls).toEqual(["0-10v", "phase"]);
    expect(flood.lumens).toBeCloseTo(1061 * 0.93, 6);
    expect(chosen("dmf-x-series-downlight:tunable-white-1800-4000", "dmf-x-dl-1000lm-flood-tunable-t1").family.controls).toEqual(["dali"]);
    // 2400 K isn't made in 1500 lm.
    expect(chosen("dmf-x-series-downlight", "dmf-x-dl-1500lm-flood").family.cctOptions).toEqual([2700, 3000, 3500, 4000]);

    const boxy = chosen("delta-light-boxy-r", "delta-light-boxy-r-20-6-9w-3000k");
    expect(boxy.family.controls).toEqual(["switched"]);
    expect(boxy.option.orderingNotes).toMatchObject([{ text: expect.stringMatching(/^220-240 V/), warning: true }, { text: expect.stringMatching(/^Not dimmable/) }]);

    // The strip's 496 lm/ft are for 3000 K; its table prints 413 lm/ft at 90 CRI for 2400 K.
    const wash = chosen("pureedge-reveal-wall-wash-2", "pureedge-rvww2-7wdc-30k", 2400).option;
    expect(wash).toMatchObject({ lumensPerFt: expect.closeTo(413, 6), cri: 90, packageCode: "7WDC", orderCode: undefined });

    expect(washTilt(chosen("lucifer-ctm2-wallwash", catalog.get("lucifer-ctm2-wallwash")!.options[0].id))).toBe(15);
    for (const option of catalog.get("modular-pista-linear-spots-track-48v")!.options) {
      expect(tiltLimit(chosen("modular-pista-linear-spots-track-48v", option.id)), option.id).toEqual({ degrees: 0, printed: true });
      expect(option.supply?.voltageV, option.id).toBe(48);
    }
    // The 10° optic of Element's fixed 3 in comes in static white only.
    expect([...new Set(catalog.get("visual-comfort-element-3-fixed:warm-dim-1800-3000")!.options.map(({ beamDeg }) => beamDeg))]).toEqual([18, 25, 40, 60]);
  });

  it("finds a product for each job in the brands that make one", () => {
    expect(brandsFor(catalog, "recessed")).toEqual(expect.arrayContaining(["Ketra", "Rania", "DMF", "Lucifer Lighting", "Element"]));
    expect(brandsFor(catalog, "linear")).toEqual(expect.arrayContaining(["QTL", "PureEdge Lighting"]));
    const accent = productFor("accent", catalog, { recessed: "Ketra" });
    const light = catalog.get(accent.familyId)!;
    const option = light.options.find((item) => item.id === accent.optionId)!;
    expect(light.brand).toBe("Ketra");
    expect(tiltLimit({ family: light, option }).degrees).toBeGreaterThanOrEqual(20);
    expect(catalog.get(productFor("cove", catalog, { linear: "QTL" }).familyId)!.brand).toBe("QTL");
  });
});
