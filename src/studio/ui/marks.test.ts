import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { defaultChoice } from "../model/operations";
import { resolveProduct } from "../catalog/resolve";
import { buildTable } from "../photometry/distribution";
import { beamOutline } from "./marks";

const box = (points: ReadonlyArray<readonly [number, number]>) => {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
};

describe("the shape of a beam", () => {
  it("has the full height when it aims down, and starts at the source", () => {
    const { source, points } = beamOutline(buildTable((gamma) => Math.max(0, Math.cos(gamma)) ** 20), false);
    expect(source).toBe(4);
    expect(box(points).top).toBeCloseTo(4);
    expect(box(points).bottom).toBeCloseTo(28);
  });

  it("stands around the source when light goes to all sides, and over it when it goes up", () => {
    const around = beamOutline(buildTable(() => 1), false);
    expect(around.source).toBeCloseTo(15);
    expect(box(around.points).right - box(around.points).left).toBeCloseTo(26);
    const up = beamOutline(buildTable((gamma) => Math.max(0, -Math.cos(gamma))), false);
    expect(up.source).toBeCloseTo(26);
    expect(box(up.points).top).toBeCloseTo(2);
  });

  it("stays in its square for every light there is", () => {
    const catalog = studioCatalog();
    for (const family of catalog.families) {
      const { left, right, top, bottom } = box(beamOutline(resolveProduct(catalog, defaultChoice(family)).table, family.options[0].form === "linear").points);
      expect(Math.min(left, top), family.id).toBeGreaterThanOrEqual(0);
      expect(Math.max(right, bottom), family.id).toBeLessThanOrEqual(30);
    }
  });
});
