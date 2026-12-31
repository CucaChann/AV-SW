import { describe, expect, it } from "vitest";
import { cosineDirection, facetNormal, hash, OUT, pair } from "./sampling";

describe("random numbers for rays", () => {
  it("fill every part of the square evenly, for any number of samples", () => {
    for (const pixel of [1, 77, 123456]) {
      for (const decision of [0, 3]) {
        // With 64 samples, an 8 x 8 grid has exactly one in each box, and so have the long thin ones.
        for (const [columns, rows] of [[8, 8], [64, 1], [1, 64], [4, 16]]) {
          const boxes = new Set<number>();
          for (let i = 0; i < 64; i += 1) {
            pair(i, pixel, decision);
            expect(OUT[0]).toBeGreaterThanOrEqual(0);
            expect(OUT[0]).toBeLessThan(1);
            boxes.add(Math.floor(OUT[0] * columns) + columns * Math.floor(OUT[1] * rows));
          }
          expect(boxes.size).toBe(64);
        }
      }
    }
  });

  it("differ between pixels and between decisions", () => {
    const first = (pixel: number, decision: number) => {
      pair(0, pixel, decision);
      return `${OUT[0]} ${OUT[1]}`;
    };
    const all = Array.from({ length: 200 }, (_, i) => first(i, i % 5));
    expect(new Set(all).size).toBe(200);
    expect(new Set(Array.from({ length: 1000 }, (_, i) => hash(i, 1))).size).toBe(1000);
  });

  it("make two decisions independent of each other", () => {
    // If they went hand in hand, most of these 64 boxes would stay empty.
    const boxes = new Set<number>();
    for (let i = 0; i < 512; i += 1) {
      pair(i, 42, 1);
      const a = OUT[0];
      pair(i, 42, 2);
      boxes.add(Math.floor(a * 8) * 8 + Math.floor(OUT[0] * 8));
    }
    expect(boxes.size).toBe(64);
  });

  it("points around a normal as often as a matt surface needs", () => {
    const normal = [0.6, 0, 0.8];
    let along = 0;
    let square = 0;
    const count = 4096;
    for (let i = 0; i < count; i += 1) {
      pair(i, 9, 0);
      cosineDirection(normal[0], normal[1], normal[2], OUT[0], OUT[1]);
      expect(Math.hypot(OUT[0], OUT[1], OUT[2])).toBeCloseTo(1, 9);
      const cos = OUT[0] * normal[0] + OUT[1] * normal[1] + OUT[2] * normal[2];
      expect(cos).toBeGreaterThanOrEqual(-1e-9);
      along += cos / count;
      square += (cos * cos) / count;
    }
    // Averages of cos and cos squared for a cosine-weighted half sphere: 2/3 and 1/2.
    expect(along).toBeCloseTo(2 / 3, 3);
    expect(square).toBeCloseTo(1 / 2, 3);
  });

  it("picks facets as often as they are seen", () => {
    const [n, alpha] = [[0, 1, 0], 0.4];
    const v = [Math.sin(1), Math.cos(1), 0];
    // Shares of facets by their tilt, against the formula itself added up on a fine grid.
    const bins = new Float64Array(6);
    const count = 1 << 15;
    for (let i = 0; i < count; i += 1) {
      pair(i, 5, 7);
      facetNormal(n[0], n[1], n[2], v[0], v[1], v[2], alpha, OUT[0], OUT[1]);
      const tilt = Math.acos(Math.min(1, OUT[1]));
      bins[Math.min(5, Math.floor(tilt / 0.2))] += 1 / count;
    }
    const wanted = new Float64Array(6);
    const steps = 600;
    for (let t = 0; t < steps; t += 1) {
      const tilt = ((t + 0.5) / steps) * (Math.PI / 2);
      const spread = Math.cos(tilt) ** 2 * (alpha ** 2 - 1) + 1;
      const facets = alpha ** 2 / (Math.PI * spread * spread);
      for (let k = 0; k < 360; k += 1) {
        const angle = (k / 360) * 2 * Math.PI;
        const facing = Math.max(0, v[0] * Math.sin(tilt) * Math.cos(angle) + v[1] * Math.cos(tilt));
        wanted[Math.min(5, Math.floor(tilt / 0.2))] += facets * facing * Math.sin(tilt) * (Math.PI / 2 / steps) * ((2 * Math.PI) / 360);
      }
    }
    const total = wanted.reduce((sum, value) => sum + value, 0);
    bins.forEach((share, i) => expect(share).toBeCloseTo(wanted[i] / total, 2));
  });
});
