import { describe, expect, it } from "vitest";
import type { Vec3 } from "../model/types";
import { findClips, type Solid } from "./clipping";
import { MeshBuilder } from "./meshBuilder";

const box = (id: string, min: Vec3, max: Vec3): Solid => {
  const { positions, indices } = new MeshBuilder().box(min, max, { step: 1 }).build();
  return { id, positions, indices };
};

describe("findClips", () => {
  const rug = box("rug", [-1, 0.001, -1], [1, 0.014, 1]);

  it("tells a leg that goes through the rug from one that stands on it", () => {
    expect(findClips([rug, box("leg", [0, 0, 0], [0.05, 0.4, 0.05])])).toMatchObject([{ a: "rug", b: "leg", depth: 0.02 }]);
    expect(findClips([rug, box("leg", [0, 0.014, 0], [0.05, 0.4, 0.05])])).toEqual([]);
  });

  it("accepts things that touch side by side, and finds the ones in each other", () => {
    const shelf = box("shelf", [0, 0, 0], [1, 2, 0.3]);
    expect(findClips([shelf, box("table", [1, 0, 0], [2, 0.7, 0.6])])).toEqual([]);
    const [clip] = findClips([shelf, box("table", [0.9, 0, 0], [2, 0.7, 0.6])]);
    expect(clip.depth).toBeCloseTo(0.16, 6);
  });

  it("leaves out pairs that belong in each other", () => {
    expect(findClips([rug, box("leg", [0, 0, 0], [0.05, 0.4, 0.05])], () => true)).toEqual([]);
  });
});
