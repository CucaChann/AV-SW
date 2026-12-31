import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import type { Family, Library, Photometry } from "../../library/schema";
import { emptyLibrary } from "../../library/validate";
import { defaultChoice } from "../model/operations";
import type { DistributionTable } from "../photometry/distribution";
import { libraryLights } from "./fromLibrary";
import { resolveProduct } from "./resolve";
import { brandsFor, productFor } from "./roles";
import { createCatalog, tiltLimit, type LightFamily } from "./types";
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

  it("offers a light source without published output on the closest numbers, and says so", () => {
    const lights = libraryLights(library([family({ specs: { "led.tunableRangesK": spec(["2700-6500"]) } })], [row()]));
    const tunable = lights.find((item) => item.colorMode === "tunable")!;
    const product = resolveProduct(createCatalog(lights), defaultChoice(tunable));
    expect(product.lumens).toBe(800);
    expect(product.assumptions.join()).toMatch(/No output is published for this light source.*static white/);
    expect(product.assumptions.join()).not.toMatch(/Lumens were measured at/);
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
    const withOutput = new Set(bundledLibrary().photometry.map((item) => item.familyId));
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

  it("has a white or a range to choose from", () => {
    each((light) => {
      if (light.colorMode === "static" || light.colorMode === "warm-dim") expect(light.cctOptions.length, light.id).toBeGreaterThan(0);
      else expect(light.cctRange, light.id).toBeDefined();
    });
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
