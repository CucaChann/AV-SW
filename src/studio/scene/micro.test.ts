import { describe, expect, it } from "vitest";
import { CLOUD_SIZE, cloudPicture, MICRO_KINDS, MICRO_MIDDLE, MICRO_SIZE, MICRO_STEP, microPicture } from "./micro";

const pictures = [
  ...MICRO_KINDS.map((kind) => ({ name: kind as string, size: MICRO_SIZE, data: microPicture(kind) })),
  { name: "clouds", size: CLOUD_SIZE, data: cloudPicture() },
];
const CHANNELS = ["slope along u", "slope along v", "roughness", "tone"];

describe("structure of materials", () => {
  it.each(pictures)("$name changes nothing on average, and shows as much as asked for", ({ data, size }) => {
    CHANNELS.forEach((channel, k) => {
      let sum = 0;
      let squares = 0;
      for (let i = k; i < data.length; i += 4) {
        const value = (data[i] - MICRO_MIDDLE) * MICRO_STEP;
        sum += value;
        squares += value * value;
      }
      const count = size * size;
      expect(Math.abs(sum / count), channel).toBeLessThan(0.02);
      const typical = Math.sqrt(squares / count);
      if (k > 1) expect(typical, channel).toBeCloseTo(1, 1);
    });
    // Grain and strokes are steep across and gentle along, so both slopes only count together.
    let steep = 0;
    for (let i = 0; i < data.length; i += 4) steep += ((data[i] - MICRO_MIDDLE) * MICRO_STEP) ** 2 + ((data[i + 1] - MICRO_MIDDLE) * MICRO_STEP) ** 2;
    expect(Math.sqrt(steep / (2 * size * size))).toBeCloseTo(1, 1);
  });

  it.each(pictures)("$name repeats without a seam", ({ data, size }) => {
    /** Average change from one column or row to the next. */
    const step = (from: number, to: number, across: boolean) => {
      let sum = 0;
      for (let i = 0; i < size; i += 1) {
        const a = across ? i * size + from : from * size + i;
        const b = across ? i * size + to : to * size + i;
        for (let k = 0; k < 4; k += 1) sum += Math.abs(data[a * 4 + k] - data[b * 4 + k]);
      }
      return sum;
    };
    for (const across of [true, false]) {
      const usual = Array.from({ length: size - 1 }, (_, i) => step(i, i + 1, across)).sort((a, b) => a - b);
      // No more than the largest step inside the picture.
      expect(step(size - 1, 0, across)).toBeLessThanOrEqual(usual[usual.length - 1] * 1.1);
    }
  });

  it.each(pictures)("$name goes up as much as down", ({ data, size }) => {
    // Along any line through the picture the slopes lead back to where they began.
    for (const [k, next, step] of [[0, size, 1], [1, 1, size]]) {
      for (const line of [3, Math.floor(size / 2), size - 7]) {
        let sum = 0;
        for (let i = 0; i < size; i += 1) sum += (data[(line * next + i * step) * 4 + k] - MICRO_MIDDLE) * MICRO_STEP;
        // Steep places are cut off, which leaves a little.
        expect(Math.abs(sum / size)).toBeLessThan(0.12);
      }
    }
  });

  it("is the same every time", () => {
    expect(microPicture("weave")).toEqual(pictures.find(({ name }) => name === "weave")!.data);
  });
});
