/** Pendants that are one glowing tube: a ring that hangs level, a ring that hangs upright, and a straight tube that does. And the ring that is set into a ceiling. */
import { type Group, Vector3 } from "three";
import { CANOPY, ceilingRingOf, tubeOf } from "../catalog/bodies";
import { shownFinish } from "../catalog/lamps";
import { dropOf, type PlacedFixture, TUBE_END } from "../light/assemble";
import type { Vec3 } from "../model/types";
import type { Frame, MeshBuilder } from "../scene/meshBuilder";
import { canopyShape } from "./fixtureCylinders";
import { CABLES, gripProfile, ringCanopyShape } from "./fixtureGlass";
import { bodyMaterial, lensMaterial, partMaterial, shadeMaterial } from "./fixtureMaterials";
import { add, type FixtureVisual, glowing, orient } from "./fixtureParts";
import { type Profile, shape, turn } from "./fixtureShapes";

const DOWN = new Vector3(0, -1, 0);

/** Parts around an upright line through a place. */
const upright = (origin: Vec3): Frame => ({ origin, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
/** What is drawn around y goes around x in it, and what is at x is on top. */
const ON_EDGE: Frame = { origin: [0, 0, 0], x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] };

/** Share of its brightness that a tube loses right at its ends. */
export const TUBE_FADE = 0.14;

/** The part of a straight tube that glows, around y. `shine` is how long it would be if it were as bright at its ends as in the middle. */
export function glowProfile(from: number, to: number, radius: number): { profile: Profile; glow: number[]; shine: number } {
  const fade = Math.min(0.05, (to - from) * 0.2);
  return { profile: [[radius, from], [radius, from + fade], [radius, to - fade], [radius, to]], glow: [0, 1, 1, 0], shine: to - from - TUBE_FADE * fade };
}

/** How bright the tube is at each of these. */
export const tubeGlow = (share: number) => 1 - TUBE_FADE + TUBE_FADE * share;

/** The clasp around a ring where a cable holds it: half its width, and how much thicker than the tube it is, metres. */
const CLASP = { half: 0.019, thick: 0.0016 };

/** Metal around a stretch of a ring that lies around y, with its middle at an angle. */
function clasp(b: MeshBuilder, R: number, r: number, angle: number) {
  const wide = CLASP.half / R;
  const outer = r + CLASP.thick;
  const at = (around: number, along: number, thick: number): Vec3 => {
    const [a, turned] = [around * Math.PI * 2, angle + along * wide];
    const out = R + thick * Math.cos(a);
    return [out * Math.cos(turned), thick * Math.sin(a), out * Math.sin(turned)];
  };
  b.surface(22, 4, (u, v) => at(u, v * 2 - 1, outer));
  b.surface(22, 1, (u, v) => at(u, -1, r - 0.0002 + (outer - r + 0.0002) * v));
  b.surface(22, 1, (u, v) => at(u, 1, outer - (outer - r + 0.0002) * v));
}

/** Ring of tube around y: up its outside, over the top and down the inside. */
function torus(b: MeshBuilder, R: number, r: number) {
  const steps = 16;
  const profile = Array.from({ length: steps + 1 }, (_, i): [number, number] => {
    const a = (i / steps) * Math.PI * 2 - Math.PI / 2;
    return [R + r * Math.cos(a), r * Math.sin(a)];
  });
  turn(b, profile, { segments: Math.min(132, Math.round(56 + R * 84)), glow: profile.map(() => 1) });
}

/** Glowing surface of a ring, m2, without what its clasps cover. */
const litRing = (R: number, r: number, clasps: number) => 2 * Math.PI * r * (2 * Math.PI * R - clasps * CLASP.half * 2);

/** Three cables run from clasps on the ring to a plate above its middle. */
export function buildHoop(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { radius: r, half } = tubeOf(product);
  const R = half - r;
  orient(group, placed.position, DOWN, new Vector3(0, 0, 1));
  const drop = dropOf(fixture, product);
  const body = bodyMaterial(shownFinish(fixture.product));
  const top = r + CLASP.thick;
  add(group, shape("hoop clasps", [R, r], (b) => {
    for (const angle of CABLES) {
      clasp(b, R, r, angle);
      turn(b.placed(upright([R * Math.cos(angle), top, R * Math.sin(angle)])), gripProfile(0), { segments: 14 });
    }
  }), body);
  const plate = { wide: 0.065, high: 0.035, grip: 0.015 };
  add(group, ringCanopyShape(plate), body).position.y = drop;
  add(group, shape("hoop cables", [R, r, drop], (b) => {
    for (const [i, angle] of CABLES.entries()) {
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      b.tube([[c * R, top + 0.0095, s * R], [c * plate.grip, drop - plate.high - 0.007, s * plate.grip]], i === 0 ? 0.0015 : 0.0009, { segments: 6, caps: false });
    }
  }), partMaterial("steel"));
  const lens = glowing(shape("hoop", [R, r], (b) => torus(b, R, r)), shadeMaterial(), () => 1);
  group.add(lens);
  return { group, lens, lensArea: litRing(R, r, CABLES.length), diffuse: true, hole: null };
}

/** It hangs from one clasp on its top, and turns with its heading. */
export function buildLoop(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { radius: r, half } = tubeOf(product);
  const R = half - r;
  orient(group, placed.position, DOWN, new Vector3(...placed.front));
  const drop = dropOf(fixture, product);
  const body = bodyMaterial(shownFinish(fixture.product));
  const top = half + CLASP.thick;
  add(group, shape("loop clasp", [R, r], (b) => {
    clasp(b.placed(ON_EDGE), R, r, 0);
    turn(b.placed(upright([0, top, 0])), gripProfile(0), { segments: 14 });
  }), body);
  add(group, canopyShape(), body).position.y = drop;
  add(group, cable(top + 0.0095, drop), partMaterial("steel"));
  const lens = glowing(shape("loop", [R, r], (b) => torus(b.placed(ON_EDGE), R, r)), shadeMaterial(), () => 1);
  group.add(lens);
  return { group, lens, lensArea: litRing(R, r, 1), diffuse: true, hole: null };
}

/** One cable straight up into the plate on the ceiling. */
const cable = (from: number, drop: number) =>
  shape("tube cable", [from, drop], (b) => b.tube([[0, from, 0], [0, drop - CANOPY.height + 0.002, 0]], 0.0015, { segments: 6, caps: false }));

/** A metal cap at each end, the upper one with the cable. */
export function buildUprightTube(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { radius: r, half } = tubeOf(product);
  orient(group, placed.position, DOWN, new Vector3(0, 0, 1));
  const drop = dropOf(fixture, product);
  const body = bodyMaterial(shownFinish(fixture.product));
  const lit = half - TUBE_END;
  add(group, shape("tube caps", [half, r], (b) => {
    const [R, lip] = [r + 0.0012, r + 0.0021];
    // A lip where the glass goes in, then the plain cap.
    const cap: Profile = [[r - 0.002, lit], [lip, lit], [lip, lit + 0.0052], [R, lit + 0.0058], [R, half - 0.0008], [R - 0.0008, half], [0, half]];
    turn(b, cap, { segments: 30 });
    turn(b, [...cap].reverse().map(([radius, y]): [number, number] => [radius, -y]), { segments: 30 });
    turn(b.placed(upright([0, half, 0])), gripProfile(0), { segments: 14 });
  }), body);
  add(group, canopyShape(), body).position.y = drop;
  add(group, cable(half + 0.0095, drop), partMaterial("cord"));
  const { profile, glow, shine } = glowProfile(-lit, lit, r);
  const lens = glowing(shape("upright tube", [half, r], (b) => turn(b, profile, { segments: 30, glow })), shadeMaterial(), tubeGlow);
  group.add(lens);
  return { group, lens, lensArea: 2 * Math.PI * r * shine, diffuse: true, hole: null };
}

/** A frosted lens level with the drywall, between two thin edges of its channel that the plaster runs up to. */
export function buildCeilingRing(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { middle, lens: width } = ceilingRingOf(product);
  orient(group, fixture.position, new Vector3(...fixture.normal).normalize(), new Vector3(...placed.front));
  const [inner, outer] = [middle - width / 2, middle + width / 2];
  const segments = Math.min(220, Math.round(64 + middle * 84));
  // The ceiling has no slot for it, so all of it lies on top, as thin as it can be. Its edges are level with the lens, or they would shade it.
  const [edge, deep] = [0.0008, 0.0015];
  const sides = shape("ceiling ring edges", [inner, outer], (b) => {
    turn(b, [[inner - edge, -0.0001], [inner - edge, 0.0003 - deep], [inner - edge + 0.0003, -deep], [inner, -deep]], { segments });
    turn(b, [[outer, -deep], [outer + edge - 0.0003, -deep], [outer + edge, 0.0003 - deep], [outer + edge, -0.0001]], { segments });
  });
  add(group, sides, bodyMaterial(shownFinish(fixture.product) || "white"));
  const glass = shape("ceiling ring lens", [inner, outer], (b) => turn(b, [[inner, -deep], [middle, -deep], [outer, -deep]], { segments, glow: [1, 1, 1] }));
  const lens = glowing(glass, lensMaterial(), () => 1);
  group.add(lens);
  return { group, lens, lensArea: Math.PI * (outer ** 2 - inner ** 2), diffuse: true, hole: null };
}
