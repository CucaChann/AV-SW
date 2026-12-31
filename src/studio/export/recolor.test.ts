import { describe, expect, it } from "vitest";
import { srgbToLinear, type Rgb } from "../photometry/color";
import { FINISHES, TEXTURE_DATA } from "../scene/finishes";
import { bakeRecolor, recolorFor } from "./recolor";

describe("recolor", () => {
  it("keeps every finish at its own reflectance with multipliers glTF accepts", () => {
    const textured = FINISHES.filter((finish) => finish.texture);
    expect(textured.length).toBeGreaterThan(10);
    for (const finish of textured) {
      const { factor, bake } = recolorFor(finish);
      const { mean } = TEXTURE_DATA[finish.texture as string];
      factor.forEach((value, i) => {
        expect(value).toBeLessThanOrEqual(1);
        const seen = mean[i] * (bake?.[i] ?? 1) * value;
        expect(Math.abs(seen / finish.reflectance[i] - 1), `${finish.id}, channel ${i}`).toBeLessThan(0.005);
      });
    }
  });

  it("uses the plain color when there is no texture", () => {
    expect(recolorFor({ reflectance: [0.2, 0.3, 0.4], texture: undefined })).toEqual({ factor: [0.2, 0.3, 0.4], bake: null });
  });

  it("multiplies in linear light and leaves transparency alone", () => {
    const pixels = new Uint8ClampedArray([128, 128, 128, 77, 250, 0, 40, 255]);
    const factor: Rgb = [1.5, 1, 0.5];
    bakeRecolor(pixels, factor);
    expect(srgbToLinear(pixels[0] / 255)).toBeCloseTo(srgbToLinear(128 / 255) * 1.5, 2);
    expect(pixels[1]).toBe(128);
    expect(srgbToLinear(pixels[2] / 255)).toBeCloseTo(srgbToLinear(128 / 255) * 0.5, 2);
    expect([pixels[3], pixels[4], pixels[5], pixels[7]]).toEqual([77, 255, 0, 255]);
  });
});
