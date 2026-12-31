import { describe, expect, it } from "vitest";
import { startFromPlan } from "../../model/fromPlan";
import type { Element, StudioDocument } from "../../model/types";
import { dot2, minus } from "../../plan/geometry";
import type { Point } from "../../plan/types";
import { HOUSES } from "../../plan/testing/houses";
import type { Solid as Real } from "../../scene/clipping";
import { faceOf } from "../../scene/frames";
import { furnish } from "../furnish";
import { model, onFloor, onWall, type Item } from "./pieces";
import { frontOf, rightOf } from "./shapes";
import { madeUpHome } from "./testing/homes";
import { solidsOf } from "./testing/solids";

/** The piece an element was placed as. Rugs have no solid of their own: things stand on them. */
function itemFor({ room }: StudioDocument, element: Element): Item {
  const { kind, name, wall, along, x, z, rotation, elevation, params, modelId } = element;
  if (wall) return onWall(kind, name, faceOf(room, wall), along, { params }, elevation);
  const spot = { at: [x, z] as Point, turn: rotation };
  const item = modelId ? model(modelId, name, spot, params.scale ?? 1) : onFloor(kind, name, spot, { params }, room.height);
  return { ...item, solids: item.solids.map(({ shape, low, high }) => ({ shape, low: low + elevation, high: high + elevation })) };
}

/** How far a piece really reaches out of the space it is said to take up, in millimeters. */
function outside({ positions }: Real, { spot, solids, element }: Item): number {
  const [right, front] = [rightOf(spot.turn), frontOf(spot.turn)];
  const local = (p: Point) => [dot2(minus(p, spot.at), right), dot2(minus(p, spot.at), front)];
  const blocks = solids.map(({ shape, low, high }) => {
    const [xs, zs] = [0, 1].map((k) => shape.map((p) => local(p)[k]));
    return [Math.min(...xs), Math.max(...xs), low, high, Math.min(...zs), Math.max(...zs)];
  });
  let most = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const [x, z] = local([positions[i], positions[i + 2]]);
    const y = positions[i + 1];
    // What is inside the wall, or a drain in the floor, is in nobody's way.
    if (element.wall && (z < 0 || y < 0.01)) continue;
    most = Math.max(most, Math.min(...blocks.map(([x0, x1, y0, y1, z0, z1]) => Math.max(x0 - x, x - x1, y0 - y, y - y1, z0 - z, z - z1))));
  }
  return Math.round(most * 1000);
}

describe("the space a piece takes up", () => {
  const homes = [...Object.values(HOUSES).map((draft) => startFromPlan(draft, { name: "Home", height: 2.9 })), ...[3, 7, 14, 26, 47].map(madeUpHome)];
  it.each(homes.map((home, i) => [i + 1, home] as const))("is as large as the piece really is, in home %i", (_, home) => {
    const { document } = furnish(home);
    const real = new Map(solidsOf(document).map((solid) => [solid.id, solid]));
    const known = new Set(home.elements.map(({ id }) => id));
    const wrong = document.elements.filter(({ id, kind }) => !known.has(id) && kind !== "rug").flatMap((element) => {
      const over = outside(real.get(element.id)!, itemFor(document, element));
      return over > 3 ? [`${element.name}: ${over} mm, ${JSON.stringify(element.params)}`] : [];
    });
    expect(wrong).toEqual([]);
  });
});
