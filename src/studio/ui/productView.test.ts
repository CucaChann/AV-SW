import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { defaultChoice } from "../model/operations";
import { beamRange, brandsOf, closestOption, filterLines, outputRange, productLines, searchLines, startingWith, switchFamily } from "./productView";

const catalog = studioCatalog();
const lines = productLines(catalog);
const line = (id: string) => lines.find((item) => item.id === id)!;

describe("product browser", () => {
  it("lists each product line once, with its light sources together", () => {
    expect(new Set(lines.map((item) => item.id)).size).toBe(lines.length);
    expect(line("dmf-m-series-downlight").families.length).toBeGreaterThan(1);
    expect(lines.reduce((total, item) => total + item.families.length, 0)).toBe(catalog.families.length);
  });

  it("puts makers before generic lights", () => {
    const brands = brandsOf(lines).map((item) => item.brand);
    expect(brands[brands.length - 1]).toBe("Generic");
    expect(brands).toEqual(expect.arrayContaining(["Ketra", "Rania", "QTL", "DMF"]));
  });

  it("finds products by any mix of words", () => {
    const found = filterLines(lines, { text: "ketra wall wash" });
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((item) => item.brand === "Ketra")).toBe(true);
    expect(filterLines(lines, { text: "ketra zebra" })).toEqual([]);
    // Not a whole order code, but what people know a strip by.
    expect(filterLines(lines, { text: "7WDC" }).map((item) => item.id)).toContain("pureedge-reveal-wall-wash-2");
    expect(filterLines(lines, { brand: "QTL", groups: ["Linear"] }).every((item) => item.brand === "QTL")).toBe(true);
  });

  it("finds what belongs in the other list too, and what is called so before what only mentions it", () => {
    const linear = lines.filter(({ group }) => group === "Linear");
    const lights = lines.filter(({ group }) => group !== "Linear");
    const found = searchLines(lights, linear, { text: "opti optics" });
    expect(found[0].id).toBe("qtl-opti-optics-02");
    for (const text of ["OPTI-OPTICS", "optics opti", "qtl opti opt"]) expect(searchLines(lights, linear, { text })[0].id, text).toBe("qtl-opti-optics-02");
    expect(new Set(found)).toEqual(new Set(filterLines(lines, { text: "opti optics" })));
    expect(searchLines(linear, lights, { text: "dmf x series" })[0].brand).toBe("DMF");
    // In its own list a product doesn't stand behind one of the other.
    const lutron = searchLines(lights, linear, { text: "rania" }).map(({ group }) => group === "Linear");
    expect(lutron.indexOf(true)).toBeGreaterThan(0);
    expect(searchLines(lights, linear, { text: " " })).toEqual(lights);
    expect(searchLines(lights, linear, { text: "optics", groups: ["Pendants"] }).every(({ group }) => group === "Pendants")).toBe(true);
  });

  it("describes output and beams in plain numbers", () => {
    expect(outputRange({ families: [] })).toBeNull();
    expect(outputRange(line("lutron-ketra-ls0-lightbar-slim"))).toMatch(/^[\d,]+ to [\d,]+ lm\/ft$/);
    expect(beamRange(line("lutron-rania-d2"))).toBe("15 to 60°");
  });
});

describe("the order of the products", () => {
  it("starts with the makers asked for and keeps the rest as it was", () => {
    const line = (id: string, brand: string) => ({ ...lines[0], id, brand });
    const given = [line("a", "CSL"), line("b", "DMF"), line("c", "WAC"), line("d", "DMF")];
    expect(startingWith(given, ["DMF"]).map(({ id }) => id)).toEqual(["b", "d", "a", "c"]);
    expect(startingWith(given, [])).toEqual(given);
  });
});

describe("switching a light in place", () => {
  it("keeps the beam and kind of light when the light source changes", () => {
    const [from, to] = line("dmf-m-series-adjustable").families;
    for (const option of from.options) {
      const next = switchFamily({ ...defaultChoice(from), optionId: option.id }, from, to);
      const found = to.options.find((item) => item.id === next.optionId)!;
      expect(found.form).toBe(option.form);
      expect(to.cctOptions.length === 0 || to.cctOptions.includes(next.cctK)).toBe(true);
    }
  });

  it("doesn't keep the color of the old light in the name of the new one", () => {
    // Every version of this one is named after its color temperature.
    const to = line("modular-smart-kup-recessed-adjustable-3-2").families.find((family) => family.colorMode === "static")!;
    const from = line("dmf-m-series-adjustable").families[0];
    for (const cctK of to.cctOptions) {
      const next = switchFamily({ ...defaultChoice(from), cctK }, from, to);
      expect(next.cctK).toBe(cctK);
      expect(to.options.find((option) => option.id === next.optionId)!.label).toContain(`${cctK}K`);
    }
  });

  it("picks the nearest beam in another product", () => {
    const rania = line("lutron-rania-d2").families[0];
    const ketra = line("lutron-ketra-d2").families[0];
    const from = rania.options.find((item) => item.beamDeg === 25 && item.form === "adjustable")!;
    expect(closestOption(ketra, from)).toMatchObject({ form: "adjustable", beamDeg: 25 });
  });
});
