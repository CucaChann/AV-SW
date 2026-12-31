import { describe, expect, it } from "vitest";
import { LINEAR, PLAIN, powerOfTwo, readTexture, TEXEL, traceTexture } from "./textures";

/** Four by four squares in a checkerboard of 0 and 200, sixteen pixels wide. */
const board = traceTexture(Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => {
  const [x, y] = [(i >> 2) % 16, i >> 6];
  return i % 4 === 3 ? 255 : ((x >> 2) + (y >> 2)) % 2 ? 200 : 0;
}), 16, 16);

const read = (...[u, v, footprint = 0]: number[]) => {
  readTexture(board, u, v, footprint, PLAIN);
  return TEXEL[0] * 255;
};

describe("textures for the ray tracer", () => {
  it("reads the color at a place, with the first row at v = 0", () => {
    expect(read(0.125, 0.125)).toBeCloseTo(0, 9);
    expect(read(0.375, 0.125)).toBeCloseTo(200, 9);
    expect(read(0.125, 0.375)).toBeCloseTo(200, 9);
    // Halfway between two squares.
    expect(read(0.25, 0.125)).toBeCloseTo(100, 9);
    expect(TEXEL[3]).toBe(1);
  });

  it("repeats beyond the edges, also below zero", () => {
    for (const shift of [-3, -1, 1, 7]) expect(read(0.375 + shift, 0.125 - shift)).toBeCloseTo(200, 6);
    const once = traceTexture(new Uint8Array([10, 0, 0, 255, 90, 0, 0, 255, 10, 0, 0, 255, 90, 0, 0, 255, ...Array<number>(48).fill(0)]), 4, 4, true);
    readTexture(once, 1.5, 0, 0, PLAIN);
    expect(TEXEL[0] * 255).toBeCloseTo(90, 0);
  });

  it("averages when one ray stands for a large area", () => {
    // Four pixels across: the smallest size, where one pixel is one square.
    expect(board.levels).toBe(3);
    expect(read(0.375, 0.125, 0.26)).toBeCloseTo(200, 9);
    const gray = traceTexture(Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => ((i >> 2) + (i >> 8)) % 2 ? 200 : 100), 64, 64);
    readTexture(gray, 0.3, 0.7, 1, PLAIN);
    expect(TEXEL[1] * 255).toBeCloseTo(150, 9);
  });

  it("turns screen colors into light", () => {
    expect(LINEAR[0]).toBe(0);
    expect(LINEAR[255]).toBe(1);
    expect(LINEAR[128]).toBeCloseTo(0.2159, 4);
  });

  it("finds sizes that can be halved", () => {
    expect([1, 5, 512, 1000, 1024, 3000].map(powerOfTwo)).toEqual([4, 4, 512, 512, 1024, 2048]);
  });
});
