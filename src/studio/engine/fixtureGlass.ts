/** Lights that are mostly glowing glass: rings and bars on cables, and glass balls and opal panels on a wall. */
import { type Group, Vector3 } from "three";
import { barOf, BEFORE_LENS, GLOBE, globeOf, panelOf, PLATE, ringOf } from "../catalog/bodies";
import { shownFinish } from "../catalog/lamps";
import { BAR_END, dropOf, type PlacedFixture } from "../light/assemble";
import type { Vec3 } from "../model/types";
import { bodyMaterial, lensMaterial, partMaterial, shadeMaterial } from "./fixtureMaterials";
import { add, type FixtureVisual, glowing, orient } from "./fixtureParts";
import { type Profile, screw, shape, turn } from "./fixtureShapes";
import { globeLens } from "./hungFixtures";

const DOWN = new Vector3(0, -1, 0);
const outOf = ([x, y, z]: Vec3) => new Vector3(x, y, z).normalize();

/** Sheet metal on both sides of the glass in a ring. */
const SKIN = 0.0024;
/** The glass lies this far below the edges around it: almost flush, or the near edge would hide it from the side. */
const SUNK = 0.0003;
/** How far the edges reach down beside it. */
const LIP = 0.0012;
/** Where the three cables of a ring are, as angles. */
export const CABLES = [0.5, 0.5 + (Math.PI * 2) / 3, 0.5 + (Math.PI * 4) / 3];
/** Its ceiling plate: half its width, how high it is, and from its middle to each cable. */
const PLATE_ABOVE = { wide: 0.085, high: 0.024, grip: 0.0595 };

/** Metal band of a ring with its middle at y = 0, open above and below for the light. */
const bandShape = (R: number, band: number, height: number, segments: number) =>
  shape("ring band", [R, band, height], (b) => {
    const [r, h, e] = [R - band, height / 2, 0.0012];
    const outside: Profile = [[R - SKIN, LIP - h], [R - SKIN, -h], [R - e, -h], [R, e - h], [R, h - e], [R - e, h], [R - SKIN, h], [R - SKIN, h - LIP]];
    const inside: Profile = [[r + SKIN, h - LIP], [r + SKIN, h], [r + e, h], [r, h - e], [r, e - h], [r + e, -h], [r + SKIN, -h], [r + SKIN, LIP - h]];
    turn(b, outside, { segments });
    turn(b, inside, { segments });
    // Where the cables hold it there is a small bar across the glass.
    for (const at of CABLES) {
      const [c, s] = [Math.cos(at), Math.sin(at)];
      const bar = b.placed({ origin: [c * (R - band / 2), h, s * (R - band / 2)], x: [c, 0, s], y: [0, 1, 0], z: [-s, 0, c] });
      bar.box([-band / 2 + 0.0006, -0.0008, -0.004], [band / 2 - 0.0006, 0.0022, 0.004], { step: 1, bevel: 0.0007 });
      turn(bar, [[0.0042, 0.002], [0.0042, 0.0095], [0.0034, 0.0106], [0.0014, 0.0112]], { segments: 14 });
    }
  });

/** Plate on the ceiling with three grips for the cables, below y = 0. */
export const ringCanopyShape = ({ wide, high, grip: out } = PLATE_ABOVE) =>
  shape("ring canopy", [wide, high, out], (b) => {
    turn(b, [[0, -high], [wide - 0.004, -high], [wide - 0.0012, 0.0008 - high], [wide, 0.003 - high], [wide, -0.0022], [wide - 0.001, -0.0014], [wide - 0.006, -0.0014], [wide - 0.006, -0.0001]], { segments: 44 });
    for (const at of CABLES) {
      const grip = b.placed({ origin: [Math.cos(at) * out, -high, Math.sin(at) * out], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
      turn(grip, [[0.0014, -0.0078], [0.0036, -0.007], [0.0042, -0.0058], [0.0042, 0.0002]], { segments: 14 });
    }
    screw(b, [0, -high, 0], "y", -1, 0.0032, 0.0011);
  });

export function buildRing(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { radius: R, band, height } = ringOf(product);
  orient(group, placed.position, DOWN, new Vector3(0, 0, 1));
  const drop = dropOf(fixture, product);
  const body = bodyMaterial(shownFinish(fixture.product));
  const segments = Math.min(132, Math.round(56 + R * 84));
  add(group, bandShape(R, band, height, segments), body);
  add(group, ringCanopyShape(), body).position.y = drop;
  const cables = shape("ring cables", [R, band, height, drop], (b) => {
    for (const [i, at] of CABLES.entries()) {
      const [c, s] = [Math.cos(at), Math.sin(at)];
      const low = R - band / 2;
      // One of them brings the current and is a little thicker.
      b.tube([[c * low, height / 2 + 0.0105, s * low], [c * PLATE_ABOVE.grip, drop - PLATE_ABOVE.high - 0.007, s * PLATE_ABOVE.grip]], i === 0 ? 0.0015 : 0.0009, { segments: 6, caps: false });
    }
  });
  add(group, cables, partMaterial("steel"));
  const glass = shape("ring glass", [R, band, height], (b) => {
    const [near, far] = [R - band + SKIN, R - SKIN];
    const [middle, y] = [(near + far) / 2, height / 2 - SUNK];
    turn(b, [[near, -y], [middle, -y], [far, -y]], { segments, glow: [0, 1, 0] });
    turn(b, [[far, y], [middle, y], [near, y]], { segments, glow: [0, 1, 0] });
  });
  const lens = glowing(glass, lensMaterial(), (share) => 0.88 + 0.24 * share);
  group.add(lens);
  return { group, lens, lensArea: 2 * Math.PI * ((R - SKIN) ** 2 - (R - band + SKIN) ** 2), diffuse: true, hole: null };
}

/** Slim tube along z with a flat lower side for the lens. */
const barShape = (length: number, thick: number) =>
  shape("bar", [length, thick], (b) => {
    // From one edge of the flat side over the top to the other.
    const [from, to, steps] = [-Math.PI / 3, (Math.PI * 4) / 3, 18];
    const low = Math.sin(from);
    const outline = Array.from({ length: steps + 1 }, (_, i): [number, number] => {
      const angle = from + ((to - from) * i) / steps;
      return [(Math.cos(angle) * thick) / 2, BEFORE_LENS + ((Math.sin(angle) - low) / (1 - low)) * thick];
    });
    b.slab(outline, -length / 2, length / 2, { bevel: Math.min(0.0012, thick * 0.08), back: true });
  });

/** Cup on the ceiling that a cable comes out of, below `y`. The one that brings the current is wider. */
export const cupProfile = (y: number, wide: number): Profile => [[0.0014, y - 0.0215], [0.0034, y - 0.0205], [0.0042, y - 0.019], [0.0042, y - 0.0142], [wide - 0.003, y - 0.0138], [wide - 0.0008, y - 0.013], [wide, y - 0.0112], [wide, y - 0.0016], [wide - 0.001, y - 0.0008], [wide - 0.004, y - 0.0001]];

/** Grip on the back of a light that holds a cable, above `y`. */
export const gripProfile = (y: number): Profile => [[0.004, y - 0.001], [0.004, y + 0.0085], [0.0032, y + 0.0096], [0.0014, y + 0.0102]];

export function buildBar(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { length, thick } = barOf(product);
  orient(group, placed.position, DOWN, new Vector3(...placed.front));
  const drop = dropOf(fixture, product);
  const body = bodyMaterial(shownFinish(fixture.product));
  add(group, barShape(length, thick), body);
  const top = BEFORE_LENS + thick;
  const grips = [-length * 0.3, length * 0.3];
  const at = (z: number) => ({ origin: [0, 0, z] as Vec3, x: [1, 0, 0] as Vec3, y: [0, 1, 0] as Vec3, z: [0, 0, 1] as Vec3 });
  add(group, shape("bar grips", [length, thick, drop], (b) => {
    for (const [i, z] of grips.entries()) {
      turn(b.placed(at(z)), cupProfile(drop, i === 0 ? 0.036 : 0.016), { segments: i === 0 ? 36 : 24 });
      turn(b.placed(at(z)), gripProfile(top), { segments: 14 });
    }
  }), body);
  add(group, shape("bar cables", [length, thick, drop], (b) => {
    for (const [i, z] of grips.entries()) b.tube([[0, top + 0.0095, z], [0, drop - 0.021, z]], i === 0 ? 0.0015 : 0.0009, { segments: 6, caps: false });
  }), partMaterial("steel"));
  const [half, long] = [thick * 0.2, length / 2 - BAR_END];
  const lens = glowing(
    shape("bar lens", [length, thick], (b) => {
      const y = BEFORE_LENS - 0.0002;
      const corners = [[-half, -long], [half, -long], [half, long], [-half, long]].map(([x, z]) => b.vertex([x, y, z], [0, -1, 0], x, 1));
      b.triangle(corners[0], corners[1], corners[2]);
      b.triangle(corners[0], corners[2], corners[3]);
    }),
    lensMaterial(),
    () => 1,
  );
  group.add(lens);
  return { group, lens, lensArea: half * 2 * long * 2, diffuse: false, hole: null };
}

/** Round plate on the wall and the collar that the glass sits in. It comes out of the wall along +z. */
const wallCupShape = (radius: number) =>
  shape("wall cup", [radius], (b) => {
    const out = b.placed({ origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] });
    const plate = Math.max(0.042, Math.min(0.075, radius * 0.66));
    const neck = radius * 0.352;
    const deep = PLATE + radius * 0.075;
    turn(out, [[plate, 0.0002], [plate, 0.0104], [plate - 0.0008, 0.0116], [plate - 0.0024, 0.012], [neck + 0.004, 0.012], [neck + 0.0026, 0.0134], [neck + 0.0026, deep], [neck + 0.0016, deep + 0.001], [neck - 0.0004, deep + 0.0008]], { segments: 48 });
  });

export function buildWallGlobe(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { radius } = globeOf(product);
  orient(group, fixture.position, DOWN, outOf(fixture.normal));
  add(group, wallCupShape(radius), bodyMaterial(shownFinish(fixture.product)));
  const lens = globeLens();
  // Its neck points to the wall.
  lens.rotation.x = -Math.PI / 2;
  lens.position.z = PLATE + radius;
  lens.scale.setScalar(radius / GLOBE);
  group.add(lens);
  return { group, lens, lensArea: 4 * Math.PI * radius ** 2, diffuse: true, hole: null };
}

/** Frame of a panel, and the glass that lies a little deeper in it. */
const FRAME = 0.0085;
const panelFrameShape = (w: number, h: number, depth: number) =>
  shape("panel frame", [w, h, depth], (b) => {
    const [x, y] = [w / 2, h / 2];
    const edge = { step: 1, bevel: 0.0011 };
    for (const side of [1, -1]) {
      b.box([-x, side > 0 ? y - FRAME : -y, 0.0002], [x, side > 0 ? y : FRAME - y, depth], edge);
      b.box([side > 0 ? x - FRAME : -x, FRAME - y - 0.0012, 0.0002], [side > 0 ? x : FRAME - x, y - FRAME + 0.0012, depth - 0.0001], edge);
    }
  });

function panelGlass(w: number, h: number, depth: number) {
  const [columns, rows] = [8, Math.max(6, Math.min(16, Math.round((h / w) * 8)))];
  return shape("panel glass", [w, h, depth], (b) => {
    for (let j = 0; j <= rows; j += 1) {
      for (let i = 0; i <= columns; i += 1) {
        const [u, v] = [(i / columns) * 2 - 1, (j / rows) * 2 - 1];
        // Brightest in the middle, where the lamp is behind it.
        b.vertex([(u * w) / 2, (v * h) / 2, depth], [0, 0, 1], 0, Math.max(0, 1 - 0.5 * (u ** 2 + v ** 2)));
      }
    }
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < columns; i += 1) {
        const a = j * (columns + 1) + i;
        const up = a + columns + 1;
        b.triangle(a, a + 1, up + 1);
        b.triangle(a, up + 1, up);
      }
    }
  });
}

export function buildWallPanel({ fixture, product }: PlacedFixture, group: Group): FixtureVisual {
  orient(group, fixture.position, DOWN, outOf(fixture.normal));
  return addPanel(group, panelOf(product), shownFinish(fixture.product));
}

/** Frame with a glowing opal glass in it, facing out of the wall. */
export function addPanel(group: Group, { width, height, depth }: { width: number; height: number; depth: number }, finish: string): FixtureVisual {
  add(group, panelFrameShape(width, height, depth), bodyMaterial(finish));
  const [w, h] = [width - FRAME * 2 + 0.001, height - FRAME * 2 + 0.001];
  const lens = glowing(panelGlass(w, h, depth - 0.006), shadeMaterial(), (share) => 0.8 + 0.3 * share);
  group.add(lens);
  return { group, lens, lensArea: w * h, diffuse: true, hole: null };
}
