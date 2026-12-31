import { describe, expect, it } from "vitest";
import type { Element, Room } from "../../model/types";
import { SceneBuilder } from "../build";
import { getFinish } from "../finishes";
import { ceilingHeightAt, elementFrame } from "../frames";
import { traceTexture } from "../../trace/textures";
import { MICRO_KINDS, MICRO_SIZE, microPicture } from "../micro";
import { DEVICES } from "./devices";
import type { ElementDefinition } from "./builder";

const room: Room = {
  width: 7,
  depth: 5.5,
  height: 2.75,
  ceiling: { type: "tray", border: 1, rise: 0.25, trough: 0.15, lip: 0.06 },
  finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: true,
};

const device = (definition: ElementDefinition, extra: Partial<Element> = {}): Element => ({
  id: "d",
  kind: definition.kind,
  name: definition.label,
  along: 0.4,
  x: 0.3,
  z: -0.2,
  rotation: definition.mount === "ceiling" ? 30 : 0,
  elevation: definition.defaultElevation ?? 0,
  params: {},
  finishes: {},
  ...(definition.mount === "ceiling" ? { wall: null, ceiling: true } : { wall: "east" as const }),
  ...extra,
});

// One for all of them, so that the walls are built only once.
const builder = new SceneBuilder();
const partsOf = (element: Element) => builder.build({ room, elements: [element] }).meshes.filter(({ owner }) => owner.kind === "element");

/** Everything it can be set to: each value of each choice, and both ends of each size. */
function variants({ params }: ElementDefinition): Array<Record<string, number>> {
  const values = params.map(({ key, kind, options, min, max }) => ({
    key,
    all: options ? options.map(({ value }) => value) : kind === "count" ? Array.from({ length: max - min + 1 }, (_, i) => min + i) : [min, max],
  }));
  return values.reduce<Array<Record<string, number>>>((sets, { key, all }) => sets.flatMap((set) => all.map((value) => ({ ...set, [key]: value }))), [{}]);
}

const kinds = DEVICES.map((definition) => [definition.kind, definition] as const);

describe("devices", () => {
  it.each(kinds)("draws a %s inside its size, whatever it is set to", (_kind, definition) => {
    for (const params of variants(definition)) {
      const element = device(definition, { params });
      const { width, height, depth } = definition.size(params, room);
      const { origin, x, y, z } = elementFrame(room, element);
      const low = definition.mount === "ceiling" ? [-width / 2, -height, -depth / 2] : [-width / 2, 0, 0];
      const high = definition.mount === "ceiling" ? [width / 2, 0, depth / 2] : [width / 2, height, depth];
      let past = 0;
      let reach = 0;
      for (const { positions } of partsOf(element)) {
        for (let i = 0; i < positions.length; i += 3) {
          const d = [positions[i] - origin[0], positions[i + 1] - origin[1], positions[i + 2] - origin[2]];
          [x, y, z].forEach((axis, k) => {
            const at = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
            past = Math.max(past, low[k] - at, at - high[k]);
          });
          reach = Math.max(reach, Math.abs(d[0] * x[0] + d[1] * x[1] + d[2] * x[2]));
        }
      }
      expect(past, JSON.stringify(params)).toBeLessThan(1e-5);
      expect(reach, JSON.stringify(params)).toBeCloseTo(width / 2, 3);
    }
  });

  it.each(kinds)("keeps a %s light to calculate", (_kind, definition) => {
    const corners = (params: Record<string, number>) => partsOf(device(definition, { params })).reduce((sum, { positions }) => sum + positions.length / 3, 0);
    expect(corners({})).toBeLessThanOrEqual(definition.kind === "smoke-detector" || definition.mount === "ceiling" ? 700 : 450);
    for (const params of variants(definition)) expect(corners(params), JSON.stringify(params)).toBeLessThanOrEqual(1500);
    expect(partsOf(device(definition)).length).toBeLessThanOrEqual(8);
  });

  it.each(kinds)("puts a %s within reach of what holds it", (_kind, definition) => {
    // Touching, or it would float; and never behind the surface.
    const element = device(definition);
    const { origin, y, z } = elementFrame(room, element);
    const out = definition.mount === "ceiling" ? y.map((value) => -value) : z;
    let closest = Infinity;
    for (const { positions } of partsOf(element)) {
      for (let i = 0; i < positions.length; i += 3) {
        closest = Math.min(closest, (positions[i] - origin[0]) * out[0] + (positions[i + 1] - origin[1]) * out[1] + (positions[i + 2] - origin[2]) * out[2]);
      }
    }
    expect(closest).toBeCloseTo(0, 5);
  });

  it("hangs from the ceiling where it is, in a tray too, and is hidden with it", () => {
    for (const definition of DEVICES.filter(({ mount }) => mount === "ceiling")) {
      for (const [x, z] of [[0, 0], [2.9, 0.1]]) {
        const top = Math.max(...partsOf(device(definition, { x, z })).flatMap(({ positions }) => positions.filter((_, i) => i % 3 === 1).reduce((a, b) => Math.max(a, b), 0)));
        expect(top, definition.kind).toBeCloseTo(ceilingHeightAt(room, x, z), 4);
      }
      for (const { hideBehind } of partsOf(device(definition))) expect(hideBehind).toBe("ceiling");
    }
  });

  it("sits in front of a backsplash or a panel when it is moved off the wall", () => {
    for (const definition of DEVICES.filter(({ mount }) => mount === "wall")) {
      expect(definition.params.some(({ key }) => key === "offset"), definition.kind).toBe(true);
      const nearest = (offset: number) => Math.min(...partsOf(device(definition, { params: { offset } })).flatMap(({ positions }) => Array.from(positions.filter((_, i) => i % 3 === 0), (x) => room.width / 2 - x)));
      expect(nearest(0.08) - nearest(0), definition.kind).toBeCloseTo(0.08, 5);
    }
  });

  it("comes in every metal, with a grille that is a little darker", () => {
    const speaker = DEVICES.find(({ kind }) => kind === "speaker-ceiling")!;
    expect(MICRO_KINDS).toContain("holes");
    for (const plate of ["metal-white", "metal-black", "metal-bronze", "metal-brass", "metal-nickel"]) {
      const grille = partsOf(device(speaker, { finishes: { plate } })).find(({ id }) => id.endsWith("/grille"))!;
      const finish = getFinish(grille.finish);
      expect(finish.id).toBe(`${plate}-perforated`);
      expect(finish.reflectance[1]).toBeLessThan(getFinish(plate).reflectance[1]);
      expect(finish.reflectance[1]).toBeGreaterThan(getFinish(plate).reflectance[1] * 0.5);
    }
  });

  it("brushes plates more finely than faucets, in the same metal", () => {
    const keypad = DEVICES.find(({ kind }) => kind === "keypad")!;
    const plateOf = (plate: string) => getFinish(partsOf(device(keypad, { finishes: { plate } })).find(({ id }) => id.endsWith("/plate"))!.finish);
    for (const id of ["metal-bronze", "metal-brass", "metal-nickel"]) {
      const [plate, metal] = [plateOf(id), getFinish(id)];
      expect(plate).toMatchObject({ id: `${id}-fine`, color: metal.color, reflectance: metal.reflectance, roughness: metal.roughness, metalness: 1, uses: [] });
      expect(plate.micro!.slope).toBeLessThan(metal.micro!.slope / 2);
    }
    for (const id of ["metal-white", "metal-black"]) expect(plateOf(id)).toBe(getFinish(id));
  });

  it("shows a grille as one even tone from afar, without bands", () => {
    // The smaller copies of the picture that graphics cards use, down from 512 across.
    const { data, width } = traceTexture(microPicture("holes"), MICRO_SIZE, MICRO_SIZE);
    const uneven = (level: number) => {
      const size = width >> level;
      let start = 0;
      for (let i = 0; i < level; i += 1) start += (width >> i) ** 2 * 4;
      const tones = Array.from({ length: size * size }, (_, i) => data[start + i * 4 + 3]);
      return Math.max(...tones) - Math.min(...tones);
    };
    expect(uneven(1)).toBeGreaterThan(40);
    for (const level of [2, 3, 4, 5]) expect(uneven(level), `copy ${level}`).toBeLessThanOrEqual(3);
  });

  it("writes on the buttons so that it can be read on light and dark plates", () => {
    const keypad = DEVICES.find(({ kind }) => kind === "keypad")!;
    const marks = (plate: string) => getFinish(partsOf(device(keypad, { finishes: { plate } })).find(({ id }) => id.endsWith("/marks"))!.finish).reflectance[1];
    expect(marks("metal-white")).toBeLessThan(getFinish("metal-white").reflectance[1] * 0.4);
    expect(marks("metal-black")).toBeGreaterThan(getFinish("metal-black").reflectance[1] * 4);
  });
});
