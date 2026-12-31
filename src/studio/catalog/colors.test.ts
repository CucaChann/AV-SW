import { describe, expect, it } from "vitest";
import { defaultChoice } from "../model/operations";
import { TEMPLATES } from "../model/templates";
import type { ProductChoice } from "../model/types";
import { lambertTable } from "../photometry/distribution";
import { writeIes } from "../photometry/ies";
import { inColor, inVersion, namedColor, sameChange } from "./colors";
import { studioCatalog } from "./index";
import { resolveProduct } from "./resolve";
import { createCatalog, type LightFamily } from "./types";

const family = {
  id: "bar",
  colorMode: "static",
  cctOptions: [2700, 3000, 4000],
  options: [
    { id: "narrow-27", label: "24° beam, 10 W, 2700K" },
    { id: "narrow-30", label: "24° beam, 10 W, 3000K" },
    { id: "wide-30", label: "40° beam, 10 W, 3000K" },
    { id: "any", label: "60° beam" },
  ],
} as LightFamily;
const choice: ProductChoice = { familyId: "bar", optionId: "narrow-27", cctK: 2700, finish: "White" };

describe("colors in version names", () => {
  it("switches to the version that goes with the color", () => {
    expect(inColor(family, choice, 3000)).toMatchObject({ optionId: "narrow-30", cctK: 3000, finish: "White" });
  });

  it("keeps the version when the maker lists no twin, or when it comes in every color", () => {
    expect(inColor(family, choice, 4000)).toMatchObject({ optionId: "narrow-27", cctK: 4000 });
    expect(inColor(family, { ...choice, optionId: "any" }, 3000)).toMatchObject({ optionId: "any", cctK: 3000 });
  });

  it("takes the color from the version picked", () => {
    expect(inVersion(family, choice, "wide-30")).toMatchObject({ optionId: "wide-30", cctK: 3000 });
    expect(inVersion(family, choice, "any")).toMatchObject({ optionId: "any", cctK: 2700 });
  });

  it("leaves ranges in the names of warm-dim versions alone", () => {
    const warm = { ...family, colorMode: "warm-dim", options: [{ id: "w", label: "Warm dim 3000-1800K" }] } as LightFamily;
    expect(namedColor(warm, warm.options[0])).toBeNull();
  });

  it("matches every light in the starter rooms", () => {
    const catalog = studioCatalog();
    for (const template of TEMPLATES) {
      const { fixtures, runs } = template.build(catalog);
      for (const { tag, product } of [...fixtures, ...runs]) {
        const line = catalog.get(product.familyId)!;
        const named = namedColor(line, line.options.find((option) => option.id === product.optionId) ?? line.options[0]);
        if (named) expect(product.cctK, `${template.id} ${tag}`).toBe(named);
      }
    }
  });
});

describe("a loaded IES file", () => {
  const measured = { ...choice, iesId: "ies-1" };

  it("goes when another version is chosen, by its name or by its color", () => {
    expect(inVersion(family, measured, "wide-30")).toEqual({ ...choice, optionId: "wide-30", cctK: 3000 });
    expect(inColor(family, measured, 3000)).toEqual({ ...choice, optionId: "narrow-30", cctK: 3000 });
  });

  it("stays when the version stays", () => {
    expect(inVersion(family, measured, measured.optionId)).toEqual(measured);
    expect(inColor(family, { ...measured, optionId: "any" }, 3000)).toEqual({ ...measured, optionId: "any", cctK: 3000 });
    // No version of this beam comes in 4000 K, so it is still the measured one.
    expect(inColor(family, measured, 4000)).toEqual({ ...measured, cctK: 4000 });
  });

  it("doesn't hide the light and the power of the version chosen next", () => {
    const catalog = studioCatalog();
    const reflections = catalog.get("visual-comfort-reflections")!;
    const [small, , large] = reflections.options;
    const files = [{ id: "ies-1", name: "small.ies", text: writeIes(lambertTable(), { lumens: 700, watts: 9.2, name: small.label }) }];
    const light = { ...defaultChoice(reflections, small), iesId: "ies-1" };
    expect(resolveProduct(catalog, light, files).lumens).toBeCloseTo(700, 0);
    expect(large.lumens).toBeGreaterThan(small.lumens!);
    expect(resolveProduct(catalog, inVersion(reflections, light, large.id), files)).toMatchObject({ lumens: large.lumens, watts: large.watts });
  });
});

describe("the same change on several lights", () => {
  const warm = {
    id: "bar-warm",
    colorMode: "warm-dim",
    cctOptions: [],
    finishes: ["White", "Brass"],
    options: [{ id: "warm", label: "Warm dim 3000-1800K" }],
  } as unknown as LightFamily;
  const cube = {
    id: "cube",
    colorMode: "static",
    cctOptions: [2700, 4000],
    finishes: ["Nickel", "White"],
    options: [
      { id: "cube-27", label: "24° beam, 2700K" },
      { id: "cube-40", label: "24° beam, 4000K" },
    ],
  } as unknown as LightFamily;
  const catalog = createCatalog([{ ...family, finishes: ["White", "Black", "Brass"] } as LightFamily, warm, cube]);
  const start: ProductChoice = { ...choice, optionId: "any", cctK: 3000, iesId: "ies-1" };
  const other: ProductChoice = { ...start, cctK: 4000, finish: "Black", iesId: "ies-2" };
  const { iesId: _start, ...plain } = start;
  const { iesId: _other, ...otherPlain } = other;

  it("changes only what was changed", () => {
    expect(sameChange(catalog, other, start, { ...start, finish: "Brass" })).toEqual({ ...other, finish: "Brass" });
    expect(sameChange(catalog, other, start, { ...start, cctK: 2700 })).toEqual({ ...other, cctK: 2700 });
    expect(sameChange(catalog, other, start, { ...start, iesId: "ies-3" })).toEqual({ ...other, iesId: "ies-3" });
    // Back to catalog data.
    expect(sameChange(catalog, other, start, plain)).toEqual(otherPlain);
    expect(sameChange(catalog, other, start, start)).toEqual(other);
  });

  it("takes each number of a placeholder by itself", () => {
    const generic = { beamDeg: 15, lumens: 500, watts: 7 };
    const wide = { ...otherPlain, generic: { beamDeg: 60, lumens: 2000, watts: 25 } };
    const next = sameChange(catalog, wide, { ...plain, generic }, { ...plain, generic: { ...generic, watts: 8 } });
    expect(next).toEqual({ ...wide, generic: { ...wide.generic, watts: 8 } });
    expect(sameChange(catalog, wide, { ...plain, generic }, { ...plain, generic, finish: "Brass" })).toEqual({ ...wide, finish: "Brass" });
  });

  it("keeps color and finish with another version, but no IES file", () => {
    const named = inVersion(catalog.get("bar")!, start, "wide-30");
    expect(sameChange(catalog, other, start, named)).toEqual({ ...otherPlain, optionId: "wide-30", cctK: 3000 });
    const back = inVersion(catalog.get("bar")!, { ...start, optionId: "wide-30" }, "any");
    expect(sameChange(catalog, { ...other, optionId: "wide-30" }, { ...start, optionId: "wide-30" }, back)).toEqual(otherPlain);
  });

  it("keeps color and finish with another light source as far as that comes in them", () => {
    // What the product fields hand over still has the file.
    const dimmed = { ...start, familyId: "bar-warm", optionId: "warm" };
    expect(sameChange(catalog, start, start, dimmed)).toEqual({ ...plain, familyId: "bar-warm", optionId: "warm" });
    expect(sameChange(catalog, other, start, dimmed)).toEqual({ ...otherPlain, familyId: "bar-warm", optionId: "warm", finish: "White" });
    // This one comes in White, 2700 K and 4000 K, each as a version of its own.
    const cubed = { ...start, familyId: "cube", optionId: "cube-27", cctK: 2700 };
    expect(sameChange(catalog, start, start, cubed)).toEqual({ ...plain, familyId: "cube", optionId: "cube-27", cctK: 2700 });
    expect(sameChange(catalog, other, start, cubed)).toEqual({ ...otherPlain, familyId: "cube", optionId: "cube-40", finish: "White" });
  });

  it("keeps two orders of one real downlight apart", () => {
    const real = studioCatalog();
    const atomos = real.get("lucifer-atomos2-slim-fixed")!;
    const warmWhite = { ...defaultChoice(atomos), cctK: 2400, finish: "White" };
    const coolBronze = { ...defaultChoice(atomos), cctK: 4000, finish: "Architectural Bronze" };
    const next = sameChange(real, coolBronze, warmWhite, { ...warmWhite, finish: "Satin Silver" });
    expect(next).toEqual({ ...coolBronze, finish: "Satin Silver" });
  });
});
