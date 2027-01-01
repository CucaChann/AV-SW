import { describe, expect, it } from "vitest";
import { directLight, type Light, type Vec3 } from "../light/lights";
import { beamTable, buildTable, tubeTable } from "../photometry/distribution";
import { MICRO_MIDDLE, MICRO_SIZE, MICRO_STEP, microPicture } from "../scene/micro";
import { TraceCore, type TraceResult } from "./core";
import { KIND, UNLIT, type TraceLamp } from "./room";
import { box, bvhOf, darkness, floor, lookAt, makeRoom, matt, seen, type Piece } from "./testRoom";
import { LINEAR, traceTexture } from "./textures";
import { averageGloss, GLOSS_SHARE } from "./tracer";

const lamp = (light: Light, more: Partial<TraceLamp> = {}): TraceLamp => ({ light, color: [1, 1, 1], level: 1, radius: 0, lensArea: 0.001, diffuse: false, ...more });

const base = { id: "x", layer: 0 };
const down: Vec3 = [0, -1, 0];
const spot: Light = { ...base, kind: "point", output: 900, position: [0.4, 2.4, 0.2], axis: down, front: [1, 0, 0], table: beamTable({ beamDeg: 40 }) };
const strip: Light = {
  ...base,
  kind: "line",
  output: 1500,
  start: [-1, 2.2, 0.3],
  end: [1.2, 2.2, 0.3],
  axis: [0, -0.8, -0.6],
  // Different along and across the strip.
  table: buildTable((g, c) => (g < Math.PI / 2 ? Math.cos(g) * (1 + 0.6 * Math.cos(c) ** 2) : 0), 36, 180),
};
/** A band that shines down, and a glowing tube bent into a ring that leans. */
const band: Light = { ...base, kind: "ring", output: 1500, center: [0.1, 2, 0.4], halfU: [0.7, 0, 0], halfV: [0, 0, 0.7], axis: down, front: [1, 0, 0], table: buildTable((g, c) => (g < Math.PI / 2 ? Math.cos(g) * (1 + 0.6 * Math.cos(c)) : 0), 36, 180) };
const hoop: Light = { ...band, center: [0.2, 1.6, 0.3], halfU: [0.5, 0, 0], halfV: [0, 0.3, 0.4], axis: [0, -0.8, 0.6], front: null, table: tubeTable() };
const pane: Light = {
  ...base,
  kind: "area",
  output: 9000,
  center: [0, 1.4, -1.9],
  halfU: [0.8, 0, 0],
  halfV: [0, 0.6, 0],
  axis: [0, 0, 1],
  table: buildTable((g) => Math.max(0, Math.cos(g)), 1, 180),
};
/** In a room this narrow it comes in through both walls, and one lets less through. */
const sun: Light = {
  ...base,
  kind: "sun",
  output: 40000,
  axis: [0.36, -0.48, 0.8],
  panes: [
    { center: [-1.5, 0, 0], right: [0, -1], half: [2, 9], glass: 0.5 },
    { center: [0, 0, -2], right: [1, 0], half: [1.5, 9], glass: 0.9 },
  ],
};

/** A shelf over part of the floor, so that some lamps are hidden from some places. */
const shelf: Piece = { corners: [[-1.5, 1, 0.5], [0, 1, 0.5], [0, 1, -0.5], [-1.5, 1, -0.5]], twoSided: true };

describe("direct light in the ray tracer", () => {
  const { room, lux } = makeRoom([{ corners: floor(0, 3) }, shelf]);
  const bvh = bvhOf(room);
  /** Light of a strip, a ring or a window added up in very small pieces. */
  const exact = (light: Light, x: number, z: number) => {
    if (light.kind === "ring") {
      const { center, halfU, halfV, axis, front, table, output } = light;
      const count = 4000;
      let sum = 0;
      for (let i = 0; i < count; i += 1) {
        const [c, s] = [Math.cos((i / count) * 2 * Math.PI), Math.sin((i / count) * 2 * Math.PI)];
        const position = center.map((value, n) => value + halfU[n] * c + halfV[n] * s) as Vec3;
        const along = front ?? (halfU.map((value, n) => (halfV[n] * c - value * s) / 0.5) as Vec3);
        sum += solver({ ...base, kind: "point", output, position, axis, front: along, table }, x, z) / count;
      }
      return sum;
    }
    if (light.kind !== "line" && light.kind !== "area") return solver(light, x, z);
    const steps = light.kind === "line" ? [4000, 1] : [120, 120];
    let sum = 0;
    for (let i = 0; i < steps[0]; i += 1) {
      for (let k = 0; k < steps[1]; k += 1) {
        const u = (i + 0.5) / steps[0];
        const v = ((k + 0.5) / steps[1]) * 2 - 1;
        const from = [0, 1, 2].map((n) => (light.kind === "line" ? light.start[n] + (light.end[n] - light.start[n]) * u : light.center[n] + light.halfU[n] * (u * 2 - 1) + light.halfV[n] * v)) as Vec3;
        const along: Vec3 = light.kind === "line" ? [1, 0, 0] : light.halfU;
        const point: Light = { ...base, kind: "point", output: light.output, position: from, axis: light.axis, front: along, table: light.table };
        sum += solver(point, x, z) / (steps[0] * steps[1]);
      }
    }
    return sum;
  };
  const solver = (light: Light, x: number, z: number) => {
    const out = new Float32Array(1);
    directLight(bvh, { samples: Float32Array.of(x, 0.001, z), normals: Float32Array.of(0, 1, 0) }, light, 0, 1, out);
    return out[0] * light.output;
  };
  const traced = (lights: Light[], x: number, z: number, samples = 2048) =>
    seen(room, { ...darkness, lux, lamps: lights.map((light) => lamp(light)) }, lookAt([x + 0.3, 0.8, z], [x, 0, z]), samples);

  it("gives as many lux as the light solver", () => {
    for (const [name, light] of Object.entries({ spot, strip, band, hoop, pane, sun })) {
      for (const [x, z] of [[0.4, 0.2], [1.1, 0.6], [-0.4, 1.2], [0.9, -0.7]]) {
        const wanted = exact(light, x, z);
        // A wide ring needs more tries to settle where the shelf hides a part of it.
        const hidden = light.kind === "ring" && x < 0.5;
        const { lux: found } = traced([light], x, z, hidden ? 8192 : 2048);
        if (wanted === 0) {
          expect(found).toBe(0);
          continue;
        }
        expect(Math.abs(found / wanted - 1), `${name} at ${x}, ${z}`).toBeLessThan(hidden ? 0.01 : 0.002);
        // The solver itself adds up a strip, ring or window in a few steps, which shows where the shelf hides a part of it.
        if (x > 0.5) expect(Math.abs(solver(light, x, z) / wanted - 1), `${name} at ${x}, ${z}`).toBeLessThan(0.03);
      }
    }
  });

  it("lights the lining of a window right up to the glass, without grain", () => {
    // Left of the window, from the glass into the room, as high as the window.
    const { room: lined, lux: none } = makeRoom([{ corners: [[-0.8, 0.8, -1.5], [-0.8, 0.8, -1.9], [-0.8, 2, -1.9], [-0.8, 2, -1.5]] }]);
    const shine = pane.output / (1.6 * 1.2);
    for (const away of [0.004, 0.02, 0.1, 0.3]) {
      // What a surface at right angles to an even light gets at its edge, added up for the parts above and below.
      const far = Math.hypot(1.6, away);
      const exactly = (shine * (Math.atan(0.6 / away) - (away / far) * Math.atan(0.6 / far))) / Math.PI;
      const view = lookAt([-0.2, 1.4, -1.9 + away], [-0.8, 1.4, -1.9 + away]);
      const { lux: found, noise } = seen(lined, { ...darkness, lux: none, lamps: [lamp(pane)] }, view, 1024);
      expect(Math.abs(found / exactly - 1), `${away} m away`).toBeLessThan(0.01);
      expect(noise / exactly, `grain ${away} m away`).toBeLessThan(0.5);
    }
  });

  it("gives the surface around a built-in lamp none of its light", () => {
    const axis: Vec3 = [-0.6, 0.8, 0];
    const leaning = { ...base, kind: "point" as const, output: 900, position: [1, 0.008, 0.9] as Vec3, axis, front: [0.8, 0.6, 0] as Vec3, table: beamTable({ beamDeg: 60 }) };
    const row: Light = { ...leaning, kind: "line", start: [1, 0.008, 0.7], end: [1, 0.008, 1.1] };
    for (const light of [leaning, row]) {
      expect(traced([light], 0.7, 0.9).lux, light.kind).toBeGreaterThan(5);
      expect(traced([{ ...light, horizon: [0, 1, 0] }], 0.7, 0.9).lux, light.kind).toBe(0);
      const above: Light = { ...light, axis: [-axis[0], -axis[1], 0], ...(light.kind === "line" ? { start: [1, 1.9, 0.7], end: [1, 1.9, 1.1] } : { position: [1, 1.9, 0.9] }) } as Light;
      const facing = traced([above], 1.2, 0.9).lux;
      expect(facing, light.kind).toBeGreaterThan(50);
      // Built into something above, the floor is in front of it; built into the floor, it isn't.
      expect(traced([{ ...above, horizon: [0, -1, 0] }], 1.2, 0.9).lux, light.kind).toBe(facing);
      expect(traced([{ ...above, horizon: [0, 1, 0] }], 1.2, 0.9).lux, light.kind).toBe(0);
    }
  });

  it("adds up many lamps by trying only a few of them", () => {
    const many = Array.from({ length: 24 }, (_, i): Light => ({ ...spot, position: [(i % 6) * 0.5 - 1.2, 2.4, Math.floor(i / 6) * 0.6 - 1], output: 200 + 40 * i }));
    for (const [x, z] of [[0.3, 0.1], [-0.8, 0], [-0.8, 0.9]]) {
      const wanted = [...many, strip].reduce((sum, light) => sum + exact(light, x, z), 0);
      const { lux: found } = traced([...many, strip], x, z, 4096);
      expect(Math.abs(found / wanted - 1), `${x}, ${z}`).toBeLessThan(0.02);
    }
  });

  it("has hardly any noise where nothing is in the way", () => {
    const { lux: found, noise } = traced([spot], 0.4, 0.2);
    expect(noise / found).toBeLessThan(1e-6);
    const line = traced([strip], 1.1, 0.6);
    expect(line.noise / line.lux).toBeLessThan(0.03);
    const ring = traced([band], 1.1, 0.6);
    expect(ring.noise / ring.lux).toBeLessThan(0.03);
  });

  it("softens shadows by the size of the lamp", () => {
    // The edge of the shelf hides exactly half of the lamp here.
    const above: Light = { ...spot, position: [0, 2, 0], table: beamTable({ beamDeg: 120 }) };
    const wide = { ...darkness, lux, lamps: [lamp(above, { radius: 0.1 })] };
    const at = (x: number) => seen(room, wide, lookAt([x + 0.3, 0.8, 0], [x, 0, 0]), 4096).lux;
    const open = at(0.3);
    expect(at(-0.3)).toBe(0);
    expect(at(0) / open).toBeCloseTo(0.5, 1);
    expect(at(0.05) / at(-0.05)).toBeGreaterThan(1.8);
  });

  it("is dimmed and tinted", () => {
    const half = seen(room, { ...darkness, lux, lamps: [lamp(spot, { level: 0.5, color: [1.4, 0.9, 0.5] })] }, lookAt([1.2, 0.8, 0.6], [0.9, 0, 0.6]), 16);
    const full = solver(spot, 0.9, 0.6) / Math.PI;
    expect(half.matt[0] / half.color[0]).toBeCloseTo(full * 0.5 * 1.4, 1);
    expect(half.matt[2] / half.color[2]).toBeCloseTo(full * 0.5 * 0.5, 1);
  });

  it("passes the parts of lamps and window glass, but not a leaf", () => {
    const cover = (kind: number, more: Partial<Piece> = {}) => {
      const other = makeRoom([{ corners: floor(0, 3) }, { corners: floor(1.5, 0.8), kind, ...more }], [
        traceTexture(Uint8Array.from({ length: 64 }, (_, i) => (i % 4 === 3 ? (i < 32 ? 0 : 255) : 128)), 4, 4),
      ]);
      return (z: number) => seen(other.room, { ...darkness, lux: other.lux, lamps: [lamp({ ...spot, position: [0, 2.4, 0] })] }, lookAt([0.3, 0.8, z], [0, 0, z]), 64).lux;
    };
    const free = cover(KIND.fitting, { corners: floor(5, 0.8) })(0.3);
    expect(cover(KIND.fitting)(0.3) / free).toBeCloseTo(1, 3);
    expect(cover(KIND.glass, { glass: "window" })(0.3) / free).toBeCloseTo(1, 2);
    expect(cover(KIND.solid)(0.3)).toBe(0);
    expect(free).toBeGreaterThan(100);
    // The lower half of the picture, on the side with positive z, is empty.
    const leaf = cover(KIND.leaves, { material: { map: 0, cutout: 0.5 }, twoSided: true });
    expect(leaf(0.3) / free).toBeCloseTo(1, 3);
    expect(leaf(-0.3)).toBe(0);
  });

  it("comes through thin fabric, weaker", () => {
    const curtain = makeRoom([{ corners: floor(1, 1), thin: true }]);
    const above = { ...darkness, lux: curtain.lux, lamps: [lamp({ ...spot, position: [0, 2.4, 0] })] };
    const front = seen(curtain.room, above, lookAt([0.3, 1.8, 0], [0, 1, 0]), 16).lux;
    const back = seen(curtain.room, above, lookAt([0.3, 0.2, 0], [0, 1, 0]), 16).lux;
    expect(front).toBeGreaterThan(100);
    expect(back / front).toBeCloseTo(0.45, 6);
  });
});

describe("light from the rest of the room", () => {
  it("is what surrounds the surface, in a room that glows evenly", () => {
    const { room, lux } = makeRoom(box([4, 3, 5], { lux: 80, material: { color: [0.6, 0.5, 0.2] } }));
    for (const target of [[0, 0, 0], [-2, 1.5, 0.5], [-1.9, 0, 2.4]] as Vec3[]) {
      const { matt: light, color } = seen(room, { ...darkness, lux }, lookAt([0.5, 1.6, 0.3], target), 512);
      // Near an edge the light of the other side is worked out anew: no lamps there, only light from around.
      const near = target[0] === -1.9;
      expect(light[0] / color[0] / ((80 * 0.6) / Math.PI)).toBeCloseTo(1, near ? 0 : 4);
      expect(light[2] / color[2]).toBeLessThanOrEqual(((80 * 0.2) / Math.PI) * 1.0001);
    }
  });

  it("darkens where something is close", () => {
    // Under a black shelf half of the sky is hidden: at its edge, exactly half of the light is left.
    const ceiling: Piece = { corners: [[-50, 3, -50], [50, 3, -50], [50, 3, 50], [-50, 3, 50]], lux: 100, material: { color: [1, 1, 1] } };
    const { room, lux } = makeRoom([{ corners: floor(0, 3) }, ceiling, { corners: [[-9, 0.5, -9], [0, 0.5, -9], [0, 0.5, 9], [-9, 0.5, 9]], material: { color: [0, 0, 0] } }]);
    const at = (x: number) => seen(room, { ...darkness, lux }, lookAt([x + 0.4, 0.3, 0], [x, 0, 0]), 4096).lux;
    expect(at(0)).toBeCloseTo(50, 0);
    // Seen from the floor, what a half plane leaves open is (1 + sin of its angle) / 2.
    for (const x of [-1, 0.5, 1.5]) expect(at(x)).toBeCloseTo(50 * (1 + x / Math.hypot(x, 0.5)), 0);
  });

  it("falls through drapery from behind", () => {
    const glow = { lux: 100, material: { color: [1, 1, 1] as Vec3 } };
    const { room, lux } = makeRoom([...box([4, 4, 4], glow), { corners: floor(2, 1.9), thin: true, lux: 0 }]);
    const { lux: found } = seen(room, { ...darkness, lux }, lookAt([0.4, 3, 0], [0, 2, 0]), 2048);
    expect(found).toBeCloseTo(145, 0);
  });
});

describe("reflections", () => {
  const bright: Piece = { corners: [[-3, 0, -3], [3, 0, -3], [3, 6, -3], [-3, 6, -3]], lux: 100 * Math.PI, material: { color: [1, 0.5, 0.25], roughness: 1 } };

  it("in a mirror show the room as if seen directly", () => {
    const { room, lux } = makeRoom([bright, { corners: [[1, 0, 3], [-1, 0, 3], [-1, 3, 3], [1, 3, 3]], glass: "mirror" }]);
    const light = { ...darkness, lux, lamps: [lamp({ ...spot, position: [0, 2.8, -2], axis: [0, -0.6, -0.8] })] };
    const straight = seen(room, light, lookAt([0.3, 1.5, 3.9], [0.3, 1.5, -3]), 256);
    const mirrored = seen(room, light, lookAt([0.3, 1.5, 2.1], [0.3, 1.5, 3]), 256);
    expect(straight.matt[0]).toBeGreaterThan(1);
    for (const k of [0, 1, 2]) expect(mirrored.matt[k] / straight.matt[k]).toBeCloseTo(0.9, 2);
    expect(mirrored.distance).toBeCloseTo(0.9 + 6, 3);
    // Turned around like the picture: the wall seems to face the camera from behind the mirror.
    expect(mirrored.normal[2]).toBeCloseTo(-1, 6);
  });

  it("in glass follow its angle", () => {
    const { room, lux } = makeRoom([bright, { corners: [[2, 0, 3], [-2, 0, 3], [-2, 5, 3], [2, 5, 3]], glass: "window", kind: KIND.glass }]);
    const look = (degrees: number) => {
      const a = (degrees * Math.PI) / 180;
      return seen(room, { ...darkness, lux }, lookAt([0, 2 - Math.sin(a), 3 - Math.cos(a)], [0, 2, 3]), 16).shine[0];
    };
    const wall = 100 * (1 + 0.04);
    for (const degrees of [0, 20, 30]) {
      const f = 0.04 + 0.96 * (1 - Math.cos((degrees * Math.PI) / 180)) ** 5;
      expect(look(degrees)).toBeCloseTo((wall * 2 * f) / (1 + f), 3);
    }
  });

  it("on glossy surfaces give back as much as the live picture does", () => {
    // Inside an evenly bright ball everything is equally bright, so only the share given back counts.
    for (const roughness of [0.1, 0.3, 0.6]) {
      for (const metalness of [0, 1]) {
        const { room, lux } = makeRoom([
          ...box([6, 6, 6], { lux: 100 * Math.PI, material: { color: [1, 1, 1], metalness: 1 } }),
          { corners: floor(1, 0.5), material: { color: [0.9, 0.6, 0.3], metalness, roughness } },
        ]);
        const eye: Vec3 = [Math.sin(0.8), 1 + Math.cos(0.8), 0];
        const { shine } = seen(room, { ...darkness, lux }, lookAt(eye, [0, 1, 0]), 4096);
        averageGloss(roughness, Math.cos(0.8));
        const [a, b] = GLOSS_SHARE;
        [0.9, 0.6, 0.3].forEach((color, k) => {
          const f = metalness ? color : 0.04;
          const single = f * a + b;
          const average = f + (1 - f) / 21;
          const share = single + (single * average * (1 - a - b)) / (1 - (1 - a - b) * average);
          expect(shine[k] / 100, `roughness ${roughness}, metal ${metalness}`).toBeGreaterThan(share * 0.93 - 0.004);
          expect(shine[k] / 100, `roughness ${roughness}, metal ${metalness}`).toBeLessThan(share * 1.07 + 0.004);
        });
      }
    }
  });

  it("show a lamp once: as a highlight or as a picture of its lens", () => {
    // A lamp above a glossy floor, with its lens. Whether light rays or reflected rays find it, the highlight is about as strong.
    const at: Vec3 = [0, 2, 0];
    const total = (roughness: number) => {
      const { room, lux } = makeRoom([
        { corners: floor(0, 4), material: { color: [0, 0, 0], roughness } },
        { corners: [[-0.1, 2.001, -0.1], [0.1, 2.001, -0.1], [0.1, 2.001, 0.1], [-0.1, 2.001, 0.1]], lamp: 0, kind: KIND.fitting },
      ].map((piece) => piece as Piece));
      room.geometry.uvs.fill(1);
      const light = { ...darkness, lux, lamps: [lamp({ ...spot, position: at, table: beamTable({ beamDeg: 120 }) }, { radius: 0.11, lensArea: 0.04 })] };
      // Everything reflected toward one place, over the whole highlight.
      let sum = 0;
      const steps = 30;
      for (let i = 0; i < steps; i += 1) {
        for (let k = 0; k < steps; k += 1) {
          const spotOnFloor: Vec3 = [((i + 0.5) / steps - 0.5) * 1.6, 0, ((k + 0.5) / steps - 0.5) * 1.6];
          sum += seen(room, light, lookAt([0, 2, 0.4], spotOnFloor), 64).shine[1];
        }
      }
      return sum * (1.6 / steps) ** 2;
    };
    const sharp = total(0.05);
    const blurred = total(0.25);
    expect(sharp).toBeGreaterThan(0);
    expect(blurred / sharp).toBeGreaterThan(0.8);
    expect(blurred / sharp).toBeLessThan(1.25);
  }, 60000);
});

describe("what the camera sees", () => {
  it("paints textures the right way round", () => {
    const picture = traceTexture(Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => {
      const [x, y] = [(i >> 2) % 16, i >> 6];
      return i % 4 === 3 ? 255 : i % 4 === 0 ? x * 16 : i % 4 === 1 ? y * 16 : 0;
    }), 16, 16);
    const { room, lux } = makeRoom([{ corners: floor(0, 1), material: { ...matt, color: [1, 1, 1], map: 0 } }], [picture]);
    const { color } = seen(room, { ...darkness, lux }, lookAt([0.5, 1, 0.75], [0.5, 0, 0.75]), 4);
    // Three quarters across, and one eighth up from the edge nearest to the viewer.
    const between = (a: number, b: number) => (LINEAR[a * 16] + LINEAR[b * 16]) / 2;
    const kept = color[0] / between(11, 12);
    expect(kept).toBeGreaterThan(0.9);
    expect(kept).toBeLessThan(1);
    expect(color[1] / kept).toBeCloseTo(between(1, 2), 4);
  });

  it("leans and shades surfaces by their small structure", () => {
    const micro = { kind: "grit", slope: 0.2, rough: 0, tone: 0.3, turns: [1, 1] as [number, number] } as const;
    const plain = makeRoom([{ corners: floor(0, 1) }]);
    const { room, lux } = makeRoom([{ corners: floor(0, 1), material: { micro } }]);
    const picture = microPicture("grit");
    let steepest = 0;
    for (const [px, py] of [[100, 300], [411, 17], [255, 255], [30, 480]]) {
      // The middle of a pixel. The texture's u runs to the right and its v away from the viewer.
      const at: Vec3 = [((px + 0.5) / MICRO_SIZE) * 2 - 1, 0, 1 - ((py + 0.5) / MICRO_SIZE) * 2];
      const view = lookAt([at[0], 1, at[2] + 0.01], at);
      const { normal, color } = seen(room, { ...darkness, lux }, view, 4);
      const [su, sv, , tone] = [0, 1, 2, 3].map((k) => (picture[(py * MICRO_SIZE + px) * 4 + k] - MICRO_MIDDLE) * MICRO_STEP);
      const lean = [-su * 0.2, 1, sv * 0.2];
      const length = Math.hypot(...lean);
      expect(normal).toEqual(lean.map((value) => expect.closeTo(value / length, 2)));
      expect(color[0] / seen(plain.room, { ...darkness, lux }, view, 4).color[0]).toBeCloseTo(1 + 0.3 * tone, 2);
      steepest = Math.max(steepest, Math.abs(su), Math.abs(sv));
    }
    expect(steepest).toBeGreaterThan(0.5);
  });

  it("sharpens a texture from close by, but not in reflections", () => {
    // Ever lighter to the right, and steadily rising away from the viewer.
    const fine = traceTexture(Uint8Array.from({ length: 16 * 16 * 2 }, (_, i) => (i % 2 === 0 ? 120 + ((i >> 1) % 16) : 40 + (i >> 5) * 10)), 16, 16, false, 2);
    const map = traceTexture(new Uint8Array(64).fill(255), 4, 4);
    const material = { map: 0, detail: -1, fine: { texture: 1, tone: 0.5, slope: 2 } };
    const { room, lux } = makeRoom([{ corners: floor(0, 1), material }], [map, fine]);
    const at: Vec3 = [(11.5 / 16) * 2 - 1, 0, 1 - (5.5 / 16) * 2];
    const { normal, color } = seen(room, { ...darkness, lux }, lookAt([at[0], 1, at[2] + 0.01], at), 4);
    const rise = (2 * 10) / 127;
    expect(normal[2] / normal[1]).toBeCloseTo(rise, 2);
    expect(normal[0]).toBeCloseTo(0, 3);
    const plain = makeRoom([{ corners: floor(0, 1), material: { map: 0 } }], [map]);
    expect(color[1] / seen(plain.room, { ...darkness, lux }, lookAt([at[0], 1, at[2] + 0.01], at), 4).color[1]).toBeCloseTo(1 + (0.5 * 3) / 127, 3);
  });

  it("takes other materials without a new room or new light", () => {
    const { room, lux } = makeRoom(box([4, 3, 5], { lux: 80 }));
    const { textures: _, ...rest } = room;
    const core = new TraceCore();
    const look = (): TraceResult => core.handle({ type: "trace", view: lookAt([0, 1.5, 0], [0.4, 0, 0.6]), tile: { x: 0, y: 0, width: 1, height: 1 }, from: 0, to: 64 }).result;
    core.handle({ type: "room", room: { ...rest, textures: [] }, added: [] });
    core.handle({ type: "light", light: { ...darkness, lux } });
    const before = look() as Float32Array;
    const red = [traceTexture(Uint8Array.from({ length: 64 }, (_value, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)), 4, 4)];
    core.handle({ type: "look", materials: room.materials.map((material) => ({ ...material, map: 0 })), textures: [7], added: [[7, red[0]]] });
    const after = look() as Float32Array;
    expect(after[0]).toBeCloseTo(before[0], 3);
    expect(before[1]).toBeGreaterThan(1);
    expect(after[1] / before[1]).toBeLessThan(0.05);
  });

  it("looks through a hidden wall, and at the backs of others not at all", () => {
    const { room, lux } = makeRoom(box([4, 3, 4], { lux: 50 }));
    const view = lookAt([0, 1, 9], [0, 1.2, 0], { backdrop: [7, 7, 7] });
    const { distance } = seen(room, { ...darkness, lux }, view, 4);
    // The wall in front has its back to the camera; the one behind it is 11 metres away.
    expect(distance).toBeCloseTo(11, 1);
    const above = seen(room, { ...darkness, lux }, lookAt([0, 1, 9], [0, 5, 0], { backdrop: [7, 7, 7] }), 4);
    expect(above.shine).toEqual([7, 7, 7]);
  });

  it("sees a lens no brighter than allowed", () => {
    const { room, lux } = makeRoom([{ corners: [[-0.1, 2, -0.1], [0.1, 2, -0.1], [0.1, 2, 0.1], [-0.1, 2, 0.1]], lamp: 0, kind: KIND.fitting }]);
    room.geometry.uvs.fill(1);
    const above = lookAt([0, 0, 0], [0, 2, 0]);
    const light = { ...darkness, lux, lamps: [lamp({ ...spot, position: [0, 2, 0] }, { lensArea: 0.04 })] };
    const real = seen(room, light, above, 1).shine[1];
    if (spot.kind !== "point") throw new Error("spot");
    expect(real).toBeCloseTo((spot.table.cdPerLumen[0] * 900) / 0.04, 0);
    const soft = seen(room, light, { ...above, glowLimit: 500 }, 1).shine[1];
    expect(soft).toBeCloseTo(500 * (1 - Math.exp(-real / 500)), 3);
  });

  it("shows a lamp that is off in the light around it", () => {
    const { room, lux } = makeRoom([{ corners: [[-0.1, 2, -0.1], [0.1, 2, -0.1], [0.1, 2, 0.1], [-0.1, 2, 0.1]], lamp: 0, kind: KIND.fitting }]);
    room.geometry.uvs.fill(1);
    lux.forEach((_, i) => (lux[i] = [200, 100, 50][i % 3]));
    for (const [diffuse, white] of [[false, UNLIT.lens], [true, UNLIT.shade]] as const) {
      const light = { ...darkness, lux, lamps: [lamp({ ...spot, position: [0, 2, 0] }, { lensArea: 0.04, level: 0, diffuse })] };
      const { shine } = seen(room, light, lookAt([0, 0, 0], [0, 2, 0]), 1);
      expect(shine).toEqual([200, 100, 50].map((value) => expect.closeTo((value / Math.PI) * white, 3)));
    }
  });

  it("looks up through the opening of a recessed lamp", () => {
    const ceiling: Piece = { corners: [[-2, 2.4, -2], [2, 2.4, -2], [2, 2.4, 2], [-2, 2.4, 2]], open: true, lux: 100 };
    const cup: Piece = { corners: [[-0.2, 2.5, -0.2], [0.2, 2.5, -0.2], [0.2, 2.5, 0.2], [-0.2, 2.5, 0.2]], kind: KIND.fitting, material: { color: [0.1, 0.1, 0.1] } };
    const opensAt = (hole: number[], [x, z]: [number, number]) => {
      const { room, lux } = makeRoom([ceiling, cup], [], hole);
      const { distance } = seen(room, { ...darkness, lux }, lookAt([x, 0, z], [x, 2.4, z]), 1);
      expect(distance).toBeCloseTo(distance > 2.45 ? 2.5 : 2.4, 3);
      return distance > 2.45;
    };
    expect(opensAt([0, 2.4, 0, 0.05, 0, 0], [0, 0])).toBe(true);
    expect(opensAt([0, 2.4, 0, 0.05, 0, 0], [0.1, 0])).toBe(false);
    // A square one and a long one, turned: the long side runs across the way the lamp faces.
    for (const [turn, long] of [[0, 0.06], [Math.PI / 6, 0], [Math.PI / 6, 0.06], [-2, 0.08]]) {
      const front = [Math.sin(turn), Math.cos(turn)];
      const at = (across: number, ahead: number): [number, number] => [front[1] * across + front[0] * ahead, -front[0] * across + front[1] * ahead];
      const hole = [0, 2.4, 0, -0.05, turn, long];
      for (const side of [1, -1]) {
        expect(opensAt(hole, at(side * (0.046 + long), 0.046))).toBe(true);
        expect(opensAt(hole, at(0.046 + long, side * 0.046))).toBe(true);
        expect(opensAt(hole, at(side * (0.054 + long), 0))).toBe(false);
        expect(opensAt(hole, at(0, side * 0.054))).toBe(false);
      }
    }
  });
});
