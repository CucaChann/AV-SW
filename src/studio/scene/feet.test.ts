import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FEET } from "./feet";
import { modelShape } from "./testing/solids";

type Model = { id: string; category: string; mount: string };
const { models } = JSON.parse(readFileSync(`${__dirname}/../../../public/studio/models/manifest.json`, "utf8")) as { models: Model[] };
const ON_FLOOR = models.filter(({ mount, category }) => mount === "floor" && category !== "lamp").map(({ id }) => id);

/** Where a model comes within a centimetre of the floor. */
function contacts(id: string) {
  const { positions } = modelShape(id);
  const points: Array<[number, number]> = [];
  for (let i = 0; i < positions.length; i += 3) if (positions[i + 1] < 0.012) points.push([positions[i], positions[i + 2]]);
  return points;
}

describe("FEET", () => {
  it("knows every model that stands on the floor", () => {
    expect(ON_FLOOR.filter((id) => !FEET[id])).toEqual([]);
    expect(Object.keys(FEET).filter((id) => !ON_FLOOR.includes(id))).toEqual([]);
  });

  it.each(ON_FLOOR)("has the feet of %s where its file has them", (id) => {
    const low = contacts(id);
    const feet = FEET[id];
    // Each foot is a place where the model touches the floor...
    for (const [x, z] of feet) expect(Math.min(...low.map(([u, v]) => Math.hypot(u - x, v - z)))).toBeLessThan(0.02);
    // ...and nothing that touches it reaches farther out than the feet, whichever way one looks.
    for (let i = 0; i < 16; i += 1) {
      const [c, s] = [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)];
      const farthest = (points: ReadonlyArray<readonly [number, number]>) => Math.max(...points.map(([x, z]) => x * c + z * s));
      expect(farthest(low) - farthest(feet)).toBeLessThan(0.04);
    }
  });
});
