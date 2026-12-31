/** Pendants, sconces, and table and floor lamps. */
import { Group, Mesh, type BufferGeometry, type MeshBasicMaterial, Vector3 } from "three";
import { LAMP_HEIGHT, type PlacedFixture } from "../light/assemble";
import type { Vec3 } from "../model/types";
import { MeshBuilder, roundCorners } from "../scene/meshBuilder";
import { bodyMaterial, partMaterial, ReflectorMaterial, shadeMaterial, lensMaterial } from "./fixtureMaterials";
import { add, type FixtureVisual, glowing, orient } from "./fixtureParts";
import { geometryOf, type Profile, roundedBar, screw, shape, smoothed, turn } from "./fixtureShapes";

const CORD = 0.0027;

/** Ceiling plate with its set screws and the grip that holds the cord, below y = 0. */
const canopyShape = () =>
  shape("canopy", [], (b) => {
    turn(b, [[0.0038, -0.036], [0.0058, -0.0345], [0.0064, -0.028], [0.0072, -0.0262], [0.034, -0.0248], [0.0505, -0.0225], [0.0535, -0.0195], [0.054, -0.016], [0.054, -0.0022], [0.0532, -0.0014], [0.047, -0.0014], [0.047, -0.0001]], { segments: 40 });
    for (const side of [1, -1] as const) screw(b, [side * 0.0539, -0.0085, 0], "x", side, 0.0021, 0.0011);
  });

/** A cord hangs straight, but not like a ruler: it remembers the box it came in. */
function cordShape(from: number, to: number, seed: string) {
  let turnOf = 0;
  for (const letter of seed) turnOf = (turnOf * 31 + letter.charCodeAt(0)) % 628;
  const around = turnOf / 100;
  const long = to - from;
  const points = Math.max(6, Math.min(26, Math.round(long / 0.045)));
  const sway = Math.min(0.0034, long * 0.006);
  const path = Array.from({ length: points + 1 }, (_, i): Vec3 => {
    const t = i / points;
    const off = sway * Math.sin(t * Math.PI) * (0.7 + 0.6 * Math.sin(t * 9 + around));
    return [Math.cos(around) * off, from + long * t, Math.sin(around) * off];
  });
  return geometryOf(new MeshBuilder().tube(path, CORD, { segments: 10 }));
}

/** Spun metal shade seen from outside, with the rim rolled around a wire. */
const SPUN: Profile = [[0.1405, -0.0352], [0.1421, -0.036], [0.1431, -0.0346], [0.1428, -0.0326], [0.1412, -0.0312], [0.139, -0.0262], [0.126, -0.0045], [0.1, 0.0385], [0.074, 0.081], [0.0555, 0.1085], [0.042, 0.1265], [0.0325, 0.1375], [0.0262, 0.1445], [0.0228, 0.1515]];
/** Its white inside, from the lamp down. */
const INSIDE: Profile = [[0.0545, 0.0625], [0.0545, 0.0598], [0.0605, 0.058], [0.0735, 0.0775], [0.0835, 0.0615], [0.1, 0.0352], [0.126, -0.0078], [0.1385, -0.0285], [0.1405, -0.0352]];
/** Cap over the socket, up to where the cord goes in. */
const SOCKET: Profile = [[0.0228, 0.1515], [0.0218, 0.153], [0.0218, 0.1552], [0.0205, 0.156], [0.0205, 0.186], [0.0218, 0.1868], [0.0218, 0.1895], [0.0196, 0.1922], [0.011, 0.1962], [0.0064, 0.1985], [0.0056, 0.2045], [0.004, 0.2125], [0.0026, 0.213]];

function lampDisc(radius: number) {
  const rings = [0, 0.5, 0.82, 1];
  const geometry = shape("lens", [radius, false], (b) => turn(b, rings.map((t): [number, number] => [radius * t, 0]), { segments: 40, glow: rings }));
  return glowing(geometry, lensMaterial(), (t) => 1 - 0.32 * t ** 4);
}

/** Opal globe, a little dimmer near its neck, where the lamp holder is in the way. */
const GLOBE = 0.115;
function globeLens() {
  const geometry = shape("globe", [], (b) => {
    const rows = 26;
    const rim = Math.acos(0.108 / GLOBE);
    const at = (j: number) => {
      const angle = Math.PI - (j / rows) * (Math.PI - rim);
      return [Math.max(0, Math.sin(angle)) * GLOBE, Math.cos(angle) * GLOBE] as [number, number];
    };
    turn(b, Array.from({ length: rows + 1 }, (_, j) => at(j)), { segments: 44, glow: Array.from({ length: rows + 1 }, (_, j) => j / rows) });
  });
  return glowing(geometry, shadeMaterial(), (v) => 1.1 - 0.12 * (1 - v) ** 2 - 0.62 * Math.max(0, v - 0.45) ** 1.6);
}

export function buildPendant(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  orient(group, placed.position, new Vector3(...fixture.normal).normalize(), new Vector3(0, 0, 1));
  const drop = Math.max(0.1, fixture.drop);
  const body = bodyMaterial(fixture.product.finish);
  add(group, canopyShape(), body).position.y = drop;
  if (product.option.form === "pendant-cone") {
    add(group, cordShape(0.21, Math.max(0.24, drop - 0.03), fixture.id), partMaterial("cord"));
    const shade = shape("spun shade", [], (b) => {
      turn(b, SPUN, { segments: 60 });
      turn(b, SOCKET, { segments: 32 });
      screw(b, [0.0204, 0.171, 0], "x", 1, 0.0019, 0.0009);
    });
    add(group, shade, body);
    const lens = lampDisc(0.052);
    lens.position.y = 0.06;
    const inside = shape("shade inside", [], (b) => {
      turn(b, INSIDE, { segments: 60, glow: [1, 0.9, 0.5, 0.3, 0.62, 0.5, 0.27, 0.17, 0.14] });
    });
    add(group, inside, new ReflectorMaterial("white", lens.material));
    group.add(lens);
    return { group, lens, lensArea: Math.PI * 0.052 ** 2, diffuse: false, hole: null };
  }
  add(group, cordShape(0.178, Math.max(0.21, drop - 0.03), fixture.id), partMaterial("cord"));
  // The neck of the glass sits in a cup with three thumb screws.
  const holder = shape("globe holder", [], (b) => {
    turn(b, [[0.0375, 0.108], [0.0418, 0.1055], [0.0428, 0.1062], [0.0428, 0.1232], [0.0418, 0.1246], [0.0385, 0.1256], [0.0245, 0.1288], [0.0205, 0.1312], [0.0196, 0.1352], [0.0196, 0.1545], [0.0184, 0.1572], [0.0115, 0.1605], [0.0064, 0.1632], [0.0056, 0.17], [0.004, 0.1795], [0.0026, 0.18]], { segments: 44 });
    for (const turnBy of [0.4, 0.4 + (Math.PI * 2) / 3, 0.4 + (Math.PI * 4) / 3]) {
      const [c, s] = [Math.cos(turnBy), Math.sin(turnBy)];
      const thumb = b.placed({ origin: [c * 0.0425, 0.1155, -s * 0.0425], x: [s, 0, c], y: [c, 0, -s], z: [0, 1, 0] });
      turn(thumb, [[0.0016, 0], [0.0016, 0.0032], [0.0036, 0.0036], [0.0039, 0.0044], [0.0039, 0.0078], [0.0033, 0.0085], [0, 0.0088]], { segments: 14 });
    }
  });
  add(group, holder, body);
  const lens = globeLens();
  group.add(lens);
  return { group, lens, lensArea: 4 * Math.PI * GLOBE ** 2, diffuse: true, hole: null };
}

type Shade = { top: number; bottom: number; height: number; bulb?: number };

/**
 * Fabric shade, brightest around the bulb and dimmer toward the rims. The shares
 * come to 1 on average, so it is as bright as its lumens say. `bulb` is where
 * the lamp inside hangs, seen when one looks in from above or below.
 */
function shadeLens({ top, bottom, height, bulb }: Shade) {
  const geometry = shape("shade", [top, bottom, height, bulb ?? -1], (b) => {
    const [columns, rows] = [48, 12];
    const slope = (bottom - top) / height;
    const length = Math.hypot(1, slope);
    for (let j = 0; j <= rows; j += 1) {
      const t = j / rows;
      const radius = bottom + (top - bottom) * t;
      for (let i = 0; i <= columns; i += 1) {
        const angle = (i / columns) * Math.PI * 2;
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        b.vertex([c * radius, (t - 0.5) * height, -s * radius], [c / length, slope / length, -s / length], i / columns, t);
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
    if (bulb === undefined) return;
    // The middle of the shade's own scale, so the bulb is as bright as its brightest part.
    const profile = smoothed([[0.0125, bulb - 0.045], [0.0135, bulb - 0.032], [0.024, bulb - 0.014], [0.029, bulb + 0.004], [0.024, bulb + 0.022], [0.011, bulb + 0.031], [0, bulb + 0.0325]], 1);
    turn(b, profile, { segments: 18, glow: profile.map(() => 3 / 7) });
  });
  const cloth = { around: Math.PI * (top + bottom), tall: height };
  return glowing(geometry, shadeMaterial(cloth), (v) => 0.36 + 1.31 * Math.exp(-(((v - 0.44) / 0.28) ** 2)));
}

/** Tape sewn around the edges of a shade. */
const tapeShape = ({ top, bottom, height }: Shade) =>
  shape("shade tape", [top, bottom, height], (b) => {
    const slope = (bottom - top) / height;
    const section = (radius: number, y: number, up: 1 | -1): Profile => [
      [radius + 0.0015 + slope * 0.006 * up, y - 0.006 * up],
      [radius + 0.0014, y + 0.0006 * up],
      [radius + 0.0002, y + 0.0014 * up],
      [radius - 0.0013, y + 0.0004 * up],
      [radius - 0.0013, y - 0.0052 * up],
    ];
    turn(b, section(top, height / 2, 1), { segments: 48 });
    turn(b, section(bottom, -height / 2, -1).reverse(), { segments: 48 });
  });

/** Ring of wire with spokes that carries a shade. */
function carrierShape(shade: Shade, hub: number, hole: number) {
  return shape("carrier", [shade.top, shade.bottom, shade.height, hub, hole], (b) => {
    const at = hub / shade.height + 0.5;
    // The cloth is flat between its corners, so the wire keeps a little away from it.
    const reach = shade.bottom + (shade.top - shade.bottom) * at - 0.0032;
    for (let k = 0; k < 3; k += 1) {
      const angle = 0.5 + (k * Math.PI * 2) / 3;
      const point = (r: number, y: number): Vec3 => [Math.cos(angle) * r, y, Math.sin(angle) * r];
      b.tube([point(hole, hub), point(reach * 0.5, hub + 0.0008), point(reach, hub)], 0.0013, { segments: 5, caps: false });
    }
    b.tube(Array.from({ length: 30 }, (_, i): Vec3 => [Math.cos((i / 15) * Math.PI) * reach, hub, Math.sin((i / 15) * Math.PI) * reach]), 0.0012, { segments: 4, closed: true });
    turn(b, [[hole - 0.0006, hub - 0.0012], [hole + 0.0032, hub - 0.0012], [hole + 0.0032, hub + 0.0012], [hole - 0.0006, hub + 0.0012]], { segments: 14 });
  });
}

export function buildSconce(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture } = placed;
  orient(group, fixture.position, new Vector3(0, -1, 0), new Vector3(...fixture.normal).normalize());
  const shade: Shade = { top: 0.062, bottom: 0.07, height: 0.2, bulb: 0.004 };
  const [y, z] = [0.02, 0.11];
  const arm = -0.108;
  const body = shape("sconce", [], (b) => {
    b.slab(roundedBar(0.06, 0.26, 0.005), 0.0025, 0.0125, { bevel: 0.0014 });
    b.slab(roundedBar(0.054, 0.254, 0.004), 0.0002, 0.0025);
    for (const side of [1, -1]) screw(b, [0, side * 0.112 + 0.004, 0.0125], "z", 1, 0.0026, 0.0009);
    // The arm comes out under the shade and carries it from below.
    const boss = b.placed({ origin: [0, arm + 0.03, 0.0125], x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] });
    turn(boss, [[0.0125, 0], [0.0125, 0.003], [0.0105, 0.005], [0.0068, 0.0066], [0.0058, 0.0105]], { segments: 28 });
    b.tube(roundCorners([[0, arm + 0.03, 0.013], [0, arm + 0.03, 0.042], [0, arm, 0.066], [0, arm, z], [0, -0.052, z]], 0.018, 5), 0.0047, { segments: 14, caps: false });
    const knuckle = b.placed({ origin: [0, 0, z], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
    turn(knuckle, [[0.0047, -0.09], [0.0085, -0.0885], [0.0098, -0.083], [0.0085, -0.0775], [0.0052, -0.076], [0.0052, -0.071], [0.0165, -0.066], [0.0185, -0.0625], [0.0155, -0.0615], [0.0142, -0.0585], [0.0142, -0.024], [0.0125, -0.022], [0, -0.0218]], { segments: 28 });
  });
  add(group, body, bodyMaterial(fixture.product.finish));
  const top = new Group();
  top.position.set(0, y, z);
  add(top, tapeShape(shade), partMaterial("trimming"));
  add(top, carrierShape(shade, -0.078, 0.0148), partMaterial("steel"));
  const lens = shadeLens(shade);
  top.add(lens);
  group.add(top);
  return { group, lens, lensArea: 2 * Math.PI * 0.066 * 0.2, diffuse: true, hole: null };
}

/** What holds the lamp and its shade above the base: socket, harp, and the knob that keeps the shade in place. */
function harpShape(from: number, socket: number, hub: number) {
  return shape("harp", [from, socket, hub], (b) => {
    turn(b, [[0.0052, from], [0.0052, socket - 0.004], [0.0125, socket - 0.0022], [0.0165, socket + 0.003], [0.0168, socket + 0.02], [0.0158, socket + 0.021], [0.0158, socket + 0.0345], [0.0142, socket + 0.0362], [0, socket + 0.0364]], { segments: 16 });
    const low = socket + 0.002;
    const side = (s: number): Vec3[] => [[s * 0.0155, low, 0], [s * 0.031, low + 0.012, 0], [s * 0.047, low + (hub - low) * 0.32, 0], [s * 0.047, low + (hub - low) * 0.62, 0], [s * 0.03, hub - 0.018, 0], [s * 0.01, hub - 0.0034, 0]];
    b.tube(roundCorners([...side(-1), ...side(1).reverse()], 0.03, 2), 0.0014, { segments: 5 });
    turn(b, [[0.0072, hub - 0.0042], [0.0072, hub - 0.0014], [0.0022, hub - 0.0012]], { segments: 18 });
    turn(b, [[0.0082, hub + 0.0013], [0.0082, hub + 0.0028], [0.0042, hub + 0.0042], [0.0036, hub + 0.0072], [0.0066, hub + 0.0098], [0.0084, hub + 0.0142], [0.0072, hub + 0.0188], [0.0036, hub + 0.0216], [0, hub + 0.0222]], { segments: 12 });
    // Turning the small key switches the lamp.
    const key = b.placed({ origin: [0.0165, socket + 0.0115, 0], x: [0, 0, -1], y: [1, 0, 0], z: [0, -1, 0] });
    turn(key, [[0.0017, 0], [0.0017, 0.011], [0.0052, 0.0114], [0.0056, 0.0125], [0.0056, 0.0165], [0.0049, 0.0176], [0, 0.018]], { segments: 10 });
  });
}

const VASE: Profile = smoothed([[0.056, 0.0075], [0.0705, 0.0165], [0.0885, 0.047], [0.095, 0.087], [0.089, 0.133], [0.0685, 0.18], [0.0415, 0.222], [0.0242, 0.252], [0.0186, 0.2745], [0.0182, 0.284]], 3);

/** Which way the nearest wall most likely is: lamps stand along the walls, and their cords leave on that side. */
function behind([x, , z]: Vec3): [number, number] {
  return Math.abs(z) >= Math.abs(x) ? [0, z > 0 ? 1 : -1] : [x > 0 ? 1 : -1, 0];
}

type Lamp = { bulb: number; shade: Shade };
const LAMPS: Record<"table-lamp" | "floor-lamp", Lamp> = {
  "table-lamp": { bulb: LAMP_HEIGHT["table-lamp"], shade: { top: 0.17 * 0.84, bottom: 0.17, height: 0.22, bulb: 0.004 } },
  "floor-lamp": { bulb: LAMP_HEIGHT["floor-lamp"], shade: { top: 0.2 * 0.84, bottom: 0.2, height: 0.26, bulb: 0.004 } },
};

export function buildLamp(placed: PlacedFixture, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const form = product.option.form === "floor-lamp" ? "floor-lamp" : "table-lamp";
  orient(group, fixture.position, new Vector3(0, -1, 0), new Vector3(0, 0, 1));
  const { bulb, shade } = LAMPS[form];
  const body = bodyMaterial(fixture.product.finish);
  const socket = bulb - 0.072;
  const hub = bulb + shade.height / 2 - 0.0125;
  const [ox, oz] = behind(fixture.position);
  if (form === "table-lamp") {
    add(group, shape("vase", [], (b) => void turn(b, VASE, { segments: 34 })), partMaterial("ceramic"));
    const mounts = shape("table lamp mounts", [], (b) => {
      turn(b, [[0, 0.0006], [0.0625, 0.0006], [0.0642, 0.0018], [0.0642, 0.0062], [0.0628, 0.0076], [0.05, 0.0078]], { segments: 36 });
      turn(b, [[0.0178, 0.2835], [0.0204, 0.2838], [0.021, 0.285], [0.021, 0.2925], [0.0196, 0.2948], [0.0098, 0.2985], [0.0066, 0.3015], [0.0052, 0.3075]], { segments: 22 });
    });
    add(group, mounts, body);
  } else {
    const stand = shape("floor lamp stand", [], (b) => {
      turn(b, [[0, 0.0008], [0.1375, 0.0008], [0.1398, 0.0026], [0.14, 0.0095], [0.1382, 0.0122], [0.1, 0.0142], [0.04, 0.0162], [0.0168, 0.0178], [0.0122, 0.0205], [0.0112, 0.0285], [0.0092, 0.0325], [0.0086, 0.036]], { segments: 52 });
      turn(b, [[0.0086, 0.036], [0.0086, 0.7], [0.0101, 0.7008], [0.0104, 0.7022], [0.0104, 0.7135], [0.0086, 0.7138], [0.0086, 0.7146], [0.0104, 0.715], [0.0104, 0.7262], [0.0101, 0.7276], [0.0086, 0.7284], [0.0086, socket - 0.052], [0.0074, socket - 0.0485], [0.0052, socket - 0.0465]], { segments: 18 });
    });
    add(group, stand, body);
  }
  add(group, harpShape(form === "table-lamp" ? 0.3 : socket - 0.047, socket, hub), body);
  add(group, floorCord(form, ox, oz), partMaterial("cord"));

  const top = new Group();
  top.position.y = bulb;
  add(top, tapeShape(shade), partMaterial("trimming"));
  add(top, carrierShape(shade, hub - bulb, 0.0032), partMaterial("steel"));
  const lens: Mesh<BufferGeometry, MeshBasicMaterial> = shadeLens(shade);
  top.add(lens);
  group.add(top);
  return { group, lens, lensArea: 2 * Math.PI * shade.bottom * 0.92 * shade.height, diffuse: true, hole: null };
}

/**
 * Cord on the floor or the table. Nobody has said where the outlet is: a floor
 * lamp gets one in the floor behind it, and the cord of a table lamp is lost
 * from sight behind the base.
 */
function floorCord(form: "table-lamp" | "floor-lamp", ox: number, oz: number) {
  return shape("lamp cord", [form, ox, oz], (b) => {
    // `out` goes away from the room, `side` along the wall.
    const at = (out: number, side: number, y: number): Vec3 => [ox * out - oz * side, y, oz * out + ox * side];
    const lies = CORD + 0.0004;
    if (form === "table-lamp") {
      b.tube(roundCorners([at(0.0615, 0, 0.0044), at(0.076, 0.001, 0.0038), at(0.089, 0.012, lies), at(0.088, 0.034, lies), at(0.076, 0.052, lies)], 0.014, 4), CORD, { segments: 8 });
      return;
    }
    const path = [at(0.137, 0, 0.0058), at(0.155, 0, 0.0046), at(0.175, 0.004, lies), at(0.215, 0.02, lies), at(0.262, 0.022, lies), at(0.3, 0.004, lies), at(0.335, -0.012, lies), at(0.366, -0.012, 0.006), at(0.378, -0.012, 0.009)];
    b.tube(roundCorners(path, 0.03, 4), CORD, { segments: 7 });
    // Foot switch, and the outlet with its plug.
    const lying = b.placed({ origin: at(0.24, 0.0215, 0), x: [ox, 0, oz], y: [oz, 0, -ox], z: [0, 1, 0] });
    lying.slab(roundedBar(0.052, 0.021, 0.0095), 0.0004, 0.0135, { bevel: 0.0035 });
    turn(b.placed({ origin: at(0.4, -0.012, 0), x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }), [[0, 0.0002], [0.041, 0.0002], [0.043, 0.0008], [0.043, 0.0016], [0.0405, 0.0026], [0.0165, 0.0028], [0.0155, 0.004], [0.0155, 0.0155], [0.0135, 0.0182], [0, 0.0186]], { segments: 24 });
  });
}
