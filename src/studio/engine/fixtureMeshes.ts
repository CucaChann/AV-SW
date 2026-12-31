/** Trims, lenses, shades and channels: what fixtures look like in the room. */
import { type BufferGeometry, Group, type Material, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { type FixtureForm, isSquare, openingOf } from "../catalog/types";
import type { PlacedFixture, PlacedRun } from "../light/assemble";
import type { Vec3 } from "../model/types";
import { bodyMaterial, isDark, lensMaterial, partMaterial, ReflectorMaterial, type ReflectorName } from "./fixtureMaterials";
import { add, type FixtureVisual, glowing, orient } from "./fixtureParts";
import { honeycomb, knurled, type Profile, roundedBar, roundness, screw, shape, turn } from "./fixtureShapes";
import { GlowLineMaterial } from "./glowLine";
import { buildLamp, buildPendant, buildSconce } from "./hungFixtures";
import { buildLine, type RunVisual } from "./linearMeshes";

export { bodyMaterial, dressFixtures, fixtureMaterials, glowOf, partNames } from "./fixtureMaterials";
export type { FixtureVisual } from "./fixtureParts";
export type { RunVisual } from "./linearMeshes";

/** Frosted lens, a little dimmer toward its rim. */
function frostedLens(radius: number, square: boolean) {
  const rings = [0, 0.5, 0.82, 1];
  const geometry = shape("lens", [radius, square], (b) =>
    turn(b, rings.map((t): [number, number] => [radius * t, 0]), { square, segments: roundness(radius), glow: rings }),
  );
  return glowing(geometry, lensMaterial(), (t) => 1 - 0.32 * t ** 4);
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Beams narrower than this get a honeycomb in front of the lens. */
const NARROW = 22;

/** Flange with an eased edge. Trimless lights only show the thin rim that the plaster runs up to. */
function trimShape(r: number, square: boolean, trimless: boolean) {
  return shape("trim", [r, square, trimless], (b) => {
    const wide = clamp(0.004 + r * 0.22, 0.006, 0.012);
    const rim: Profile = trimless
      ? [[r - 0.0004, 0.005], [r - 0.0004, 0], [r + 0.0002, -0.0005], [r + 0.0034, -0.0004], [r + 0.0042, 0.0002]]
      : [[r - 0.0004, 0.005], [r - 0.0004, -0.0009], [r + 0.0007, -0.0019], [r + wide - 0.0018, -0.0013], [r + wide - 0.0003, -0.0007], [r + wide, 0.0002]];
    turn(b, rim, { square, segments: roundness(r) });
  });
}

type Recess = { r: number; lens: number; depth: number; lean: number; square: boolean };

/** Inside of a recessed light from its ceiling plate down to the opening. The lens hangs in it. */
function reflectorShape({ r, lens, depth, lean, square }: Recess, kind: ReflectorName, form: FixtureForm) {
  return shape("reflector", [r, lens, depth, lean, square, kind, form], (b) => {
    const rise = lens * 1.12 * Math.sin(radians(lean)) + 0.003;
    const liner = Math.min(r * 0.97, lens * 1.16);
    const top = depth + rise;
    const start = Math.max(depth * 0.3, depth - rise - 0.003);
    const edge = r - 0.0013;
    const end = 0.0014;
    /** Light from the lens thins out quickly on the way to the opening. */
    const glow = (y: number) => 0.012 + 0.988 * Math.exp((-4.4 * (start - y)) / start);
    const points: Array<[number, number, number]> = [[0, top, 0.3], [liner, top, 0.3], [liner, start, 1]];
    const radiusAt = (y: number) => edge - (edge - liner) * Math.max(0, (y - end) / (start - end)) ** 1.3;
    // The can of an aimable light hides most of it.
    const steps = form === "adjustable" ? 3 : kind === "dark" ? 6 : 8;
    for (let i = 1; i <= steps; i += 1) {
      const y = start + ((end - start) * i) / steps;
      // A black baffle is stepped, so that every ring hides the light on the one above.
      if (kind === "dark" && form !== "adjustable") {
        const above = start + ((end - start) * (i - 1)) / steps;
        points.push([radiusAt(above), y + (above - y) * 0.22, glow(y) * 0.6]);
      }
      points.push([radiusAt(y), y, glow(y)]);
    }
    // A lip closes the joint with the trim.
    points.push([r - 0.0002, end, glow(end)]);
    turn(b, points.map(([radius, y]) => [radius, y]), { square, segments: roundness(r), glow: points.map(([, , share]) => share) });
    if (form === "wall-washer") {
      // The kick reflector throws light up the wall; it stands on the room's side of the lens.
      const low = start * 0.28;
      const inner = (v: number) => (lens * 0.98 + (radiusAt(low) - 0.003 - lens * 0.98) * (1 - v) ** 1.7);
      const height = (v: number) => low + (start - 0.001 - low) * v;
      b.surface(10, 5, (u, v) => {
        const across = (u - 0.5) * 2;
        if (square) return [across * inner(v) * 0.9, height(v), -inner(v)];
        return [Math.sin(across) * inner(v), height(v), -Math.cos(across) * inner(v)];
      }, [0, 1]);
    }
  });
}

/** Ring that holds the lens, leaning with it. */
function holderShape(lens: number, square: boolean) {
  return shape("holder", [lens, square], (b) =>
    turn(b, [[lens * 0.955, 0.002], [lens * 0.955, -0.0012], [lens * 1.07, -0.0024], [lens * 1.11, -0.0016], [lens * 1.11, 0.002]], {
      square,
      segments: roundness(lens),
      glow: [0.9, 0.7, 0.16, 0.05, 0.05],
    }),
  );
}

/** The can of an aimable light with its lens deep inside, and the ring it tilts in. */
function gimbalShape(lens: number, narrow: boolean) {
  return shape("gimbal", [lens, narrow], (b) => {
    const segments = roundness(lens);
    const long = lens * 0.55;
    const outer = lens * 1.15;
    turn(
      b,
      [[lens * 1.004, 0.0012], [lens * 1.02, -long * 0.35], [outer - 0.0014, -long + 0.0006], [outer - 0.0008, -long], [outer, -long + 0.0008], [outer, 0.012], [0, 0.013]],
      { segments, glow: [1, 0.55, 0.2, 0.06, 0.02, 0.02, 0.02] },
    );
    const ring = outer + 0.0012;
    const high = -long * 0.42;
    turn(b, [[ring, high + 0.0014], [ring, high - 0.0012], [ring + 0.0028, high - 0.0012], [ring + 0.0028, high + 0.0014], [ring, high + 0.0014]], { segments: 28, glow: [0.05, 0.05, 0.03, 0.02, 0.02] });
    if (narrow) honeycomb(b, lens * 0.99, -0.0012, -0.0012 - lens * 0.2, [0.5, 0.05]);
  });
}

function buildRecessed(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { form, beamDeg } = product.option;
  const { finish } = fixture.product;
  const square = isSquare(product);
  const normal = new Vector3(...fixture.normal).normalize();
  const front = new Vector3(...placed.front);
  orient(group, fixture.position, normal, front);
  const r = clamp(openingOf(product) / 2, 0.005, 0.16);
  const depth = Math.max(0.035, r * 1.7);
  const lensRadius = r * 0.66;
  const kind: ReflectorName = isDark(finish) ? "dark" : "satin";
  // Tilted lamps lean inside the opening; washers show an angled lens.
  const lean = form === "wall-washer" ? 14 : Math.min(28, fixture.tilt);

  const lens = frostedLens(lensRadius, square);
  const reflector = new ReflectorMaterial(kind, lens.material);
  add(group, trimShape(r, square, /trimless/i.test(`${product.family.id} ${finish}`)), bodyMaterial(finish));
  add(group, reflectorShape({ r, lens: lensRadius, depth, lean: Math.round(lean), square }, kind, form), reflector);
  const holder = new Group();
  holder.position.y = depth - 0.002;
  holder.rotation.x = -radians(lean);
  const narrow = beamDeg !== undefined && beamDeg <= NARROW;
  add(holder, form === "adjustable" && !square ? gimbalShape(lensRadius, narrow) : holderShape(lensRadius, square), reflector);
  holder.add(lens);
  group.add(holder);
  return {
    group,
    lens,
    lensArea: square ? (lensRadius * 2) ** 2 : Math.PI * lensRadius ** 2,
    diffuse: false,
    hole:
      Math.abs(normal.y) > 0.7
        ? { x: fixture.position[0], y: fixture.position[1], z: fixture.position[2], radius: r + 0.003, square, turn: Math.atan2(front.x, front.z) }
        : null,
  };
}

const CYLINDER = 0.13;

function buildSurface(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const square = isSquare(product);
  orient(group, fixture.position, new Vector3(...fixture.normal).normalize(), new Vector3(...placed.front));
  const r = clamp(openingOf(product) / 2, 0.005, 0.16);
  const R = r + 0.008;
  const h = CYLINDER;
  const { finish } = fixture.product;
  const lens = frostedLens(r * 0.8, square);
  const segments = roundness(R);
  // It hangs from a smaller plate, which leaves a dark line below the ceiling.
  const body = shape("cylinder", [r, square], (b) => {
    turn(b, [[R - 0.0032, -h + 0.006], [R - 0.0032, -h + 0.0006], [R - 0.0024, -h], [R - 0.0009, -h], [R, -h + 0.0009], [R, -0.0042], [R - 0.0008, -0.0034], [R - 0.005, -0.0034], [R - 0.005, -0.0002]], { square, segments });
    screw(b, [R - 0.0002, -0.012, 0], "x", 1, 0.0019, 0.0006);
  });
  add(group, body, bodyMaterial(finish));
  const kind: ReflectorName = isDark(finish) ? "dark" : "satin";
  const reflector = new ReflectorMaterial(kind, lens.material);
  const lean = Math.min(28, fixture.tilt);
  const inside = shape("cylinder inside", [r, square, Math.round(lean), kind], (b) => {
    const [low, high] = [-h + 0.0055, -h + 0.03 - (r * 0.86 * Math.sin(radians(lean)))];
    const top = -h + 0.038 + r * 0.86 * Math.sin(radians(lean));
    const wall = Math.min(R - 0.0033, r * 0.98);
    turn(b, [[0, top], [wall, top], [wall, Math.max(low + 0.004, high)], [(wall + R - 0.0033) / 2, (Math.max(low + 0.004, high) + low) / 2], [R - 0.0033, low]], { square, segments, glow: [0.3, 0.3, 1, 0.3, 0.05] });
  });
  add(group, inside, reflector);
  const holder = new Group();
  holder.position.y = -h + 0.034;
  // An aimed lamp leans inside the cylinder.
  holder.rotation.x = -radians(lean);
  add(holder, holderShape(r * 0.8, square), reflector);
  holder.add(lens);
  group.add(holder);
  return { group, lens, lensArea: Math.PI * (r * 0.8) ** 2, diffuse: false, hole: null };
}

const TRACK = { width: 0.032, height: 0.019, length: 0.36 };

/** Piece of track along x: two rails with a slot between them, an end cap, and the box where the power comes in. */
const trackShape = () =>
  shape("track", [], (b) => {
    const { width, height, length } = TRACK;
    const [x, z] = [length / 2, width / 2];
    for (const [near, far] of [[0.0062, z], [-z, -0.0062]]) {
      b.box([-x, -height, near], [x, -0.0004, far], { step: 1, bevel: 0.0008, skip: ["+x", "-x"] });
    }
    for (const [from, to] of [[-x - 0.003, -x + 0.003], [x - 0.044, x + 0.003]]) {
      b.box([from, -height - 0.0006, -z - 0.0005], [to, -0.0002, z + 0.0005], { step: 1, bevel: 0.0011 });
    }
  });

/** Dark inside of the track with its two conductors. */
const slotShape = () =>
  shape("track slot", [], (b) => {
    const { height, length } = TRACK;
    b.quad([-length / 2, -height + 0.009, -0.0064], [length, 0, 0], [0, 0, 0.0128], { step: 1 });
  });

/** Adapter in the track, a stem and a fork that holds the head at its middle. */
function forkShape(R: number) {
  return shape("fork", [R], (b) => {
    const low = -TRACK.height;
    b.box([-0.034, low - 0.0036, -0.0058], [0.034, low + 0.004, 0.0058], { step: 1, bevel: 0.0008 });
    b.cylinder([0, low - 0.0075, 0], 0.0058, 0.004, { segments: 20 });
    const [arm, wide] = [R + 0.0032, 0.0055];
    const high = low - 0.0068;
    b.box([-arm - 0.0022, high - 0.0024, -wide], [arm + 0.0022, high, wide], { step: 1, bevel: 0.0006 });
    for (const side of [1, -1] as const) {
      b.box([side > 0 ? arm : -arm - 0.0022, -0.1 - wide, -wide], [side > 0 ? arm + 0.0022 : -arm, high - 0.0012, wide], { step: 1, bevel: 0.0006, skip: ["+y"] });
      // Knurled screws that lock the tilt.
      const knob = b.placed({ origin: [side * (arm + 0.0022), -0.1, 0], x: [0, 0, side], y: [side, 0, 0], z: [0, 1, 0] });
      knob.slab(knurled(0.0056, 20), 0.0002, 0.0058, { bevel: 0.0006 });
    }
  });
}

/** Head of a track light with cooling fins at its back. */
function headShape(r: number) {
  return shape("head", [r], (b) => {
    const R = r + 0.006;
    const front: Profile = [[R - 0.0026, -0.012], [R - 0.0024, -0.0295], [R - 0.0016, -0.03], [R - 0.0006, -0.03], [R, -0.0292], [R, 0.036]];
    const fins: Profile = [0, 1, 2, 3, 4].flatMap((i): Profile => {
      const y = 0.036 + i * 0.0068;
      return [[R, y + 0.0002], [R - 0.0048, y + 0.0003], [R - 0.0048, y + 0.0036], [R, y + 0.0037]];
    });
    turn(b, [...front, ...fins.slice(1), [R, 0.0715], [R - 0.0016, 0.0748], [0, 0.075]], { segments: roundness(R) });
  });
}

function buildTrack(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product, axis } = placed;
  const { finish } = fixture.product;
  const normal = new Vector3(...fixture.normal).normalize();
  const front = new Vector3(...placed.front);
  const body = bodyMaterial(finish);
  const r = clamp(openingOf(product) / 2, 0.005, 0.16);
  const R = r + 0.006;
  // Track runs along the walls, across the way the head is turned.
  const rail = new Group();
  orient(rail, fixture.position, normal, Math.abs(front.x) > Math.abs(front.z) ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1));
  add(rail, trackShape(), body);
  add(rail, slotShape(), partMaterial("hollow"));
  const fork = new Group();
  orient(fork, fixture.position, normal, front);
  add(fork, forkShape(R), body);

  const head = new Group();
  orient(head, placed.position, new Vector3(...axis), front.clone());
  add(head, headShape(r), body);
  const lens = frostedLens(r * 0.85, false);
  lens.position.y = -0.01;
  const reflector = new ReflectorMaterial(isDark(finish) ? "dark" : "satin", lens.material);
  const inside = shape("head inside", [r], (b) =>
    turn(b, [[r * 0.84, -0.0085], [r * 0.84, -0.0112], [r * 0.9, -0.0118], [R - 0.0027, -0.029]], { segments: roundness(R), glow: [1, 0.9, 0.5, 0.03] }),
  );
  add(head, inside, reflector);
  head.add(lens);
  group.add(rail, fork, head);
  return { group, lens, lensArea: Math.PI * (r * 0.85) ** 2, diffuse: false, hole: null };
}

/** Strip that glows: a flat face from corner to corner, brighter in its middle. */
function lensBar(name: string, x: number, along: Vec3, up: Vec3, at: Vec3) {
  const geometry = shape(name, [x, ...at], (b) => {
    const facing = new Vector3(...along).cross(new Vector3(...up)).normalize().toArray() as Vec3;
    const columns = 8;
    for (let i = 0; i <= columns; i += 1) {
      const t = i / columns - 0.5;
      const point = (side: number) => [0, 1, 2].map((k) => at[k] + along[k] * t + up[k] * side) as Vec3;
      b.vertex(point(-0.5), facing, i / columns, 0);
      b.vertex(point(0.5), facing, i / columns, 1);
      if (i === 0) continue;
      const a = (i - 1) * 2;
      b.triangle(a, a + 2, a + 3);
      b.triangle(a, a + 3, a + 1);
    }
  });
  return glowing(geometry, lensMaterial(), () => 1);
}

function buildPicture(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture } = placed;
  orient(group, fixture.position, new Vector3(0, -1, 0), new Vector3(...fixture.normal).normalize());
  const body = shape("picture light", [], (b) => {
    const [y, z] = [0.012, 0.17];
    // Wall plate with its two screws.
    b.slab(roundedBar(0.15, 0.034, 0.006).map(([u, v]) => [u, v + y]), 0.0002, 0.0095, { bevel: 0.0012 });
    const pipe = b.placed({ origin: [0, y, z], x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] });
    turn(pipe, [[0, -0.2125], [0.0092, -0.2125], [0.0116, -0.211], [0.0118, -0.206], [0.011, -0.2055], [0.011, 0.2055], [0.0118, 0.206], [0.0116, 0.211], [0.0092, 0.2125], [0, 0.2125]], { segments: 28 });
    // Lips on both sides of the lens.
    for (const side of [1, -1]) {
      const [a, c] = [z + side * 0.0074, z + side * 0.0088].sort((p, q) => p - q);
      b.box([-0.203, -0.0008, a], [0.203, 0.006, c], { step: 1, bevel: 0.0003 });
    }
    for (const side of [1, -1] as const) {
      const x = side * 0.05;
      const path: Vec3[] = [[x, y, 0.009], [x, y, 0.03], [x, y + 0.004, 0.05], [x, y + 0.012, 0.085], [x, y + 0.0165, 0.115], [x, y + 0.0165, 0.14], [x, y + 0.0135, 0.158], [x, y + 0.009, 0.166]];
      b.tube(path, 0.0036, { segments: 12 });
      const foot = b.placed({ origin: [x, y, 0.0095], x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] });
      turn(foot, [[0.0078, 0], [0.0078, 0.0022], [0.0062, 0.0034], [0.0052, 0.007], [0.0036, 0.008]], { segments: 20 });
      // Knuckle that the bar turns in.
      const knuckle = b.placed({ origin: [x, y, z], x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] });
      turn(knuckle, [[0.0108, -0.0072], [0.0134, -0.0066], [0.0134, 0.0066], [0.0108, 0.0072]], { segments: 28 });
      screw(b, [side * 0.068, y, 0.0095], "z", 1, 0.0024, 0.0008);
    }
  });
  add(group, body, bodyMaterial(fixture.product.finish));
  const lens = lensBar("picture lens", 0.4, [0.4, 0, 0], [0, 0, 0.014], [0, 0, 0.17]);
  group.add(lens);
  return { group, lens, lensArea: 0.4 * 0.014, diffuse: false, hole: null };
}

function buildStep(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture } = placed;
  orient(group, fixture.position, new Vector3(0, -1, 0), new Vector3(...fixture.normal).normalize());
  const [x, y, z] = [0.039, 0.008, 0.0056];
  const body = shape("step light", [], (b) => {
    b.slab(roundedBar(0.1, 0.055, 0.0035), 0.0002, 0.005, { bevel: 0.0011 });
    // Hood and cheeks around the lens, so it lights the stair and not the eye.
    b.box([-x - 0.0022, y + 0.0078, 0.0046], [x + 0.0022, y + 0.0096, 0.0145], { step: 1, bevel: 0.0006, skip: ["-z"] });
    for (const side of [1, -1]) {
      const [a, c] = [side * (x + 0.0004), side * (x + 0.0022)].sort((p, q) => p - q);
      b.box([a, y - 0.0078, 0.0046], [c, y + 0.008, 0.0118], { step: 1, bevel: 0.0005, skip: ["-z"] });
    }
    for (const side of [1, -1]) screw(b, [side * 0.0452, -0.0195, 0.005], "z", 1, 0.0019, 0.0005);
  });
  add(group, body, bodyMaterial(fixture.product.finish));
  const lens = lensBar("step lens", 0.078, [0.078, 0, 0], [0, 0.014, 0], [0, y, z]);
  // Blades that catch the light of the lens.
  const louver = shape("step louver", [], (b) => {
    for (const [i, at] of [-0.0036, 0.0008, 0.0052].entries()) {
      const top = y + at;
      const [near, far] = [z + 0.0003, z + 0.0052];
      const drop = 0.0022;
      const [p, q] = [[-x, top, near], [-x, top - drop, far]] as [Vec3, Vec3];
      for (const under of [0, 1]) {
        const lower = under * 0.0005;
        const facing: Vec3 = under ? [0, -0.91, -0.41] : [0, 0.91, 0.41];
        const corners = [p, q].flatMap(([, h, d]) => [-x, x].map((side) => b.vertex([side, h - lower, d], facing, 0, d === near ? 0.9 : 0.12 + i * 0.01)));
        if (under) {
          b.triangle(corners[0], corners[1], corners[3]);
          b.triangle(corners[0], corners[3], corners[2]);
        } else {
          b.triangle(corners[0], corners[3], corners[1]);
          b.triangle(corners[0], corners[2], corners[3]);
        }
      }
    }
  });
  add(group, louver, new ReflectorMaterial(isDark(fixture.product.finish) ? "dark" : "white", lens.material));
  group.add(lens);
  return { group, lens, lensArea: 0.078 * 0.014, diffuse: false, hole: null };
}

export function buildFixture(placed: PlacedFixture): FixtureVisual {
  const { fixture, product } = placed;
  const group = new Group();
  group.name = `fixture/${fixture.id}`;
  switch (product.option.form) {
    case "downlight":
    case "adjustable":
    case "wall-washer":
      return buildRecessed(placed, group);
    case "surface":
      return buildSurface(placed, group);
    case "track":
      return buildTrack(placed, group);
    case "pendant-cone":
    case "pendant-globe":
      return buildPendant(placed, group);
    case "sconce":
      return buildSconce(placed, group);
    case "picture":
      return buildPicture(placed, group);
    case "step":
      return buildStep(placed, group);
    case "table-lamp":
    case "floor-lamp":
      return buildLamp(placed, group);
    case "linear":
      // Linear products are runs, not fixtures; nothing sensible to draw here.
      return { group, lens: null, lensArea: 0, diffuse: false, hole: null };
  }
}

export function buildRun(placed: PlacedRun): RunVisual {
  const group = new Group();
  group.name = `run/${placed.run.id}`;
  return buildLine(placed, group);
}

/** Frees what belongs to one fixture; body materials and the shapes of common parts are shared and stay. */
export function disposeVisual(group: Group) {
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    if (geometry.userData.shared !== true) geometry.dispose();
    const material = object.material as Material;
    if (material instanceof MeshBasicMaterial || material instanceof ReflectorMaterial || material instanceof GlowLineMaterial) material.dispose();
  });
}
