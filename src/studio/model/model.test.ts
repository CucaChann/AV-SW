import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { assembleLights, LayerTable } from "../light/assemble";
import { buildScene } from "../scene/build";
import { ceilingHeightAt } from "../scene/frames";
import { getFinish } from "../scene/finishes";
import { getElementDefinition } from "../scene/elements";
import * as edit from "./operations";
import { parseStudioDocument, StudioFileError } from "./schema";
import { StudioStore } from "./store";
import { TEMPLATES } from "./templates";
import type { StudioDocument } from "./types";
import { formatFeetInches, formatInches, formatLength, parseLength } from "./units";

const catalog = createCatalog(GENERIC_FAMILIES);
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);

describe("starter rooms", () => {
  it.each(TEMPLATES.map((item) => [item.id, item] as const))("%s is complete and consistent", (_id, item) => {
    const document = item.build(catalog);
    // Survives saving and opening unchanged.
    const saved: unknown = JSON.parse(JSON.stringify(document));
    expect(parseStudioDocument(saved)).toEqual(saved);
    const scene = buildScene(document);
    const plan = assembleLights(document, scene, catalog, new LayerTable());

    for (const element of document.elements) {
      if (element.kind !== "model") expect(getElementDefinition(element.kind), element.kind).toBeTruthy();
      for (const id of Object.values(element.finishes)) expect(getFinish(id).id, id).toBe(id);
    }
    for (const id of Object.values(document.room.finishes)) expect(getFinish(id).id).toBe(id);

    const { width, depth } = document.room;
    for (const { fixture, position } of plan.fixtures) {
      expect(Math.abs(position[0]), fixture.tag).toBeLessThanOrEqual(width / 2);
      expect(Math.abs(position[2]), fixture.tag).toBeLessThanOrEqual(depth / 2);
      if (fixture.mount === "ceiling") expect(fixture.position[1]).toBeCloseTo(ceilingHeightAt(document.room, fixture.position[0], fixture.position[2]));
    }
    for (const placed of plan.runs) {
      expect(placed.slot, `${placed.run.tag} ${placed.run.slotId}`).toBeTruthy();
      expect(placed.length).toBeGreaterThan(0.05);
    }
    const zones = new Set(document.zones.map((zone) => zone.id));
    for (const item of [...document.fixtures, ...document.runs]) expect(zones.has(item.zoneId)).toBe(true);
    for (const set of document.scenes) expect(Object.keys(set.zones).sort()).toEqual([...zones].sort());
    const tags = [...document.fixtures, ...document.runs].map((entry) => entry.tag);
    expect(new Set(tags).size).toBe(tags.length);
    expect(document.views!.length).toBeGreaterThan(0);
  });
});

describe("edits", () => {
  it("numbers new fixtures after the highest existing mark", () => {
    const document = template("gallery");
    const { document: next, ids } = edit.addFixtures(document, [
      { product: document.fixtures[0].product, mount: "ceiling", position: [0, 3, 0], normal: [0, -1, 0] },
      { product: document.fixtures[0].product, mount: "ceiling", position: [1, 3, 0], normal: [0, -1, 0] },
    ]);
    const n = document.fixtures.length;
    expect(next.fixtures.filter((item) => ids.includes(item.id)).map((item) => item.tag)).toEqual([`D${n + 1}`, `D${n + 2}`]);
    // The old document is untouched, which undo relies on.
    expect(document.fixtures.length).toBe(n);
  });

  it("removes the linear light on millwork that is deleted", () => {
    const document = template("great-room");
    const before = document.runs.length;
    const mounted = document.runs.filter((run) => run.slotId!.startsWith("shelves-left/")).length;
    expect(mounted).toBeGreaterThan(10);
    const next = edit.removeSelection(document, { kind: "element", id: "shelves-left" });
    expect(next.runs.length).toBe(before - mounted);
    expect(next.elements.some((item) => item.id === "shelves-left")).toBe(false);
  });

  it("keeps fixtures on the ceiling when the room changes", () => {
    const document = template("gallery");
    const next = edit.updateRoom(document, { height: 2.6, width: 3, ceiling: { type: "flat" } }, ceilingHeightAt);
    for (const fixture of next.fixtures) {
      expect(fixture.position[1]).toBeCloseTo(2.6);
      expect(Math.abs(fixture.position[0])).toBeLessThanOrEqual(1.5);
    }
  });

  it("moves fixtures to another zone when theirs is removed, and keeps the last zone", () => {
    const document = template("great-room");
    const [first, second] = document.zones;
    const next = edit.removeZone(document, first.id);
    expect(next.zones.some((zone) => zone.id === first.id)).toBe(false);
    expect([...next.fixtures, ...next.runs].every((item) => item.zoneId !== first.id)).toBe(true);
    expect(next.scenes.every((scene) => !(first.id in scene.zones))).toBe(true);
    const only = { ...document, zones: [second] };
    expect(edit.removeZone(only, second.id)).toBe(only);
  });

  it("stores an IES file once and drops it when unused", () => {
    const document = template("empty");
    const one = edit.addIes(document, { name: "a.ies", text: "IESNA:LM-63-2002" });
    const two = edit.addIes(one.document, { name: "copy of a.ies", text: "IESNA:LM-63-2002" });
    expect(two.id).toBe(one.id);
    expect(two.document.ies.length).toBe(1);
    expect(edit.pruneIes(two.document).ies).toEqual([]);
  });
});

describe("undo", () => {
  const rename = (name: string) => (document: StudioDocument) => ({ ...document, name });

  it("undoes and redoes, and a drag counts once", () => {
    const store = new StudioStore(template("empty"));
    store.change(rename("A"));
    for (const name of ["B1", "B2", "B3"]) store.change(rename(name), { key: "drag" });
    expect(store.getState().interacting).toBe(true);
    store.settle();
    store.change(rename("C1"), { key: "drag" });
    store.settle();
    expect(store.document.name).toBe("C1");
    store.undo();
    expect(store.document.name).toBe("B3");
    store.undo();
    expect(store.document.name).toBe("A");
    store.redo();
    expect(store.document.name).toBe("B3");
    store.change(rename("D"));
    expect(store.getState().canRedo).toBe(false);
  });

  it("keeps the view and drops a selection that no longer exists", () => {
    const store = new StudioStore(template("gallery"));
    const count = store.document.fixtures.length;
    const { product } = store.document.fixtures[0];
    let id = "";
    store.change((document) => {
      const added = edit.addFixtures(document, [{ product, mount: "ceiling", position: [0, 3, 0], normal: [0, -1, 0] }]);
      [id] = added.ids;
      return added.document;
    });
    store.select({ kind: "fixture", id });
    store.adjust((document) => ({ ...document, view: { ...document.view, exposure: 1.5 } }));
    store.undo();
    expect(store.document.fixtures.length).toBe(count);
    expect(store.document.view.exposure).toBe(1.5);
    expect(store.getState().selection).toBeNull();
  });
});

describe("room files", () => {
  it("explains files it can't open", () => {
    expect(() => parseStudioDocument({ hello: 1 })).toThrow(StudioFileError);
    expect(() => parseStudioDocument({ ...template("empty"), version: 2 })).toThrow(/newer version/);
    const broken = template("empty");
    expect(() => parseStudioDocument({ ...broken, room: { ...broken.room, width: Number.NaN } })).toThrow(/room\.width/);
  });

  it("mends references to zones and scenes that are gone", () => {
    const document = template("gallery");
    const damaged = { ...document, activeSceneId: "gone", fixtures: document.fixtures.map((item) => ({ ...item, zoneId: "gone" })) };
    const opened = parseStudioDocument(damaged);
    expect(opened.activeSceneId).toBe(document.scenes[0].id);
    expect(opened.fixtures.every((item) => item.zoneId === document.zones[0].id)).toBe(true);
  });
});

describe("lengths", () => {
  it("prints fractions of an inch the way a tape measure reads", () => {
    expect(formatInches(20.375)).toBe('20 3/8"');
    expect(formatFeetInches(0.3048 * 8 + 0.0254 * 6.5)).toBe(`8'-6 1/2"`);
    // Rounding up carries into the next foot instead of printing 12 inches.
    expect(formatFeetInches(0.3048 * 9 - 0.00001)).toBe(`9'-0"`);
    expect(formatLength(2.4384, "metric")).toMatch(/2\.44 m|2438 mm/);
  });

  it("reads what people type", () => {
    const feet = (value: number) => value * 0.3048;
    expect(parseLength("8' 6 1/2\"", "imperial")).toBeCloseTo(feet(8) + 6.5 * 0.0254, 6);
    expect(parseLength("8'6", "imperial")).toBeCloseTo(feet(8.5), 6);
    expect(parseLength("30in", "imperial")).toBeCloseTo(0.762, 6);
    expect(parseLength("2.4m", "imperial")).toBeCloseTo(2.4, 6);
    expect(parseLength("2400mm", "metric")).toBeCloseTo(2.4, 6);
    expect(parseLength("nonsense", "imperial")).toBeNull();
  });
});
