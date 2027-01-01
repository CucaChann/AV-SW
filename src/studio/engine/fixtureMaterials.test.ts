import { Color, type MeshStandardMaterial } from "three";
import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { bodyMaterial, finishParts, lensMaterial, ReflectorMaterial, reflectorOf } from "./fixtureMaterials";

const names = (finish: string) => {
  const { outside, inside } = finishParts(finish);
  return [outside, inside];
};
const colorOf = (material: MeshStandardMaterial) => `#${material.color.getHexString()}`;
const WHITE = colorOf(bodyMaterial("White"));

describe("finishes with two colors", () => {
  it("knows each maker's way to name them", () => {
    // The inside and then the trim.
    expect(names("Black/White")).toEqual(["White", "Black"]);
    expect(names("Haze / White")).toEqual(["White", "Haze"]);
    expect(names("Black with warm white flange")).toEqual(["warm white", "Black"]);
    expect(names("Specular clear with bright white flange")).toEqual(["bright white", "Specular clear"]);
    // The body and then the inside.
    expect(names("White-Black")).toEqual(["White", "Black"]);
    expect(names("White - Gold Matt")).toEqual(["White", "Gold Matt"]);
    expect(names("White with black inside")).toEqual(["White", "black"]);
    expect(names("Black Fixture Crystal Baffle")).toEqual(["Black", "Crystal"]);
  });

  it("leaves finishes of one color whole", () => {
    for (const finish of ["White", "Semi-Specular Clear", "Hand-Rubbed Bronze", "Flemish Bronze Outdoor", "Satin", ""]) expect(names(finish)).toEqual([finish, null]);
    // The canopy or the end caps have another color, not the light.
    expect(names("Satin Brass with Black Canopy")).toEqual(["Satin Brass", null]);
    expect(names("Reflector black")).toEqual(["White", "black"]);
  });

  it("paints the trim and the inside each in its own color", () => {
    for (const finish of ["White-Black", "Black/White", "Black with white flange"]) {
      expect(colorOf(bodyMaterial(finish))).toBe(WHITE);
      expect(reflectorOf(finish, "satin")).toBe("dark");
    }
    expect(colorOf(bodyMaterial("Black-White"))).not.toBe(WHITE);
    expect(reflectorOf("Black-White", "satin")).toBe("white");
    expect(reflectorOf("White-Gold Matt", "white")).toBe("gold");
    expect(reflectorOf("Haze with white flange", "white")).toBe("satin");
    // White and silver lights have their usual reflector, others their own color inside as well.
    for (const finish of ["White", "Satin Silver"]) {
      expect(reflectorOf(finish, "satin")).toBe("satin");
      expect(reflectorOf(finish, "white")).toBe("white");
    }
    expect(reflectorOf("Flemish Bronze", "white")).toBe("dark");
    expect(reflectorOf("Satin Brass with Black Canopy", "satin")).toBe("gold");
  });

  it("finds a color for every finish in the library that isn't a white one", () => {
    const white = new Set(studioCatalog().families.flatMap(({ finishes }) => finishes).filter((finish) => colorOf(bodyMaterial(finish)) === WHITE && !/white/i.test(finish)));
    // Those that are chosen later, aren't a color, or are glass.
    for (const finish of white) expect(finish).toMatch(/custom|ral|primer|trimless|reflector|glass|paint|mill/i);
  });

  it("lets a reflector glow in its own color", () => {
    const at = (kind: "gold" | "satin") => {
      const reflector = new ReflectorMaterial(kind, lensMaterial());
      const { data } = reflector.emissiveMap!.image as { data: Uint8Array };
      const [r, g, b] = data.slice(-4);
      reflector.dispose();
      return { r, g, b };
    };
    const own = new Color(new ReflectorMaterial("gold", null).color);
    const gold = at("gold");
    expect(gold.r).toBe(255);
    expect(gold.b / 255).toBeCloseTo(own.b / own.r, 2);
    expect(at("satin").b).toBeGreaterThan(235);
  });
});
