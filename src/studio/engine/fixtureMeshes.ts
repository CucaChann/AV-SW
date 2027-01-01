/** Trims, lenses, shades and channels: what fixtures look like in the room. */
import { type BufferGeometry, Group, type Material, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { headOf, plateOf, SET_BACK, TRACK } from "../catalog/bodies";
import { shownFinish } from "../catalog/lamps";
import { type FixtureForm, isSquare, openingOf } from "../catalog/types";
import { type PlacedFixture, type PlacedRun, TRACK_JOINT } from "../light/assemble";
import type { Vec3 } from "../model/types";
import { buildInGround, buildPendantCylinder, buildSurface, buildWallCylinder } from "./fixtureCylinders";
import { addPanel, buildBar, buildRing, buildWallGlobe, buildWallPanel } from "./fixtureGlass";
import { bodyMaterial, isDark, lensMaterial, partMaterial, ReflectorMaterial, type ReflectorName } from "./fixtureMaterials";
import { add, type FixtureVisual, frostedLens, gimbalShape, glowing, holderShape, orient } from "./fixtureParts";
import { knurled, type Profile, roundedBar, roundness, screw, shape, turn } from "./fixtureShapes";
import { buildCeilingRing, buildHoop, buildLoop, buildUprightTube } from "./fixtureTubes";
import { GlowLineMaterial } from "./glowLine";
import { buildLamp, buildPendant, buildSconce } from "./hungFixtures";
import { buildLine, type RunVisual } from "./linearMeshes";

export { bodyMaterial, dressFixtures, fixtureMaterials, glowOf, partNames, runPart } from "./fixtureMaterials";
export type { FixtureVisual } from "./fixtureParts";
export type { RunVisual } from "./linearMeshes";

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

function buildRecessed(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { form, beamDeg } = product.option;
  const finish = shownFinish(fixture.product);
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

/** Head of a track light with cooling fins at its back. Its joint is at y = 0. */
function headShape(R: number, front: number, back: number) {
  return shape("head", [R, front, back], (b) => {
    const rim: Profile = [[R - 0.0026, 0.018 - front], [R - 0.0024, 0.0005 - front], [R - 0.0016, -front], [R - 0.0006, -front], [R, 0.0008 - front], [R, back - 0.039]];
    const fins: Profile = [0, 1, 2, 3, 4].flatMap((i): Profile => {
      const y = back - 0.039 + i * 0.0068;
      return [[R, y + 0.0002], [R - 0.0048, y + 0.0003], [R - 0.0048, y + 0.0036], [R, y + 0.0037]];
    });
    turn(b, [...rim, ...fins.slice(1), [R, back - 0.0035], [R - 0.0016, back - 0.0002], [0, back]], { segments: roundness(R) });
  });
}

function buildTrack(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product, axis } = placed;
  const finish = shownFinish(fixture.product);
  const normal = new Vector3(...fixture.normal).normalize();
  const front = new Vector3(...placed.front);
  const body = bodyMaterial(finish);
  const { radius: R, opening: r, front: ahead, back } = headOf(product);
  // Track runs along the walls, across the way the head is turned.
  const rail = new Group();
  orient(rail, fixture.position, normal, Math.abs(front.x) > Math.abs(front.z) ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1));
  add(rail, trackShape(), body);
  add(rail, slotShape(), partMaterial("hollow"));
  const fork = new Group();
  orient(fork, fixture.position, normal, front);
  add(fork, forkShape(R), body);

  const head = new Group();
  orient(head, fixture.position.map((value, i) => value + fixture.normal[i] * TRACK_JOINT), new Vector3(...axis), front.clone());
  add(head, headShape(R, ahead, back), body);
  const lens = frostedLens(r * 0.85, false);
  const at = -ahead + SET_BACK;
  lens.position.y = at;
  const reflector = new ReflectorMaterial(isDark(finish) ? "dark" : "satin", lens.material);
  const inside = shape("head inside", [r, R, ahead], (b) =>
    turn(b, [[r * 0.84, at + 0.0015], [r * 0.84, at - 0.0012], [r * 0.9, at - 0.0018], [R - 0.0027, 0.001 - ahead]], { segments: roundness(R), glow: [1, 0.9, 0.5, 0.03] }),
  );
  add(head, inside, reflector);
  head.add(lens);
  group.add(rail, fork, head);
  return { group, lens, lensArea: Math.PI * (r * 0.85) ** 2, diffuse: false, hole: null };
}

/** Strip that glows: a flat face from corner to corner, brighter in its middle. */
function lensBar(name: string, x: number, along: Vec3, up: Vec3, at: Vec3) {
  const geometry = shape(name, [x, ...up, ...at], (b) => {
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
  add(group, body, bodyMaterial(shownFinish(fixture.product)));
  const lens = lensBar("picture lens", 0.4, [0.4, 0, 0], [0, 0, 0.014], [0, 0, 0.17]);
  group.add(lens);
  return { group, lens, lensArea: 0.4 * 0.014, diffuse: false, hole: null };
}

function buildStep(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  orient(group, fixture.position, new Vector3(0, -1, 0), new Vector3(...fixture.normal).normalize());
  const { width, height, bare } = plateOf(product);
  const finish = shownFinish(fixture.product);
  if (product.option.opal) return addPanel(group, { width, height, depth: 0.012 }, finish);
  const wide = clamp(width * 0.78, 0.018, 0.3);
  const tall = clamp(height * 0.255, 0.008, 0.03);
  const [x, y, z] = [wide / 2, height * 0.145, 0.0056];
  const body = shape("step light", [width, height, bare], (b) => {
    if (bare) {
      // Plastered in: only a thin rim around the opening shows.
      for (const side of [1, -1]) {
        const [a, c] = [side * (x + 0.0004), side * (x + 0.0026)].sort((p, q) => p - q);
        b.box([a, y - tall / 2 - 0.0026, 0.0002], [c, y + tall / 2 + 0.0026, 0.0011], { step: 1, bevel: 0.0003 });
        const [low, high] = [side * (tall / 2 + 0.0004), side * (tall / 2 + 0.0026)].sort((p, q) => p - q);
        b.box([-x - 0.0004, y + low, 0.0002], [x + 0.0004, y + high, 0.0011], { step: 1, bevel: 0.0003 });
      }
      return;
    }
    b.slab(roundedBar(width, height, Math.min(0.0035, height * 0.08)), 0.0002, 0.005, { bevel: 0.0011 });
    // Hood and cheeks around the lens, so it lights the stair and not the eye.
    b.box([-x - 0.0022, y + tall / 2 + 0.0008, 0.0046], [x + 0.0022, y + tall / 2 + 0.0026, 0.0145], { step: 1, bevel: 0.0006, skip: ["-z"] });
    for (const side of [1, -1]) {
      const [a, c] = [side * (x + 0.0004), side * (x + 0.0022)].sort((p, q) => p - q);
      b.box([a, y - tall / 2 - 0.0008, 0.0046], [c, y + tall / 2 + 0.001, 0.0118], { step: 1, bevel: 0.0005, skip: ["-z"] });
    }
    for (const side of [1, -1]) screw(b, [side * width * 0.452, -height * 0.355, 0.005], "z", 1, 0.0019, 0.0005);
  });
  add(group, body, bodyMaterial(finish));
  // Plastered in, the lens hides at the top of its pocket and what one sees is the pocket it lights.
  const strip = bare ? 0.003 : tall;
  const lens = lensBar("step lens", wide, [wide, 0, 0], [0, strip, 0], [0, bare ? y + (tall - strip) / 2 : y, bare ? 0.0007 : z]);
  if (bare) {
    const pocket = shape("step pocket", [wide, tall, y], (b) => {
      const top = y + tall / 2 - strip;
      [[0, 0.8], [0.12, 0.5], [0.35, 0.26], [0.65, 0.15], [1, 0.1]].forEach(([down, glow], i) => {
        for (const side of [-x, x]) b.vertex([side, top - (tall - strip) * down, 0.0006], [0, 0, 1], 0, glow);
        if (i === 0) return;
        const a = (i - 1) * 2;
        b.triangle(a, a + 2, a + 3);
        b.triangle(a, a + 3, a + 1);
      });
    });
    add(group, pocket, new ReflectorMaterial("white", lens.material));
  } else {
    // Blades that catch the light of the lens.
    const louver = shape("step louver", [wide, tall, y], (b) => {
      const count = Math.max(2, Math.min(5, Math.round(tall / 0.0045)));
      for (let i = 0; i < count; i += 1) {
        const top = y - tall / 2 + (tall * (i + 0.8)) / count;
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
    add(group, louver, new ReflectorMaterial(isDark(finish) ? "dark" : "white", lens.material));
  }
  group.add(lens);
  return { group, lens, lensArea: wide * strip, diffuse: false, hole: null };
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
    case "pendant-cylinder":
    case "pendant-shade":
      return buildPendantCylinder(placed, group);
    case "pendant-ring":
      return buildRing(placed, group);
    case "pendant-bar":
      return buildBar(placed, group);
    case "ceiling-ring":
      return buildCeilingRing(placed, group);
    case "pendant-hoop":
      return buildHoop(placed, group);
    case "pendant-loop":
      return buildLoop(placed, group);
    case "pendant-tube":
      return buildUprightTube(placed, group);
    case "wall-cylinder":
    case "wall-up-down":
      return buildWallCylinder(placed, group);
    case "wall-globe":
      return buildWallGlobe(placed, group);
    case "wall-panel":
      return buildWallPanel(placed, group);
    case "in-ground":
      return buildInGround(placed, group);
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
