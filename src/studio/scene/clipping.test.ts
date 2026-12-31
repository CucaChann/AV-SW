import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { TEMPLATES } from "../model/templates";
import type { Element, Vec3 } from "../model/types";
import { findClips, type Clip, type Solid } from "./clipping";
import { MeshBuilder } from "./meshBuilder";
import { solidsOf } from "./testing/solids";

const box = (id: string, min: Vec3, max: Vec3): Solid => {
  const { positions, indices } = new MeshBuilder().box(min, max, { step: 1 }).build();
  return { id, positions, indices };
};

describe("findClips", () => {
  const rug = box("rug", [-1, 0.001, -1], [1, 0.014, 1]);

  it("tells a leg that goes through the rug from one that stands on it", () => {
    expect(findClips([rug, box("leg", [0, 0, 0], [0.05, 0.4, 0.05])])).toMatchObject([{ a: "rug", b: "leg", depth: 0.02 }]);
    expect(findClips([rug, box("leg", [0, 0.014, 0], [0.05, 0.4, 0.05])])).toEqual([]);
  });

  it("accepts things that touch side by side, and finds the ones in each other", () => {
    const shelf = box("shelf", [0, 0, 0], [1, 2, 0.3]);
    expect(findClips([shelf, box("table", [1, 0, 0], [2, 0.7, 0.6])])).toEqual([]);
    const [clip] = findClips([shelf, box("table", [0.9, 0, 0], [2, 0.7, 0.6])]);
    expect(clip.depth).toBeCloseTo(0.16, 6);
  });

  it("leaves out pairs that belong in each other", () => {
    expect(findClips([rug, box("leg", [0, 0, 0], [0.05, 0.4, 0.05])], () => true)).toEqual([]);
  });
});

/** Set into the wall, or built up to it with the baseboard running on behind. */
const OPENINGS = new Set(["door", "window", "passage", "niche"]);
const BUILT_IN = new Set(["fireplace", "bookcase", "kitchen", "headboard", "feature-panel", "closet", "stair"]);
/** Upholstery gives a little under what lies on it. */
const SOFT = new Set(["pouf-boucle", "ottoman-leather"]);
/** A bed is so heavy that its base sinks into a rug. */
const PRESSED = 0.02;

function belongsTogether({ a, b, depth }: Clip, elements: ReadonlyMap<string, Element>) {
  const [one, two] = [elements.get(a), elements.get(b)];
  if (!one || !two) {
    const kind = (one ?? two)?.kind ?? "";
    return OPENINGS.has(kind) || (BUILT_IN.has(kind) && `${a} ${b}`.includes("-baseboard"));
  }
  const pair = [one, two];
  const kinds = pair.map(({ kind }) => kind).sort().join(" ");
  return depth <= PRESSED && (kinds === "bed rug" || (kinds === "model model" && pair.some(({ modelId }) => SOFT.has(modelId ?? ""))));
}

describe("the starter rooms", () => {
  it.each(TEMPLATES)("show nothing that goes through the floor, a rug, a wall or another piece: $id", { timeout: 240_000 }, ({ build }) => {
    const document = build(studioCatalog());
    const elements = new Map(document.elements.map((element) => [element.id, element]));
    const clips = findClips(solidsOf(document), (a, b) => !elements.has(a) && !elements.has(b));
    const name = (id: string) => elements.get(id)?.name ?? id;
    expect(clips.filter((clip) => !belongsTogether(clip, elements)).map(({ a, b, depth }) => `${name(a)} and ${name(b)}: ${(depth * 1000).toFixed(0)} mm`)).toEqual([]);
  });
});
