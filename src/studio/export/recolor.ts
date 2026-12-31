/**
 * Bringing a texture to a finish's own color, in a form glTF can store.
 *
 * The app multiplies a texture by reflectance / average. glTF only accepts
 * multipliers up to 1, so a finish lighter than its texture gets the change
 * painted into the picture instead.
 */
import { linearToSrgb, srgbToLinear, type Rgb } from "../photometry/color";
import { TEXTURE_DATA, type Finish } from "../scene/finishes";

export type Recolor = {
  /** Multiplier for the material's base color. */
  factor: Rgb;
  /** Multiplier to paint into the texture first; null leaves the picture alone. */
  bake: Rgb | null;
};

export function recolorFor(finish: Pick<Finish, "reflectance" | "texture">): Recolor {
  const data = finish.texture ? TEXTURE_DATA[finish.texture] : undefined;
  if (!data) return { factor: finish.reflectance, bake: null };
  const factor = finish.reflectance.map((value, i) => value / Math.max(data.mean[i], 1e-4)) as Rgb;
  // Rounding in the measured averages alone isn't worth another texture.
  if (Math.max(...factor) <= 1.004) return { factor: factor.map((value) => Math.min(1, value)) as Rgb, bake: null };
  return { factor: [1, 1, 1], bake: factor };
}

/** Multiplies sRGB pixels in linear light, in place. Alpha stays. */
export function bakeRecolor(pixels: Uint8ClampedArray, factor: Rgb) {
  const tables = factor.map((gain) =>
    Uint8ClampedArray.from({ length: 256 }, (_, value) => 255 * linearToSrgb(Math.min(1, srgbToLinear(value / 255) * gain))),
  );
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = tables[0][pixels[i]];
    pixels[i + 1] = tables[1][pixels[i + 1]];
    pixels[i + 2] = tables[2][pixels[i + 2]];
  }
}
