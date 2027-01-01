import { describe, expect, it } from "vitest";
import type { Light } from "../light/lights";
import { unitLuminance } from "../photometry/color";
import { beamTable } from "../photometry/distribution";
import { KIND, type TraceLamp, TURNED_AWAY, UNLIT } from "./room";
import { darkness, lookAt, makeRoom, matt, seen, type Piece } from "./testRoom";

/** Shines away from everything that is looked at here. */
const light: Light = { id: "x", layer: 0, kind: "point", output: 900, position: [0, 3, 2], axis: [0, 1, 0], front: [1, 0, 0], table: beamTable({ beamDeg: 40 }) };
const color = unitLuminance([1.5, 1, 0.5]);
const lamp = (level: number): TraceLamp => ({ light, color, level, radius: 0, lensArea: 0.04, diffuse: true });
const luminance = 900 / (Math.PI * 0.04);
const across = (z: number): Piece["corners"] => [[-1, 0, z], [1, 0, z], [1, 2, z], [-1, 2, z]];
const ahead = lookAt([0, 1, 1], [0, 1, 0]);
const wall: Piece = { corners: across(0), lux: 100 };

describe("things that glow in the ray tracer", () => {
  it("adds every tongue of fire to what is behind it, and nothing when it is out", () => {
    const tongue = (z: number): Piece => ({ corners: across(z), lamp: 0, veil: true, twoSided: true, kind: KIND.fitting | KIND.glass, lux: 100 });
    const { room, lux } = makeRoom([wall, tongue(0.2), tongue(0.3)]);
    // The colors of the fire are where other things have their normals.
    for (let i = 4; i < 12; i += 1) room.geometry.normals.set([0.4, 0.2, 0.1], i * 3);
    const bare = seen(makeRoom([wall]).room, { ...darkness, lux: lux.slice(0, 12), lamps: [lamp(1)] }, ahead, 4);
    for (const level of [0, 1]) {
      const { shine, matt: behind, distance } = seen(room, { ...darkness, lux, lamps: [lamp(level)] }, ahead, 4);
      [0.4, 0.2, 0.1].forEach((share, k) => expect(shine[k] - bare.shine[k]).toBeCloseTo(2 * share * color[k] * luminance * level, 1));
      expect(behind).toEqual(bare.matt);
      expect(distance).toBeCloseTo(1, 4);
    }
  });

  it("lights the inside of a lamp by the lamp and by the room", () => {
    const { room, lux } = makeRoom([{ ...wall, lamp: 0, kind: KIND.fitting, twoSided: true }]);
    room.objects[0].material = 0;
    room.materials.push(matt);
    room.geometry.uvs.fill(0.1);
    const plain = seen(makeRoom([wall]).room, { ...darkness, lux, lamps: [] }, ahead, 4);
    const on = seen(room, { ...darkness, lux, lamps: [lamp(1)] }, ahead, 4);
    const off = seen(room, { ...darkness, lux, lamps: [lamp(0)] }, ahead, 4);
    expect(off.shine).toEqual(plain.shine);
    expect(off.color).toEqual(plain.color);
    expect(on.color).toEqual(plain.color);
    expect(on.shine[1] - plain.shine[1]).toBeCloseTo(0.1 * color[1] * luminance, 1);
  });

  it("gives the glow inside a lamp the color of its reflector", () => {
    const gold = [0.6, 0.4, 0.15] as const;
    const inside = (own: readonly number[]) => {
      const { room, lux } = makeRoom([{ ...wall, lamp: 0, kind: KIND.fitting, twoSided: true }]);
      room.objects[0].material = 0;
      room.materials.push({ ...matt, color: [own[0], own[1], own[2]] });
      room.geometry.uvs.fill(0.1);
      const at = (level: number) => seen(room, { ...darkness, lux, lamps: [lamp(level)] }, ahead, 4).shine;
      const [on, off] = [at(1), at(0)];
      return on.map((value, k) => value - off[k]);
    };
    // Gray and white ones pass it on as it is.
    const plain = inside([0.3, 0.3, 0.3]);
    inside([0.9, 0.9, 0.9]).forEach((value, k) => expect(value).toBeCloseTo(plain[k], 1));
    inside(gold).forEach((value, k) => expect(value).toBeCloseTo((plain[k] * gold[k]) / 0.6, 1));
  });

  it("shows an even tone from the front, and from behind what is past it", () => {
    const tone: Piece = { corners: across(0.5), lamp: -2, kind: KIND.fitting, lux: 300 };
    const [a, b, c, d] = tone.corners;
    const look = (pieces: Piece[]) => {
      const { room, lux } = makeRoom(pieces);
      const { distance, shine, matt: light } = seen(room, { ...darkness, lux }, ahead, 4);
      return { distance, shine, light };
    };
    const front = look([wall, tone]);
    expect(front.distance).toBeCloseTo(0.5, 4);
    expect(front.shine[1]).toBeCloseTo((300 / Math.PI) * UNLIT.lens, 2);
    expect(look([wall, { ...tone, corners: [b, a, d, c] }])).toEqual(look([wall]));
  });

  it("dims shades and globes where they turn away", () => {
    const { room, lux } = makeRoom([{ ...wall, lamp: 0, kind: KIND.fitting, twoSided: true }]);
    room.geometry.uvs.fill(1);
    const from = (x: number) => seen(room, { ...darkness, lux, lamps: [lamp(1)] }, lookAt([x, 1, 1], [0, 1, 0]), 1).shine[1];
    const straight = color[1] * luminance + (100 / Math.PI) * UNLIT.shade;
    expect(from(0)).toBeCloseTo(straight, 1);
    expect(from(Math.sqrt(3))).toBeCloseTo(straight * (1 - TURNED_AWAY / 2), 1);
  });
});
