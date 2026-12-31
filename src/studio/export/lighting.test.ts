import { describe, expect, it } from "vitest";
import { buildFixture, disposeVisual } from "../engine/fixtureMeshes";
import { activeScene } from "../model/operations";
import type { Vec3 } from "../model/types";
import { lambertTable, linearOpticTable, omniTable, sampleTable } from "../photometry/distribution";
import { glowPeak, hiddenWith, isDiffuse, lensLuminance, normalizedColor, sceneLighting } from "./lighting";
import { shellOf } from "../scene/shell";
import { bareRoom, home, kitInput, withFixture } from "./testRoom";

describe("lighting for other programs", () => {
  it("splits a tint into a color up to 1 and a multiplier", () => {
    const { color, gain } = normalizedColor([1.3, 0.95, 0.6]);
    expect(Math.max(...color)).toBe(1);
    color.forEach((value, i) => expect(value * gain).toBeCloseTo([1.3, 0.95, 0.6][i], 10));
  });

  it("knows plain frosted light from everything that needs a file", () => {
    expect(isDiffuse(lambertTable())).toBe(true);
    expect(isDiffuse(linearOpticTable(120))).toBe(false);
    expect(isDiffuse(omniTable())).toBe(false);
  });

  it("spreads a downlight's lumens over its lens", () => {
    const [placed] = kitInput(withFixture(bareRoom(), "generic-downlight", { lumens: 750 })).plan.fixtures;
    const visual = buildFixture(placed);
    expect(lensLuminance(placed, visual) * Math.PI * visual.lensArea).toBeCloseTo(750, 6);
    disposeVisual(visual.group);
  });

  it("sends half of an up-and-down light's lumens through each of its lenses", () => {
    const [placed] = kitInput(withFixture(bareRoom(), "generic-wall-up-down", { lumens: 700 }, { mount: "wall", position: [0, 1.6, -2], normal: [0, 0, 1] })).plan.fixtures;
    const visual = buildFixture(placed);
    expect(lensLuminance(placed, visual) * Math.PI * visual.lensArea).toBeCloseTo(350, 6);
    disposeVisual(visual.group);
  });

  it("gives a shade only the light that leaves sideways", () => {
    const [lamp] = kitInput(withFixture(bareRoom(), "generic-table-lamp", {}, { mount: "floor", position: [0, 0.6, 0], normal: [0, 1, 0] })).plan.fixtures;
    const { table, lumens } = lamp.product;
    const visual = buildFixture(lamp);
    if (!visual.lens) throw new Error("The lamp has no shade");
    const average = lensLuminance(lamp, visual) / glowPeak(visual.lens);
    // An upright cylinder shows 1 / pi of its side, and that has to add up to the candela sent there.
    expect((average * visual.lensArea) / Math.PI).toBeCloseTo(lumens * sampleTable(table, Math.PI / 2, 0), 6);
    expect(average * Math.PI * visual.lensArea).toBeLessThan(lumens * 0.8);
    disposeVisual(visual.group);
  });

  it("follows the lighting scene and its zones", () => {
    const document = withFixture(bareRoom(0.35), "generic-downlight");
    const { plan } = kitInput(document);
    const layer = sceneLighting(document, plan, activeScene(document)).layer(plan.fixtures[0].layer);
    expect(layer.level).toBeCloseTo(0.35, 6);
    expect(layer.color[0] * 0.2126 + layer.color[1] * 0.7152 + layer.color[2] * 0.0722).toBeCloseTo(1, 4);
    // A layer nobody knows stays dark.
    expect(sceneLighting(document, plan, activeScene(document)).layer(999).level).toBe(0);
  });

  it("hides wall lights with their wall", () => {
    const { room } = bareRoom();
    const on = (normal: [number, number, number], mount: "wall" | "ceiling" | "floor" = "wall") =>
      hiddenWith(kitInput(withFixture(bareRoom(), "generic-downlight", {}, { normal, mount })).plan.fixtures[0], room);
    expect([on([0, 0, 1]), on([0, 0, -1]), on([1, 0, 0]), on([-1, 0, 0])]).toEqual(["north", "south", "west", "east"]);
    expect(on([0, -1, 0], "ceiling")).toBe("ceiling");
    expect(on([0, 1, 0], "floor")).toBeUndefined();

  });

  it("hides them in a home with the wall of the room they are in", () => {
    const document = home();
    const { spaces, faces } = shellOf(document.room);
    // The wall between the living room and the bedroom has a side in each.
    for (const [name, way] of [["Living room", -1], ["Bedroom 1", 1]] as const) {
      const face = spaces.find((space) => space.name === name)!.faces.find(({ normal }) => normal[0] === way)!;
      const position: Vec3 = [face.a[0], 1.7, (face.a[1] + face.b[1]) / 2];
      const [placed] = kitInput(withFixture(document, "generic-sconce", {}, { mount: "wall", position, normal: [way, 0, 0] })).plan.fixtures;
      expect(hiddenWith(placed, document.room)).toBe(face.id);
      expect(faces.has(face.id)).toBe(true);
    }
  });
});
