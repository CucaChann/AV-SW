/** Lights in a housing of their own: cylinders on the ceiling, on a wall, on a cable or a stem, with and without a shade, and lights in the floor. */
import { Group, type MeshBasicMaterial, Vector3 } from "three";
import { bezelOf, CANOPY, cylinderOf, extentOf, gapOf, KNUCKLE, shadeOf, type Cylinder } from "../catalog/bodies";
import { shownFinish } from "../catalog/lamps";
import { dropOf, jointOf, STAND, type PlacedFixture } from "../light/assemble";
import type { Vec3 } from "../model/types";
import { bodyMaterial, isDark, lensMaterial, partMaterial, ReflectorMaterial, type ReflectorName } from "./fixtureMaterials";
import { add, type FixtureVisual, frostedLens, gimbalShape, glowing, holderShape, orient, twoLenses } from "./fixtureParts";
import { cordShape, type Profile, roundedBar, roundness, screw, shape, turn } from "./fixtureShapes";

const DOWN = new Vector3(0, -1, 0);
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const vector = (v: readonly number[]) => new Vector3(v[0], v[1], v[2]);

/** Beams narrower than this get a honeycomb in front of the lens. */
const NARROW = 22;

/** Metal finishes keep a satin reflector; paint is the same color inside and out. */
const reflectorFor = (finish: string): ReflectorName => (isDark(finish) ? "dark" : /nickel|alumin|silver|chrome|steel|satin|brass|gold|copper|champagne/i.test(finish) ? "satin" : "white");

type End = "flat" | "cable" | "stem" | "none" | "open";

/**
 * Outside of a housing whose open end is at y = 0: a thin lip, eased edges, and
 * at the other end what holds it.
 */
function housingShape({ radius: R, height: h, square }: Cylinder, end: End) {
  return shape("housing", [R, h, square, end], (b) => {
    const segments = roundness(R) + 4;
    const ease = Math.min(0.0022, R * 0.08, h * 0.2);
    const lip = Math.min(0.0032, R * 0.12);
    const wall: Profile = [[R - lip, 0.004], [R - lip, 0.0006], [R - lip + 0.0005, 0], [R - ease, 0], [R - ease * 0.3, ease * 0.3], [R, ease]];
    const top: Profile =
      end === "flat"
        ? // It hangs from a smaller plate, which leaves a dark line below the ceiling.
          [[R, h - 0.0042], [R - 0.0008, h - 0.0034], [R - 0.005, h - 0.0034], [R - 0.005, h - 0.0002]]
        : end === "open"
          ? [[R, h]]
          : [[R, h - ease], [R - ease * 0.3, h - ease * 0.3], [R - ease, h], [0, h]];
    turn(b, [...wall, ...top], { square, segments });
    if (end === "cable") turn(b, [[0.0072, h - 0.0002], [0.0072, h + 0.0062], [0.0062, h + 0.0074], [0.0046, h + 0.0078], [0.004, h + 0.0126], [0.0026, h + 0.013]], { segments: 20 });
    if (end === "stem") turn(b, [[0.0098, h - 0.0002], [0.0098, h + 0.0044], [0.0088, h + 0.0056], [0.0066, h + 0.0058]], { segments: 24 });
    if (end === "flat") screw(b, [R - 0.0002, h - 0.012, 0], "x", 1, 0.0019, 0.0006);
  });
}

type Recess = Cylinder & { lean: number; depth: number };

/** How deep the lens sits: twice as deep as it is wide, as long as the housing has the room. */
const depthOf = ({ radius, opening, height }: Cylinder) => Math.max(0.006, Math.min(height * 0.55, (radius - opening) * 0.75 + Math.max(0.018, opening * 1.5)));

/** Inside of a housing: a funnel from its lip to the opening, then a baffle up to the lens. */
function insideShape({ radius: R, opening, square, lean, depth }: Recess, kind: ReflectorName) {
  return shape("housing inside", [R, opening, square, lean, depth, kind], (b) => {
    const lip = Math.min(0.0032, R * 0.12);
    const rim = R - lip - 0.0001;
    const wide = rim - opening;
    /** Where the funnel ends and the baffle begins. */
    const throat = Math.min(depth * 0.55, wide * 0.75 + 0.002);
    const rise = opening * Math.sin(radians(lean));
    const top = depth + rise + 0.003;
    const start = Math.max(throat + 0.001, depth - rise - 0.002);
    // Light from the lens thins out quickly on the way to the opening.
    const glow = (y: number) => 0.015 + 0.985 * Math.exp((-3.6 * (start - y)) / Math.max(0.004, start));
    const points: Array<[number, number, number]> = [[0, top, 0.3], [opening, top, 0.3], [opening, start, 1]];
    const steps = Math.max(2, Math.min(6, Math.round((start - throat) / 0.0045)));
    for (let i = 1; i <= steps; i += 1) {
      const y = start + ((throat - start) * i) / steps;
      const above = start + ((throat - start) * (i - 1)) / steps;
      // A black baffle is stepped, so that every ring hides the light on the one above.
      if (kind === "dark") points.push([opening - 0.0016, y + (above - y) * 0.3, glow(y) * 0.6], [opening, y, glow(y) * 0.4]);
      else points.push([opening, y, glow(y)]);
    }
    if (wide > 0.0015) {
      const curve = 4;
      for (let i = 1; i <= curve; i += 1) {
        const t = i / curve;
        const y = throat + (0.0009 - throat) * t;
        points.push([opening + wide * (1 - (1 - t) ** 1.5), y, glow(y) * (1 - 0.45 * t)]);
      }
    }
    points.push([rim, 0.0009, glow(0)]);
    turn(b, points.map(([r, y]): [number, number] => [r, y]), { square, segments: roundness(R), glow: points.map(([, , share]) => share) });
  });
}

/** Brightness of the side of an opal sleeve next to that of its end, which the lamp shines at. */
const SIDE_GLOW = [0.05, 0.075, 0.1, 0.12];

/** Opal sleeve below a housing and as wide as it, closed at its end. */
function opalSleeve(group: Group, radius: number, height: number) {
  const R = radius - 0.0006;
  const ease = Math.min(0.0035, radius * 0.1);
  const end = [0, 0.35, 0.7, 1].map((t): [number, number] => [(R - ease) * t, 0]);
  const side = SIDE_GLOW.map((_, i): [number, number] => [R, ease + (height - ease) * (i / (SIDE_GLOW.length - 1))]);
  const line: Profile = [...end, [R - ease * 0.3, ease * 0.3], ...side];
  const glow = [1, 0.9, 0.62, 0.34, 0.12, ...SIDE_GLOW];
  const lens = glowing(shape("opal sleeve", [radius, height], (b) => turn(b, line, { segments: roundness(radius) + 4, glow })), lensMaterial(), (share) => share);
  group.add(lens);
  return { lens, lensArea: Math.PI * R ** 2 };
}

/** An aimed lamp sits in a can of its own, which has to turn inside the opening. */
const lensRadius = ({ opening, flat }: Cylinder, lean = 0) => opening * (lean > 0 ? 0.78 : flat ? 0.995 : 0.9);
/** From where the baffle begins down to the lens. */
const BEHIND_BAFFLE = 0.002;

type Dress = {
  finish: string;
  beamDeg?: number;
  lean?: number;
  end: End;
  /** Of another lens, to shine together with it. */
  glow?: MeshBasicMaterial;
};

/** A whole housing with its lens, open end down at the origin of `group`. */
function addHousing(group: Group, cylinder: Cylinder, { finish, beamDeg, lean = 0, end, glow }: Dress) {
  const kind = reflectorFor(finish);
  const { opening, square, flat, diffuser } = cylinder;
  if (diffuser) {
    add(group, housingShape({ ...cylinder, height: cylinder.height - diffuser }, end), bodyMaterial(finish)).position.y = diffuser;
    return opalSleeve(group, cylinder.radius, diffuser + 0.004);
  }
  add(group, housingShape(cylinder, end), bodyMaterial(finish));
  const round = Math.round(lean);
  const depth = flat ? Math.min(0.0035, cylinder.height * 0.3) : depthOf(cylinder);
  const radius = lensRadius(cylinder, lean);
  const lens = frostedLens(radius, square);
  if (glow) lens.material = glow;
  const reflector = new ReflectorMaterial(kind, lens.material);
  if (flat) {
    const rim = shape("disc inside", [cylinder.radius, opening, square, depth], (b) => {
      const lip = Math.min(0.0032, cylinder.radius * 0.12);
      // The lens lies on it from above, far enough away that the two don't flicker.
      turn(b, [[opening - 0.0012, depth - 0.0014], [opening + 0.0004, 0.0009], [cylinder.radius - lip, 0.0006]], { square, segments: roundness(cylinder.radius) + 4, glow: [0.5, 0.2, 0.05] });
    });
    add(group, rim, reflector);
    lens.position.y = depth;
    group.add(lens);
  } else {
    add(group, insideShape({ ...cylinder, lean: round, depth }, kind), reflector);
    const holder = new Group();
    holder.position.y = depth - BEHIND_BAFFLE;
    holder.rotation.x = -radians(Math.min(28, lean));
    const narrow = beamDeg !== undefined && beamDeg <= NARROW && !square;
    add(holder, narrow || lean > 0 ? gimbalShape(radius, narrow) : holderShape(radius, square), reflector);
    holder.add(lens);
    group.add(holder);
  }
  return { lens, lensArea: square ? (radius * 2) ** 2 : Math.PI * radius ** 2 };
}

/** Two housings back to back. A light has one part that glows, so the two lenses become one. */
function addTwoWay(group: Group, cylinder: Cylinder, dress: Omit<Dress, "end">) {
  const half = { ...cylinder, height: cylinder.height / 2 };
  const [lower, upper] = [new Group(), new Group()];
  upper.rotation.x = Math.PI;
  upper.position.y = cylinder.height;
  group.add(lower, upper);
  const down = addHousing(lower, half, { ...dress, end: "open" });
  const up = addHousing(upper, half, { ...dress, end: "open", glow: down.lens.material });
  up.lens.removeFromParent();
  down.lens.geometry = twoLenses(lensRadius(half), cylinder.square, cylinder.height - 2 * (depthOf(half) - BEHIND_BAFFLE));
  // The area of one, because half of the light goes through each.
  return down;
}

/** Ball that a swinging light turns in, half in its cap. */
const jointShape = (radius: number) =>
  shape("joint", [radius], (b) => {
    const rows = 9;
    turn(b, Array.from({ length: rows + 1 }, (_, i): [number, number] => {
      const angle = (i / rows) * Math.PI;
      return [Math.sin(angle) * radius, -Math.cos(angle) * radius];
    }), { segments: 20 });
  });

/** Neck between the joint, at y = 0 of its group, and the housing below it. */
const neckShape = () => shape("neck", [], (b) => turn(b, [[0.0052, -KNUCKLE - 0.0002], [0.0052, -0.006], [0.0042, -0.0045]], { segments: 18 }));

const drawn = (part: { lens: FixtureVisual["lens"]; lensArea: number }, group: Group): FixtureVisual => ({ group, ...part, diffuse: false, hole: null });

export function buildSurface(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product, axis, front } = placed;
  const finish = shownFinish(fixture.product);
  const { beamDeg } = product.option;
  const cylinder = cylinderOf(product);
  const joint = jointOf(fixture, product);
  const normal = vector(fixture.normal).normalize();
  if (!joint) {
    orient(group, fixture.position, normal, vector(front));
    const body = new Group();
    body.position.y = -cylinder.height;
    group.add(body);
    return drawn(addHousing(body, cylinder, { finish, beamDeg, lean: Math.min(45, fixture.tilt), end: "flat" }), group);
  }
  // Small plate on the ceiling, a stem, and the light turning on its end.
  const top = new Group();
  orient(top, fixture.position, normal, vector(front));
  const plate = shape("monopoint", [cylinder.radius], (b) => {
    const R = Math.max(0.044, cylinder.radius * 1.05);
    turn(b, [[0.0056, -0.0225], [0.0072, -0.0215], [R - 0.0045, -0.0205], [R - 0.0012, -0.0192], [R, -0.0172], [R, -0.0012], [R - 0.001, -0.0002]], { segments: roundness(R) + 4 });
    turn(b, [[0.0052, -(cylinder.radius + STAND) + 0.004], [0.0052, -0.0215]], { segments: 18 });
  });
  add(top, plate, bodyMaterial(finish));
  const head = new Group();
  orient(head, joint, vector(axis), vector(front));
  add(head, jointShape(0.0074), bodyMaterial(finish));
  add(head, neckShape(), bodyMaterial(finish));
  const body = new Group();
  body.position.y = -KNUCKLE - cylinder.height;
  head.add(body);
  group.add(top, head);
  return drawn(addHousing(body, cylinder, { finish, beamDeg, end: "none" }), group);
}

/** Ceiling plate with its set screws and the grip that holds the cord, below y = 0. */
export const canopyShape = () =>
  shape("canopy", [], (b) => {
    turn(b, [[0.0038, -0.036], [0.0058, -0.0345], [0.0064, -0.028], [0.034, -0.0252], [0.0505, -0.0225], [0.0535, -0.0195], [0.054, -0.016], [0.054, -0.0022], [0.0532, -0.0014], [0.047, -0.0014], [0.047, -0.0001]], { segments: 32 });
    for (const side of [1, -1] as const) screw(b, [side * 0.0539, -0.0085, 0], "x", side, 0.0021, 0.0011);
  });

/** The same with a swivel for a stem. */
const stemCanopyShape = () =>
  shape("stem canopy", [], (b) => {
    turn(b, [[0.0066, -0.036], [0.0108, -0.0345], [0.0126, -0.031], [0.0126, -0.0275], [0.0108, -0.0245], [0.0505, -0.0225], [0.0535, -0.0195], [0.054, -0.016], [0.054, -0.0022], [0.0532, -0.0014], [0.047, -0.0014], [0.047, -0.0001]], { segments: 32 });
    for (const side of [1, -1] as const) screw(b, [side * 0.0539, -0.0085, 0], "x", side, 0.0021, 0.0011);
  });

const STEM = 0.0056;

const stemShape = (end: number, from: number) => shape("stem", [end, from], (b) => turn(b, [[STEM, end - 0.002], [STEM, from]], { segments: 18 }));

/** What a pendant hangs on, from its ceiling plate at the origin of `group` down to `end`. Some cables end in a piece of stem. */
function addHanger(group: Group, end: number, stem: boolean, finish: string, id: string, cordStem = 0) {
  add(group, stem ? stemCanopyShape() : canopyShape(), bodyMaterial(finish));
  const from = -CANOPY.height + 0.006;
  if (stem) {
    add(group, stemShape(end, from), bodyMaterial(finish));
    return;
  }
  // On a short cable the stem reaches up to the plate.
  const top = Math.min(-CANOPY.height - 0.001, end + cordStem);
  if (cordStem > 0) add(group, shape("cord stem", [end, top], (b) => turn(b, [[STEM, end - 0.002], [STEM, top - 0.001], [STEM - 0.001, top], [0.002, top]], { segments: 18 })), bodyMaterial(finish));
  add(group, cordShape((cordStem > 0 ? top : end) - 0.004, from, id), partMaterial("cord"));
}

export function buildPendantCylinder(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product, axis, front } = placed;
  const finish = shownFinish(fixture.product);
  const { beamDeg, hangsOn, form } = product.option;
  const cylinder = cylinderOf(product);
  const { above } = extentOf(product);
  const drop = dropOf(fixture, product);
  const stem = hangsOn === "stem";
  const joint = jointOf(fixture, product);
  const top = new Group();
  orient(top, fixture.position, DOWN, vector(front));
  // The cable ends in the cap of the housing, a stem that carries a swinging light in the joint.
  const cordStem = product.family.size?.cordStem;
  addHanger(top, joint ? joint[1] - fixture.position[1] : above - drop, stem, finish, fixture.id, cordStem);
  const head = new Group();
  orient(head, joint ?? placed.position, joint ? vector(axis) : DOWN, vector(front));
  group.add(top, head);
  const body = new Group();
  head.add(body);
  if (joint) {
    add(head, jointShape(0.0076), bodyMaterial(finish));
    add(head, neckShape(), bodyMaterial(finish));
    body.position.y = -KNUCKLE - cylinder.height;
    return drawn(addHousing(body, cylinder, { finish, beamDeg, end: "none" }), group);
  }
  body.position.y = above - cylinder.height;
  const end = stem || cordStem ? "stem" : "cable";
  if (form !== "pendant-shade") return drawn(addHousing(body, cylinder, { finish, beamDeg, lean: Math.min(45, fixture.tilt), end }), group);

  const { radius, height, overlap } = shadeOf(product);
  const lower = new Group();
  lower.position.y = above - cylinder.height - height + overlap;
  head.add(lower);
  const part = addHousing(body, cylinder, { finish, beamDeg, end });
  const neck = cylinder.radius;
  add(lower, shadeShape(radius, height, neck), bodyMaterial(finish));
  add(lower, shadeInsideShape(radius, height, neck, overlap), new ReflectorMaterial(isDark(finish) ? "dark" : "white", part.lens.material));
  return drawn(part, group);
}

/** Line of a spun shade: a collar that grips the housing, then a curve out to the rim. */
function shadeLine(radius: number, height: number, neck: number): Profile {
  const collar = Math.min(0.02, height * 0.2);
  const steps = 9;
  // Low shades open like a bowl, tall ones like a bell.
  const bow = height > radius * 1.6 ? 1.35 : 1.9;
  return Array.from({ length: steps + 1 }, (_, i): [number, number] => {
    const t = i / steps;
    return [radius - (radius - neck - 0.0012) * t ** bow, (height - collar) * t];
  }).concat([[neck + 0.0012, height - 0.0008], [neck + 0.0002, height]]);
}

const shadeShape = (radius: number, height: number, neck: number) =>
  shape("cylinder shade", [radius, height, neck], (b) => {
    const line = shadeLine(radius, height, neck);
    // The rim is rolled around a wire.
    const rim: Profile = [[radius - 0.0024, 0.0004], [radius - 0.0012, -0.0006], [radius + 0.0004, -0.0002], [radius + 0.0008, 0.001], [radius + 0.0002, 0.0022]];
    turn(b, [...rim, ...line.slice(1)], { segments: 44 });
  });

const shadeInsideShape = (radius: number, height: number, neck: number, overlap: number) =>
  shape("cylinder shade inside", [radius, height, neck, overlap], (b) => {
    const top = height - overlap - 0.0004;
    const line = shadeLine(radius, height, neck);
    const above = line.findIndex(([, y]) => y >= top);
    const [[r0, y0], [r1, y1]] = [line[above - 1], line[above]];
    const inner = line.slice(0, above).map(([r, y]): [number, number] => [r - 0.0013, y]).reverse();
    // It begins at the housing, just inside the sheet metal at that height.
    const start = r0 + ((r1 - r0) * (top - y0)) / (y1 - y0) - 0.0013;
    const points: Profile = [[Math.min(neck, start) - 0.002, top + 0.0002], [start, top], ...inner.filter(([, y]) => y < top - 0.0008), [radius - 0.0024, 0.0004]];
    turn(b, points, { segments: 44, glow: points.map(([, y], i) => (i === 0 ? 0.4 : 0.1 + 0.62 * (y / height) ** 0.8)) });
  });

export function buildWallCylinder(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product, front } = placed;
  const finish = shownFinish(fixture.product);
  const cylinder = cylinderOf(product);
  const { radius, height } = cylinder;
  const wall = new Group();
  orient(wall, fixture.position, DOWN, vector(fixture.normal).normalize());
  const twoWay = product.option.form === "wall-up-down";
  const gap = gapOf(product);
  const back = shape("wall bracket", [radius, height, twoWay], (b) => {
    if (twoWay) {
      // Hidden behind the light, it leaves a dark line along the wall.
      b.slab(roundedBar(radius * 1.7, height * 0.8, 0.003), 0.0002, gap + (cylinder.square ? 0.0004 : radius * 0.5));
      return;
    }
    const [w, h] = [Math.max(0.07, Math.min(0.116, radius * 2.1)), Math.min(0.116, height * 0.75)];
    b.slab(roundedBar(w - 0.006, h - 0.006, 0.004), 0.0002, 0.0025);
    b.slab(roundedBar(w, h, 0.0055), 0.0025, 0.0105, { bevel: 0.0014 });
    const [x, y] = [Math.min(0.017, radius * 0.5), Math.min(0.03, h * 0.32)];
    b.box([-x, -y, 0.0103], [x, y, gap + Math.min(0.006, radius * 0.2)], { step: 1, bevel: 0.001, skip: ["-z", "+z"] });
    for (const side of [1, -1]) screw(b, [0, side * (h / 2 - 0.011), 0.0105], "z", 1, 0.0024, 0.0008);
  });
  add(wall, back, bodyMaterial(finish));
  const body = new Group();
  // Turned with its aim, so that the lamp inside leans the right way.
  const [x, y, z] = fixture.position;
  const [nx, , nz] = fixture.normal;
  orient(body, [x + nx * (gap + radius), y - height / 2, z + nz * (gap + radius)], DOWN, cylinder.square ? vector(fixture.normal) : vector(front));
  group.add(wall, body);
  if (twoWay) return drawn(addTwoWay(body, cylinder, { finish, beamDeg: product.option.beamDeg }), group);
  return drawn(addHousing(body, cylinder, { finish, beamDeg: product.option.beamDeg, lean: Math.min(45, fixture.tilt), end: "none" }), group);
}

/** Bezel, dark glass and the lamp under it. The floor has no hole, so all of it lies on top, as thin as it can be. */
export function buildInGround(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product, front } = placed;
  orient(group, fixture.position, vector(fixture.normal).normalize(), vector(front));
  const finish = shownFinish(fixture.product);
  const { radius: R, opening: r, square } = bezelOf(product);
  const segments = roundness(R) + 4;
  const bezel = shape("floor bezel", [R, r, square], (b) => {
    turn(b, [[r - 0.0004, -0.0012], [r + 0.0004, -0.0028], [r + 0.0016, -0.0032], [R - 0.003, -0.0032], [R - 0.0009, -0.0022], [R, -0.0001]], { square, segments });
    const count = R > 0.03 ? 4 : 0;
    for (let i = 0; i < count; i += 1) {
      const angle = ((i + 0.5) / count) * Math.PI * 2;
      const at = square ? (R + r) * 0.68 : (R + r) / 2;
      screw(b, [Math.cos(angle) * at, -0.0031, Math.sin(angle) * at] as Vec3, "y", -1, 0.0024, 0.0005);
    }
  });
  add(group, bezel, bodyMaterial(finish || "stainless steel"));
  const radius = r * 0.62;
  const lens = frostedLens(radius, square);
  lens.position.y = -0.0015;
  const well = shape("floor well", [r, radius, square], (b) =>
    turn(b, [[radius * 0.98, -0.0014], [radius * 1.1, -0.0012], [r * 0.86, -0.001], [r, -0.0012]], { square, segments, glow: [1, 0.45, 0.12, 0.05] }),
  );
  add(group, well, new ReflectorMaterial("dark", lens.material));
  group.add(lens);
  return drawn({ lens, lensArea: square ? (radius * 2) ** 2 : Math.PI * radius ** 2 }, group);
}
