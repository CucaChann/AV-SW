import { describe, expect, it } from "vitest";
import { develop, FILM_GLSL } from "./film";

type Color = [number, number, number];

/** Linear light and what Blender 5.3 shows for it: view transform "AgX", look "AgX - Medium High Contrast", sRGB display. */
const BLENDER: Record<string, Array<[Color, Color]>> = {
  gray: [
    [[0.007812, 0.007812, 0.007812], [0.028, 0.028, 0.028]],
    [[0.03125, 0.03125, 0.03125], [0.134, 0.134, 0.134]],
    [[0.125, 0.125, 0.125], [0.369, 0.369, 0.369]],
    [[0.25, 0.25, 0.25], [0.546, 0.546, 0.546]],
    [[0.5, 0.5, 0.5], [0.699, 0.699, 0.699]],
    [[1, 1, 1], [0.814, 0.814, 0.814]],
    [[2, 2, 2], [0.897, 0.897, 0.897]],
    [[8, 8, 8], [1, 1, 1]],
  ],
  lamplight: [
    [[0.0398, 0.02985, 0.0199], [0.159, 0.126, 0.088]],
    [[0.1592, 0.1194, 0.07961], [0.424, 0.352, 0.27]],
    [[0.6369, 0.4776, 0.3184], [0.746, 0.683, 0.614]],
    [[2.547, 1.911, 1.274], [0.923, 0.888, 0.852]],
  ],
  amber: [
    [[0.05312, 0.02656, 0.01328], [0.194, 0.113, 0.051]],
    [[0.2125, 0.1062, 0.05312], [0.497, 0.324, 0.19]],
    [[0.85, 0.425, 0.2125], [0.809, 0.655, 0.544]],
    [[3.4, 1.7, 0.85], [0.958, 0.872, 0.816]],
  ],
  sky: [
    [[0.02186, 0.03278, 0.04371], [0.096, 0.142, 0.174]],
    [[0.08742, 0.1311, 0.1748], [0.289, 0.386, 0.452]],
    [[0.3497, 0.5245, 0.6994], [0.642, 0.711, 0.762]],
    [[1.399, 2.098, 2.798], [0.866, 0.903, 0.93]],
  ],
  wood: [
    [[0.04351, 0.029, 0.0174], [0.17, 0.123, 0.075]],
    [[0.174, 0.116, 0.06961], [0.447, 0.345, 0.243]],
    [[0.6961, 0.4641, 0.2784], [0.766, 0.676, 0.589]],
    [[2.784, 1.856, 1.114], [0.934, 0.883, 0.839]],
  ],
};

const worst = (samples: Array<[Color, Color]>) => Math.max(...samples.flatMap(([light, shown]) => develop(light).map((value, i) => Math.abs(value - shown[i]))));

describe("film curve", () => {
  it("shows grays as Blender does", () => {
    expect(worst(BLENDER.gray)).toBeLessThan(0.0015);
  });

  it.each(["lamplight", "amber", "sky", "wood"])("shows %s close to what Blender does", (name) => {
    expect(worst(BLENDER[name])).toBeLessThan(0.025);
  });

  it("never gets darker with more light, from black to white", () => {
    let last = -1;
    for (let stop = -14; stop <= 9; stop += 0.25) {
      const [r, g, b] = develop([2 ** stop, 2 ** stop, 2 ** stop]);
      expect(g).toBeCloseTo(r, 4);
      expect(b).toBeCloseTo(r, 4);
      expect(r).toBeGreaterThanOrEqual(last);
      last = r;
    }
    expect(develop([0, 0, 0])).toEqual([0, 0, 0]);
    expect(develop([1000, 1000, 1000]).every((value) => value > 0.999 && value <= 1)).toBe(true);
  });

  it("writes every number in a form shaders accept", () => {
    expect(FILM_GLSL).not.toMatch(/NaN|Infinity|undefined/);
    // A whole number without a point is an integer there, and doesn't multiply with the rest.
    expect(FILM_GLSL.replace(/vec[23]|mat3|log2|sRGB|1e-10/g, "")).not.toMatch(/(?<![\w.])\d+(?![\w.])/);
  });
});
