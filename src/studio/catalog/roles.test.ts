import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "./generic";
import { brandProduct, brandsFor, type BrandChoice, type LayoutRole } from "./roles";
import { createCatalog, type ColorMode, type LightFamily, type LightOption } from "./types";
import { studioCatalog } from ".";

const option = (change: Partial<LightOption>): LightOption => ({ id: "o", label: "Version", distribution: "spot", form: "downlight", beamDeg: 40, lumens: 800, watts: 10, ...change });

const family = (id: string, colorMode: ColorMode, options: LightOption[]): LightFamily => ({
  id, brand: "Acme", manufacturer: "Acme", name: id, description: "", group: "Recessed", colorMode, maxTilt: 35,
  cctOptions: [3000], controls: ["phase"], finishes: [], review: "proposed", options,
});

describe("the light source a room uses", () => {
  const modes = (catalog: ReturnType<typeof createCatalog>, brands: BrandChoice, roles: LayoutRole[]) =>
    roles.map((role) => catalog.get(brandProduct(role, catalog, brands)?.familyId ?? "")?.colorMode);

  // The warm-dim downlight and the static accent are the closest fits, so picking light by light would mix them.
  const catalog = createCatalog([
    ...GENERIC_FAMILIES,
    family("white", "static", [option({ id: "down", lumens: 1100 }), option({ id: "aim", form: "adjustable", beamDeg: 25, lumens: 750 })]),
    family("warm", "warm-dim", [option({ id: "down", lumens: 800 }), option({ id: "aim", form: "adjustable", beamDeg: 25, lumens: 1100 })]),
  ]);

  it("is one stand-in for every job when the brand doesn't make the one asked for", () => {
    expect(modes(catalog, { recessed: "Acme", color: "tunable" }, ["general", "accent"])).toEqual(["static", "static"]);
    expect(modes(catalog, { recessed: "Acme", color: "full-color" }, ["general", "accent"])).toEqual(["static", "static"]);
  });

  it("is the one asked for wherever the brand makes it, closest fit or not", () => {
    expect(modes(catalog, { recessed: "Acme", color: "warm-dim" }, ["general", "accent"])).toEqual(["warm-dim", "warm-dim"]);
    expect(modes(catalog, { recessed: "Acme", color: "static" }, ["general", "accent"])).toEqual(["static", "static"]);
  });

  it("never mixes stand-ins in the bundled catalog", () => {
    const bundled = studioCatalog();
    for (const brand of brandsFor(bundled, "recessed")) {
      for (const color of ["static", "warm-dim", "tunable", "full-color"] as const) {
        const used = modes(bundled, { recessed: brand, color }, ["general", "accent"]);
        expect(new Set(used.filter((mode) => mode && mode !== color)).size, `${brand}, ${color}`).toBeLessThan(2);
      }
    }
  });
});
