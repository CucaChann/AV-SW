import { describe, expect, it } from "vitest";
import { MeshBuilder } from "../scene/meshBuilder";
import { overlapEdges } from "./seams";

describe("overlapping edges", () => {
  const extent = (values: Float32Array, axis: number) => {
    const along = values.filter((_, i) => i % 3 === axis);
    return [Math.min(...along), Math.max(...along)];
  };

  it("lets a wall reach a little past the ceiling and the corners", () => {
    const wall = new MeshBuilder().quad([-2, 0, -3], [4, 0, 0], [0, 2.7, 0], { step: 0.5 }).build();
    const drawn = overlapEdges(wall);
    expect(extent(drawn, 0)[0]).toBeCloseTo(-2.003, 5);
    expect(extent(drawn, 0)[1]).toBeCloseTo(2.003, 5);
    expect(extent(drawn, 1)[1]).toBeCloseTo(2.703, 5);
    expect(extent(drawn, 2)).toEqual([-3, -3]);
  });

  it("moves nothing inside the edges and leaves the original alone", () => {
    const wall = new MeshBuilder().quad([-2, 0, -3], [4, 0, 0], [0, 2.7, 0], { step: 0.5 }).build();
    const before = wall.positions.slice();
    const drawn = overlapEdges(wall);
    expect(wall.positions).toEqual(before);
    for (let i = 0; i < drawn.length; i += 3) {
      if (Math.abs(before[i]) < 1.99 && before[i + 1] > 0.01 && before[i + 1] < 2.69) expect([drawn[i], drawn[i + 1]]).toEqual([before[i], before[i + 1]]);
    }
  });
});
