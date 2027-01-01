import { afterEach, describe, expect, it, vi } from "vitest";
import { studioCatalog } from "../catalog";
import { brandsFor } from "../catalog/roles";
import { favoriteBrands, saveBrands, savedBrands } from "./brandChoice";

const offers = { recessed: ["DMF", "Lucifer"], linear: ["PureEdge", "QTL"], grazer: ["QTL"] };

describe("makers for automatic layouts", () => {
  const store = new Map<string, string>();
  const use = () => vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  it("start with real ones that the catalog has", () => {
    use();
    const catalog = studioCatalog();
    const real = { recessed: brandsFor(catalog, "recessed"), linear: brandsFor(catalog, "linear"), grazer: brandsFor(catalog, "grazer") };
    const first = savedBrands(real);
    expect(real.recessed).toContain(first.recessed);
    expect(real.linear).toContain(first.linear);
    expect(savedBrands({ recessed: [], linear: ["QTL"], grazer: [] })).toEqual({ linear: "QTL" });
  });

  it("are the ones chosen last, also when that was none", () => {
    use();
    saveBrands({ recessed: "Lucifer", linear: "PureEdge", grazer: "QTL", color: "warm-dim" });
    expect(savedBrands(offers)).toEqual({ recessed: "Lucifer", linear: "PureEdge", grazer: "QTL" });
    expect(savedBrands({ ...offers, recessed: ["DMF"] })).toEqual({ linear: "PureEdge", grazer: "QTL" });
    saveBrands({ recessed: "", linear: "" });
    expect(savedBrands(offers)).toEqual({});
  });

  it("lead a list of products, as far as they are in it", () => {
    use();
    expect(favoriteBrands(["CSL", "DMF", "WAC"])).toEqual(["DMF"]);
    saveBrands({ recessed: "WAC", linear: "QTL" });
    expect(favoriteBrands(["CSL", "DMF", "WAC"])).toEqual(["WAC"]);
    expect(favoriteBrands(["CSL"])).toEqual([]);
  });

  it("don't depend on what else is stored, or on being able to store", () => {
    use();
    for (const text of ["{", "7", '"DMF"', '{"recessed":["DMF"],"linear":3}']) {
      store.set("avsw-studio-brands", text);
      expect(() => savedBrands(offers)).not.toThrow();
    }
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("full"); },
    });
    expect(savedBrands(offers)).toEqual({ recessed: "DMF", linear: "QTL" });
    expect(() => saveBrands({ recessed: "DMF" })).not.toThrow();
  });
});
