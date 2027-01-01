import { describe, expect, it } from "vitest";
import { startFromPlan } from "../model/fromPlan";
import type { StudioDocument, Vec3 } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "./build";
import { facadeOf, openSky, seesSun, type Facade, type FacadePart } from "./facade";
import { faceFrame } from "./frames";
import { shellOf, type Face } from "./shell";

const home = (name: keyof typeof HOUSES) => startFromPlan(HOUSES[name], { name, height: 2.7 });
const facade = (document: StudioDocument) => facadeOf(document, buildScene(document).openings);

/** Whether a part covers a place on its wall: metres from the middle to the right, and up. */
function covers({ positions, normals, indices, parts }: Facade, { face, kind }: Pick<FacadePart, "face" | "kind">, u: number, v: number) {
  const at = parts.findIndex((part) => part.face === face && part.kind === kind);
  const [from, to] = [parts[at - 1]?.to ?? 0, parts[at]?.to ?? 0];
  const { origin, x, z } = faceFrame(face);
  const place = (i: number) => {
    const d = [0, 1, 2].map((k) => positions[i * 3 + k] - origin[k]);
    return [d[0] * x[0] + d[2] * x[2], d[1]];
  };
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [...indices.subarray(t, t + 3)];
    if (corners[0] < from || corners[0] >= to) continue;
    const [a, b, c] = corners.map(place);
    const side = (p: number[], q: number[]) => (q[0] - p[0]) * (v - p[1]) - (q[1] - p[1]) * (u - p[0]);
    const sides = [side(a, b), side(b, c), side(c, a)];
    if (sides.every((value) => value >= 0) || sides.every((value) => value <= 0)) {
      // Seen from outdoors, its front is toward the eye.
      const up = corners.every((i) => normals[i * 3] * z[0] + normals[i * 3 + 2] * z[2] > 0.99);
      return up && side(a, b) + side(b, c) + side(c, a) > 0;
    }
  }
  return false;
}

/** The outer wall behind a wall of a room, and a place on that one seen from there. */
function outside(document: StudioDocument, shape: Facade, wall: string, along: number): { face: Face; u: number } | null {
  const inner = shellOf(document.room).faces.get(wall)!;
  const from = faceFrame(inner, along).origin;
  for (const { face } of shape.parts) {
    if (face.normal[0] * inner.normal[0] + face.normal[1] * inner.normal[1] > -0.999) continue;
    const { origin, x, z } = faceFrame(face);
    const d = [from[0] - origin[0], from[2] - origin[2]];
    const [u, out] = [d[0] * x[0] + d[1] * x[2], d[0] * z[0] + d[1] * z[2]];
    if (out < 0 && out > -0.5 && Math.abs(u) < face.length / 2) return { face, u };
  }
  return null;
}

describe("the outside of a home", () => {
  it("is only there where its own windows can show it", () => {
    for (const name of ["flat", "manor"] as const) expect(facade(home(name))).toBeNull();
    const villa = home("villa");
    const shape = facade(villa)!;
    // Two walls stand around the notch of an L.
    expect(new Set(shape.parts.map(({ face }) => face.id)).size).toBe(2);
    expect(facade({ ...villa, room: { ...villa.room, plan: undefined } })).toBeNull();
  });

  it("stands behind every wall of the rooms around a notch, above their ceilings and down to the ground", () => {
    const villa = home("villa");
    const shape = facade(villa)!;
    for (const { face, kind, to } of shape.parts) {
      if (kind !== "wall") continue;
      const heights = [...shape.positions.subarray(0, to * 3)].filter((_, i) => i % 3 === 1);
      expect(Math.min(...heights)).toBeCloseTo(-0.15, 5);
      expect(Math.max(...heights)).toBeCloseTo(face.height + 0.35, 5);
      for (const share of [-0.49, 0.49]) expect(covers(shape, { face, kind }, share * face.length, 2.9)).toBe(true);
    }
  });

  it("has a hole where there is a window, and a door where there is a door", () => {
    const villa = home("villa");
    const shape = facade(villa)!;
    const counts = { window: 0, door: 0, wall: 0 };
    for (const { kind, wall, along, elevation, params } of villa.elements) {
      const met = wall && outside(villa, shape, wall, along);
      if (!met || (kind !== "window" && kind !== "door")) continue;
      counts[kind] += 1;
      const at = [met.u, elevation + params.height / 2] as const;
      expect(covers(shape, { face: met.face, kind: "wall" }, ...at)).toBe(kind === "door");
      expect(covers(shape, { face: met.face, kind: "trim" }, ...at)).toBe(kind === "door");
      // Right beside it there is wall again.
      const beside = met.u + params.width / 2 + 0.06;
      if (beside < met.face.length / 2) expect(covers(shape, { face: met.face, kind: "wall" }, beside, at[1])).toBe(true);
    }
    expect(counts.window).toBeGreaterThan(0);
    expect(counts.door).toBeGreaterThan(0);
  });

  it("keeps the sun off where the home itself stands in its way", () => {
    const villa = home("villa");
    const south = facade(villa)!.parts.find(({ face: { normal } }) => normal[1] > 0.99)!;
    const { right, length: wide } = south.face;
    const sunFrom = (x: number, y: number, z: number): Vec3 => {
      const length = Math.hypot(x, y, z);
      return [x / length, y / length, z / length];
    };
    // From the southwest, low: the other wing throws its shadow on the end next to it.
    const low = sunFrom(-1, 0.5, 1);
    const near = (metres: number) => (right[0] > 0 ? metres : wide - metres);
    expect(seesSun(south, near(0.3), 1, low)).toBe(false);
    expect(seesSun(south, near(0.3), 1, sunFrom(0, 0.5, 1))).toBe(true);
    expect(seesSun(south, near(5.8), 2.6, sunFrom(-1, 0.8, 1))).toBe(true);
    // In the corner it hides much of the sky, and less and less farther on.
    const shares = [0.1, 1, 2.5, 5.8].map((metres) => openSky(south, near(metres), 1.5));
    expect(shares[0]).toBeLessThan(0.7);
    for (let i = 1; i < shares.length; i += 1) expect(shares[i]).toBeGreaterThan(shares[i - 1] + 0.03);
    expect(openSky({ ...south, across: [] }, 3, 1.5)).toBe(1);
  });
});
