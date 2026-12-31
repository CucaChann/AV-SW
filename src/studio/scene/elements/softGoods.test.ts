import { describe, expect, it } from "vitest";
import { getFinish } from "../finishes";
import { build, corners, outside, sound } from "./testElement";

describe("drapery", () => {
  it.each<Record<string, number>>([{}, { rail: 1 }, { width: 0.3, height: 1, pleat: 0.08 }, { width: 9, height: 4.5, pleat: 0.3 }, { width: 9, pleat: 0.08 }, { height: 2.2 }, { height: 2.2, rail: 1 }])("is sound and inside its size: %o", (params) => {
    const { meshes, size, slots } = build("drapery", params);
    sound(meshes);
    expect(outside(meshes, size)).toBeLessThan(1e-6);
    expect(slots.map(({ id }) => id)).toEqual(["e1/pocket"]);
  });

  it("keeps its light on the ceiling, where something holds it", () => {
    for (const params of [{}, { height: 2.2 }, { height: 2.2, rail: 1 }] as Array<Record<string, number>>) {
      const [slot] = build("drapery", params).slots;
      expect(2.75 - slot.start[1]).toBeLessThan(0.03);
      expect(slot.start[1]).toBeLessThan(2.75);
    }
  });

  it("spends no more corners than it may", () => {
    // As in the starter bedroom, where it had 1846.
    expect(corners(build("drapery", { width: 0.85 }).meshes)).toBeLessThan(1846 * 1.6);
  });

  it("just touches the floor, and no two folds are the same", () => {
    const { positions } = build("drapery", { width: 2 }).meshes.find(({ id }) => id === "e1/fabric")!;
    let low = Infinity;
    const front = new Map<number, number>();
    for (let i = 0; i < positions.length; i += 3) {
      low = Math.min(low, positions[i + 1]);
      const fold = Math.floor((positions[i] + 1) / (2 / 15));
      if (Math.abs(positions[i + 1] - 0.03) < 0.001) front.set(fold, Math.max(front.get(fold) ?? -9, positions[i + 2]));
    }
    expect(low).toBeGreaterThan(0);
    expect(low).toBeLessThan(0.005);
    expect(new Set([...front.values()].map((z) => z.toFixed(4))).size).toBeGreaterThan(10);
  });
});

describe("rug", () => {
  const edges = [0, 1, 2];

  it.each(edges.flatMap((edge) => [{ edge }, { edge, width: 0.6, depth: 0.6 }, { edge, width: 2, depth: 3 }]))("is sound and inside its size: %o", (params) => {
    const { meshes, size } = build("rug", params);
    sound(meshes);
    expect(outside(meshes, size, false)).toBeLessThan(1e-6);
    // It lies on the floor: nothing of it faces down.
    for (const { id, normals } of meshes) expect(Math.min(...normals.filter((_, k) => k % 3 === 1)), id).toBeGreaterThan(-0.05);
    expect(meshes.map(({ id }) => id)).toEqual(params.edge === 2 ? ["e1/pile"] : ["e1/pile", "e1/trim"]);
  });

  it("offers a binding in a fabric that exists", () => {
    const { finish } = build("rug", {}).meshes.find(({ id }) => id === "e1/trim")!;
    expect(getFinish(finish).uses).toContain("fabric");
  });
});
