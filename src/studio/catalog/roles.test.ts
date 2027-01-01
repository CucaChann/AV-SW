import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "./generic";
import { brandProduct, brandsFor, productFor, type BrandChoice, type LayoutRole } from "./roles";
import { HANGING_BAR, SHELF_LIGHT } from "./testing/lines";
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

describe("what a first layout starts from", () => {
  const bundled = studioCatalog();
  const pick = (role: LayoutRole, brand: string, color?: ColorMode, beamDeg?: number) => {
    const choice = brandProduct(role, bundled, { recessed: brand, linear: brand, color }, { beamDeg })!;
    const line = bundled.get(choice.familyId)!;
    return { line, option: line.options.find(({ id }) => id === choice.optionId)! };
  };

  it("is the plain version of a downlight, round and for a new ceiling", () => {
    const plain = family("plain", "static", [option({ id: "round", lumens: 900 })]);
    const special: LightFamily[] = [
      family("3 in Remodel Downlight", "static", [option({ id: "a" })]),
      family("3 in Pinhole Downlight", "static", [option({ id: "b" })]),
      { ...family("other", "static", [option({ id: "c" })]), description: "Non-IC housing for high ceilings" },
      family("squares", "static", [option({ id: "d", square: true })]),
    ];
    for (const other of special) expect(brandProduct("general", createCatalog([other, plain]), { recessed: "Acme" })!.optionId, other.name).toBe("round");
    // Better than nothing when a brand has no plain one.
    expect(brandProduct("general", createCatalog(special), { recessed: "Acme" })).not.toBeNull();
  });

  it("spreads its light the same way in both directions", () => {
    const measured = (sideHalf: number) => ({ peakDeg: 0, peakCdPerLumen: 1, half: [20, 20] as [number, number], tenth: [35, 35] as [number, number], sideHalf, sideTenth: 40 });
    const lines = family("lines", "static", [option({ id: "oval", measured: measured(10) }), option({ id: "round", lumens: 1000, measured: measured(20) })]);
    expect(brandProduct("general", createCatalog([lines]), { recessed: "Acme" })!.optionId).toBe("round");
  });

  it("is a common light of each brand", () => {
    for (const brand of brandsFor(bundled, "recessed")) {
      for (const beamDeg of [40, 58]) {
        const { line, option: chosen } = pick("general", brand, undefined, beamDeg);
        expect(`${line.name} ${chosen.label}`, brand).not.toMatch(/pinhole|hyperbolic|decorative|each|linear/i);
        expect(chosen.square ?? false, `${brand}: ${chosen.label}`).toBe(false);
      }
    }
  });

  it("leans as far as it has to", () => {
    const stiff = { ...family("stiff", "static", [option({ id: "stiff", form: "adjustable", beamDeg: 25, lumens: 750 })]), maxTilt: 30 };
    const bends = { ...family("bends", "static", [option({ id: "bends", form: "adjustable", beamDeg: 30, lumens: 900 })]), maxTilt: 40 };
    const aims = (tilt?: number) => brandProduct("accent", createCatalog([stiff, bends]), { recessed: "Acme" }, { tilt })?.optionId;
    expect([aims(), aims(28), aims(35), aims(50)]).toEqual(["stiff", "stiff", "bends", undefined]);
  });

  it("is mounted on something, not hung in the open, along millwork and ceilings", () => {
    const catalog = createCatalog([HANGING_BAR, SHELF_LIGHT]);
    for (const role of ["cove", "shelf", "counter", "path"] as const) {
      expect(brandProduct(role, createCatalog([HANGING_BAR]), { linear: "Acme" }), role).toBeNull();
      expect(brandProduct(role, catalog, { linear: "Acme" })!.familyId, role).toBe(SHELF_LIGHT.id);
    }
  });

  it("is a rigid profile with one flat lens on a shelf", () => {
    for (const brand of ["QTL", "PureEdge Lighting"]) {
      for (const color of [undefined, "static", "warm-dim", "tunable"] as const) {
        for (const role of ["cove", "shelf", "counter", "path"] as const) {
          const { line, option: chosen } = pick(role, brand, color);
          const said = `${line.name}: ${line.description} ${chosen.label}`;
          expect(said, `${role}, ${color}`).not.toMatch(/flexible|three sides|two-sided|closet rod|bare|plaster-in|encapsulated|batwing|(white|black|crosswise|lengthwise) louver/i);
        }
      }
    }
  });

  it("is made for a flat ceiling and for the wall it lights", () => {
    for (const brand of brandsFor(bundled, "recessed")) {
      expect(pick("general", brand).line.name, brand).not.toMatch(/sloped/i);
      const washer = brandProduct("wash", bundled, { recessed: brand });
      if (washer) expect(bundled.get(washer.familyId)!.description, brand).not.toMatch(/graz/i);
    }
    for (const brand of brandsFor(bundled, "grazer")) {
      const grazer = bundled.get(brandProduct("grazer", bundled, { linear: brand })!.familyId)!;
      expect(`${grazer.name} ${grazer.description}`, brand).toMatch(/graz/i);
    }
  });

  const COLORS = [undefined, "static", "warm-dim", "tunable", "full-color"] as const;
  const MILLWORK = ["shelf", "counter", "path"] as const;

  it("is nothing that has to be plastered into drywall on a shelf, a cabinet or a stair", () => {
    for (const brand of brandsFor(bundled, "linear")) {
      for (const color of COLORS) {
        const brands = { linear: brand, color };
        const picks = [...MILLWORK.map((role) => brandProduct(role, bundled, brands)), brandProduct("cove", bundled, brands, { onMillwork: true })];
        for (const choice of picks) expect(bundled.get(choice?.familyId ?? "")?.description ?? "", brand).not.toMatch(/plaster-in|mud-in/i);
      }
    }
    // Right for a cove in the ceiling. Everywhere else a maker that has nothing else gets a placeholder.
    const channel = { ...SHELF_LIGHT, id: "in-drywall", brand: "Acme", description: "Plaster-in channel with a diffused lens." };
    const own = createCatalog([...GENERIC_FAMILIES, channel]);
    expect(brandProduct("cove", own, { linear: "Acme" })?.familyId).toBe(channel.id);
    expect(brandProduct("cove", own, { linear: "Acme" }, { onMillwork: true })).toBeNull();
    expect(productFor("shelf", own, { linear: "Acme" }).familyId).toBe("generic-linear");
  });

  it("starts warm dimming from the same white in every kind of light", () => {
    const roles = { recessed: ["general", "accent", "wash"], linear: ["cove", "shelf", "counter", "path", "grazer"] } as const;
    for (const kind of ["recessed", "linear"] as const) {
      for (const brand of brandsFor(bundled, kind)) {
        for (const role of roles[kind]) {
          const choice = brandProduct(role, bundled, { [kind]: brand, color: "warm-dim" });
          if (choice) expect(choice.cctK, `${brand}, ${role}`).toBe(3000);
        }
      }
    }
  });

  it("shows colors well on art and everywhere else", () => {
    for (const brand of brandsFor(bundled, "recessed")) {
      for (const color of COLORS) {
        for (const role of ["general", "accent", "wash"] as const) {
          for (const beamDeg of role === "general" ? [25, 40, 58, 80] : [undefined]) {
            if (!brandProduct(role, bundled, { recessed: brand, color })) continue;
            const { line, option: chosen } = pick(role, brand, color, beamDeg);
            expect(chosen.cri ?? 90, `${role}: ${line.name}, ${chosen.label}`).toBeGreaterThanOrEqual(90);
          }
        }
      }
    }
  });

  it("matches the trims that are there already, unless they don't suit the job", () => {
    const inches = (size: number) => size * 0.0254;
    const line = (id: string, size: number, versions: Partial<LightOption>[]): LightFamily => ({
      ...family(id, "static", versions.map((change, index) => option({ id: `${id}-${index}`, ...change }))),
      aperture: inches(size),
    });
    const spot = { form: "adjustable", beamDeg: 25, lumens: 750 } as const;
    const lines = createCatalog([
      line("down-3", 3, [{}]),
      line("aim-4", 4, [spot]),
      line("square-3", 3, [{ ...spot, square: true }]),
      line("aim-3", 3, [{ ...spot, lumens: 1000 }]),
      line("wide-3", 3, [{ ...spot, beamDeg: 60 }]),
    ]);
    const used = [brandProduct("general", lines, { recessed: "Acme" })!];
    expect(brandProduct("accent", lines, { recessed: "Acme" })!.familyId).toBe("aim-4");
    expect(brandProduct("accent", lines, { recessed: "Acme" }, { used })!.familyId).toBe("aim-3");
    const without = createCatalog(lines.families.filter(({ id }) => id !== "aim-3"));
    expect(brandProduct("accent", without, { recessed: "Acme" }, { used })!.familyId).toBe("aim-4");
  });
});
