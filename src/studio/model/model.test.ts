import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { extentOf } from "../catalog/bodies";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { chosenVersion, resolveProduct } from "../catalog/resolve";
import { createCatalog } from "../catalog/types";
import { assembleLights, LayerTable } from "../light/assemble";
import { studioReport } from "../report";
import { buildScene } from "../scene/build";
import { ceilingHeightAt, elementFrame, wallLength } from "../scene/frames";
import { getFinish } from "../scene/finishes";
import { getElementDefinition } from "../scene/elements";
import * as edit from "./operations";
import { updateRoom } from "./roomChange";
import { parseStudioDocument, StudioFileError } from "./schema";
import { CHANNEL_LIFT, elementSize, firstDrop, placeFixtureAt, settleFurniture } from "./placement";
import { holderFinder } from "./standing";
import { StudioStore } from "./store";
import { TEMPLATES } from "./templates";
import type { StudioDocument, Vec3 } from "./types";
import { feet, formatAbout, formatArea, formatFeetInches, formatInches, formatLength, inches, parseLength } from "./units";

const catalog = createCatalog(GENERIC_FAMILIES);
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);

describe("starter rooms", () => {
  const cases = TEMPLATES.flatMap((item) => [
    [item.id, "the full catalog", item, studioCatalog()] as const,
    [item.id, "generic lights alone", item, catalog] as const,
  ]);
  it.each(cases)("%s is complete and consistent with %s", (_id, _with, item, catalog) => {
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

  it("have nothing in the air above what it stands on", () => {
    for (const item of TEMPLATES) {
      const document = item.build(catalog);
      const holderOf = holderFinder(document);
      for (const piece of document.elements) {
        const holder = holderOf(piece);
        // Other millwork reaches higher than where things stand on it.
        if (!holder || !["model", "plinth"].includes(holder.kind)) continue;
        const gap = piece.elevation - holder.elevation - elementSize(holder, document.room).height;
        expect(gap, `${piece.name} in the ${item.id}`).toBeLessThan(0.001);
        // A throw and a tray sink into what is soft.
        expect(gap, `${piece.name} in the ${item.id}`).toBeGreaterThan(-0.011);
      }
    }
  });
});

describe("products in starter rooms", () => {
  const full = studioCatalog();
  const lit = TEMPLATES.filter((item) => item.id !== "empty").map((item) => [item.id, item.build(full)] as const);

  it.each(lit)("%s has zones that can dim everything in them", (_id, document) => {
    for (const zone of document.zones) {
      const members = [...document.fixtures, ...document.runs].filter((item) => item.zoneId === zone.id);
      expect(members.length, zone.name).toBeGreaterThan(0);
      for (const { product } of members) {
        const { controls } = full.get(product.familyId)!;
        if (controls.length > 0) expect(controls, `${zone.name}: ${product.familyId}`).toContain(zone.control);
      }
    }
  });

  it.each(lit)("%s passes the studio's own checks", (_id, document) => {
    const { checks } = studioReport(document, buildScene(document), full);
    expect(checks.filter(({ severity, title }) => severity === "problem" || title === "Made for drywall").map((finding) => finding.detail)).toEqual([]);
  });

  it.each(lit)("%s starts from one white and shows colors well", (_id, document) => {
    const versions = [...document.fixtures, ...document.runs]
      .map(({ tag, product }) => ({ tag, cctK: product.cctK, ...chosenVersion(full, product)! }))
      .filter(({ family }) => family.review !== "generic");
    expect(new Set(versions.map(({ cctK }) => cctK)).size).toBe(1);
    for (const { tag, option } of versions) expect(option.cri ?? 90, tag).toBeGreaterThanOrEqual(90);
  });

  it("shows many makers across the rooms", () => {
    const brands = new Set(lit.flatMap(([, { fixtures, runs }]) => [...fixtures, ...runs].map(({ product }) => full.get(product.familyId)!.brand)));
    expect([...brands]).toEqual(
      expect.arrayContaining(["Ketra", "Rania", "Lumaris", "QTL", "DMF", "Lucifer Lighting", "PureEdge Lighting", "Element", "Delta Light"]),
    );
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
    const next = updateRoom(document, { height: 2.6, width: 3, ceiling: { type: "flat" } });
    for (const fixture of next.fixtures) {
      expect(fixture.position[1]).toBeCloseTo(2.6);
      expect(Math.abs(fixture.position[0])).toBeLessThanOrEqual(1.5);
    }
  });

  it("keeps a wall light at its distance from the wall when the room grows", () => {
    const document = template("empty");
    const { product } = template("bath").fixtures[0];
    const hd = document.room.depth / 2;
    const { document: lit } = edit.addFixtures(document, [{ product, mount: "wall", position: [0.5, 1.7, -hd + 0.4], normal: [0, 0, 1] }]);
    const next = updateRoom(lit, { depth: document.room.depth + 1 });
    expect(next.fixtures[0].position[2]).toBeCloseTo(-hd - 0.5 + 0.4);
  });

  it("keeps all of a wall piece on its wall when the room gets smaller", () => {
    const document = template("great-room");
    const next = updateRoom(document, { width: feet(24), depth: feet(20) });
    for (const element of next.elements.filter((item) => item.wall)) {
      const { width } = elementSize(element, next.room);
      const wall = wallLength(next.room, element.wall!);
      expect(Math.abs(element.along) + width / 2, element.name).toBeLessThanOrEqual(wall / 2 + 1e-9);
    }
    const left = next.elements.find((item) => item.id === "shelves-left")!;
    expect(left.along).toBeCloseTo(-(feet(24) - elementSize(left, next.room).width) / 2);
  });

  it("puts a piece that is longer than its wall in the middle, and doesn't shorten it", () => {
    const document = template("kitchen");
    const next = updateRoom(document, { width: feet(14) });
    const [before, after] = [document, next].map((doc) => doc.elements.find((item) => item.id === "kitchen")!);
    expect(after.along).toBeCloseTo(0);
    expect(after.params).toEqual(before.params);
  });

  it("keeps all of a free-standing piece inside, turned as it stands", () => {
    for (const id of ["bath", "bedroom", "great-room", "kitchen"]) {
      const document = template(id);
      const { room, elements } = updateRoom(document, { width: document.room.width * 0.7 });
      for (const element of elements.filter((item) => !item.wall)) {
        const { width, depth } = elementSize(element, room);
        const angle = (element.rotation * Math.PI) / 180;
        const reach = (width * Math.abs(Math.cos(angle)) + depth * Math.abs(Math.sin(angle))) / 2;
        expect(Math.abs(element.x) + reach, `${id}: ${element.name}`).toBeLessThanOrEqual(room.width / 2 + 1e-9);
      }
    }
  });

  it("keeps all of a piece on another wall, with what stands on it", () => {
    const document = template("great-room");
    const { width } = elementSize(document.elements.find((item) => item.id === "shelves-left")!, document.room);
    const moved = edit.moveToWall(document, "shelves-left", "east").elements.find((item) => item.id === "shelves-left")!;
    expect(moved.wall).toBe("east");
    expect(moved.along).toBeCloseTo((width - document.room.depth) / 2);

    const bedroom = template("bedroom");
    const lamps = (doc: StudioDocument) => doc.fixtures.filter((item) => item.mount === "floor").map((item) => item.position);
    const { room } = bedroom;
    const next = lamps(edit.moveToWall(bedroom, "headboard", "south"));
    // The other side of the room: everything on the piece is turned half around.
    lamps(bedroom).forEach(([x, y, z], i) => [-x, y, -z].forEach((value, axis) => expect(next[i][axis]).toBeCloseTo(value)));
    expect(next[0][2]).toBeLessThan(room.depth / 2);
  });

  it("lowers what hangs on a wall with the ceiling", () => {
    const document = template("great-room");
    const art = document.elements.find((item) => item.name === "Art over the fireplace")!;
    const next = updateRoom(document, { height: feet(7.5) }).elements.find((item) => item.id === art.id)!;
    expect(next.elevation).toBeCloseTo(feet(7.5) - elementSize(art, document.room).height);
    expect(updateRoom(document, { height: feet(9) }).elements.find((item) => item.id === art.id)!.elevation).toBe(art.elevation);
  });

  it("moves nothing when the room only gets another color or loses its baseboard", () => {
    const document = template("kitchen");
    const { room } = document;
    const outside = edit.updateElement(document, "kitchen", { along: room.width / 2 });
    for (const next of [updateRoom(outside, { finishes: { ...room.finishes, south: "paint-greige" } }), updateRoom(outside, { baseboard: false, ceiling: { ...room.ceiling } })]) {
      expect(next.elements).toBe(outside.elements);
      expect(next.fixtures).toBe(outside.fixtures);
      expect(next.runs).toBe(outside.runs);
    }
  });

  it("moves what stands on a piece along with it", () => {
    const document = template("bedroom");
    const { width, depth } = document.room;
    const next = updateRoom(document, { width: width + 1, depth: feet(20) });
    const [before, after] = [document, next].map((doc) => doc.fixtures.filter((item) => item.mount === "floor"));
    expect(before).toHaveLength(2);
    after.forEach((lamp, i) => {
      const [x, y, z] = before[i].position;
      expect(lamp.position[0]).toBeCloseTo(x);
      expect(lamp.position[1]).toBeCloseTo(y);
      expect(lamp.position[2]).toBeCloseTo(z - (feet(20) - depth) / 2);
    });
    // The vase goes with the sideboard, which stands against the west wall.
    const [vase, moved] = [document, next].map((doc) => doc.elements.find((item) => item.name === "Vase")!);
    expect(moved.x).toBeCloseTo(vase.x - 0.5);
    expect(moved.z).toBeCloseTo(vase.z);
    expect(moved.elevation).toBeCloseTo(vase.elevation);
  });

  it("moves loose linear light with the ceiling and walls it is on", () => {
    const document = template("empty");
    const { product } = template("great-room").runs[0];
    const { width, height } = document.room;
    let lit = edit.addRun(document, { product, start: [-1, height, 0], end: [2, height, 0], normal: [0, -1, 0] }).document;
    lit = edit.addRun(lit, { product, start: [width / 2, 1, -1], end: [width / 2, 1, 1], normal: [-1, 0, 0] }).document;
    const [above, beside] = updateRoom(lit, { width: width + 1, height: height + 0.3 }).runs;
    expect(above.start).toEqual([-1, height + 0.3, 0]);
    expect(beside.start[0]).toBeCloseTo(width / 2 + 0.5);
    // Too long for a small room: it ends at both walls.
    const [short] = updateRoom(lit, { width: 2 }).runs;
    expect([short.start[0], short.end[0]]).toEqual([-1, 1]);
    // Slides in when it still fits.
    const [slid] = updateRoom(lit, { width: 3.6 }).runs;
    expect(slid.start[0]).toBeCloseTo(-1.2);
    expect(slid.end[0]).toBeCloseTo(1.8);
  });

  it("keeps the channel of a drawn run just under the ceiling, not in it", () => {
    const document = template("empty");
    const { product } = template("great-room").runs[0];
    const y = document.room.height - CHANNEL_LIFT;
    const lit = edit.addRun(document, { product, start: [-1, y, 0], end: [2, y, 0], normal: [0, -1, 0] }).document;
    for (const height of [2.4, 3.6]) {
      const next = updateRoom(lit, { height });
      const [run] = next.runs;
      expect([run.start[1], run.end[1]].map((at) => next.room.height - at)).toEqual([expect.closeTo(CHANNEL_LIFT, 9), expect.closeTo(CHANNEL_LIFT, 9)]);
    }
  });

  it("moves light from a cove to a floating ceiling, and takes it out with the cove", () => {
    const document = template("bedroom");
    const inCeiling = (doc: StudioDocument) => doc.runs.filter((run) => run.slotId?.startsWith("room/"));
    expect(inCeiling(document).length).toBeGreaterThan(0);
    const floating = updateRoom(document, { ceiling: { type: "floating", gap: 0.15, drop: 0.15 } });
    const { slots } = buildScene(floating);
    expect(inCeiling(floating)).toHaveLength(inCeiling(document).length);
    for (const run of inCeiling(floating)) expect(slots.some((slot) => slot.id === run.slotId)).toBe(true);
    const flat = updateRoom(document, { ceiling: { type: "flat" } });
    expect(flat.runs).toHaveLength(document.runs.length - inCeiling(document).length);
  });

  it("leaves a light where its shelf was, not where it was first placed", () => {
    const document = template("great-room");
    const moved = edit.updateElement(document, "shelves-left", { along: -2.5 });
    const { slots } = buildScene(moved);
    const run = moved.runs.find((item) => item.slotId?.startsWith("shelves-left/"))!;
    const slot = slots.find((item) => item.id === run.slotId)!;
    expect(run.start).not.toEqual(slot.start);
    const anchored = edit.anchorRuns(moved, slots);
    expect(anchored.runs.find((item) => item.id === run.id)).toMatchObject({ start: slot.start, end: slot.end, slotId: run.slotId });
    expect(edit.anchorRuns(anchored, slots)).toBe(anchored);
  });

  it("puts a copy beside the original, inside the room and on its ceiling", () => {
    const document = template("great-room");
    const { room } = document;
    const source = document.fixtures.find((fixture) => fixture.mount === "ceiling")!;
    const at = (x: number, z: number) => edit.updateFixture(document, source.id, { position: [x, ceilingHeightAt(room, x, z), z] });
    // Under the dropped border, one step from the raised middle.
    const edge = room.width / 2 - 0.4;
    for (const x of [-edge, edge]) {
      const result = edit.duplicateSelection(at(x, 0), { kind: "fixture", id: source.id });
      const copy = result.document.fixtures[result.document.fixtures.length - 1];
      expect(Math.abs(copy.position[0])).toBeLessThan(room.width / 2);
      expect(copy.position[0]).not.toBeCloseTo(x);
      expect(copy.position[1]).toBeCloseTo(ceilingHeightAt(room, copy.position[0], copy.position[2]));
      expect(result.selection).toEqual({ kind: "fixture", id: copy.id });
    }
    const sideboard = document.elements.find((element) => element.wall === "west")!;
    const pushed = edit.updateElement(document, sideboard.id, { along: room.depth / 2 - 0.3 });
    const { document: next } = edit.duplicateSelection(pushed, { kind: "element", id: sideboard.id });
    expect(Math.abs(next.elements[next.elements.length - 1].along)).toBeLessThan(room.depth / 2);
    // Two feet to the right of this one is the corner, so its copy goes to the left.
    const { elements } = edit.duplicateSelection(document, { kind: "element", id: "shelves-right" }).document;
    const copy = elements[elements.length - 1];
    expect(copy.along + elementSize(copy, room).width / 2).toBeLessThan(room.width / 2);
  });

  it("copies, turns and removes what is on the ceiling, and keeps it there when the room changes", () => {
    const base = template("great-room");
    const { ceiling, width } = base.room;
    if (ceiling.type !== "tray") throw new Error("The great room has a tray ceiling.");
    const step = width / 2 - ceiling.border;
    const blank = { kind: "speaker-ceiling", name: "Speaker", wall: null, ceiling: true, along: 0, rotation: 0, elevation: 0, params: {}, finishes: { plate: "metal-black" } };
    const { document, id } = edit.addElement(base, { ...blank, x: step - 0.62, z: 0.4 });
    const { document: next, selection } = edit.duplicateSelection(document, { kind: "element", id });
    const copy = next.elements.find((element) => element.id === selection?.id)!;
    expect(copy).toMatchObject({ ...blank, z: 0.4 });
    // Two feet on is the step in the ceiling, so the copy stops right before it.
    expect(copy.x + elementSize(copy, base.room).width / 2).toBeCloseTo(step, 9);
    expect(edit.removeSelection(next, selection).elements.map((element) => element.id)).toEqual(document.elements.map((element) => element.id));

    const smaller = updateRoom(document, { width: 5, height: 2.6, ceiling: { type: "flat" } });
    const moved = smaller.elements.find((element) => element.id === id)!;
    expect(moved.x + elementSize(moved, smaller.room).width / 2).toBeCloseTo(2.5, 9);
    expect(elementFrame(smaller.room, moved).origin[1]).toBeCloseTo(2.6, 9);
  });

  it("puts a copy of drawn linear light beside it, and leaves the one on an edge alone", () => {
    const document = template("great-room");
    const { room } = document;
    const [attached] = document.runs;
    const y = room.height - 0.012;
    const drawn = edit.addRun(document, { product: attached.product, start: [-1, y, 0.5], end: [1, y, 0.5], normal: [0, -1, 0], zoneId: document.zones[1].id });
    const source = drawn.document.runs.find((run) => run.id === drawn.id)!;
    const copied = edit.duplicateSelection(drawn.document, { kind: "run", id: source.id });
    const copy = copied.document.runs[copied.document.runs.length - 1];
    expect(copied.selection).toEqual({ kind: "run", id: copy.id });
    expect(copy.id).not.toBe(source.id);
    expect(copy.tag).toBe(`L${document.runs.length + 2}`);
    expect({ ...copy, id: "", tag: "", start: [], end: [] }).toEqual({ ...source, id: "", tag: "", start: [], end: [] });
    // Two feet to the side, so that both can be seen and picked.
    expect(copy.start[0]).toBeCloseTo(-1);
    expect(Math.abs(copy.start[2] - 0.5)).toBeCloseTo(feet(2));
    expect(copy.end[2]).toBeCloseTo(copy.start[2]);
    // Next to a wall it goes to the side that has room.
    for (const side of [-1, 1]) {
      const z = side * (room.depth / 2 - 0.1);
      const close = edit.updateRun(drawn.document, source.id, { start: [-1, y, z], end: [1, y, z] });
      const { runs } = edit.duplicateSelection(close, { kind: "run", id: source.id }).document;
      expect(runs[runs.length - 1].start[2]).toBeCloseTo(z - side * feet(2));
    }
    // An edge takes one light, and its length comes from the millwork.
    const selection = { kind: "run" as const, id: attached.id };
    expect(edit.duplicateSelection(document, selection)).toEqual({ document, selection });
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

  it("gives an IES file to the chosen lights only", () => {
    const document = template("gallery");
    const [first, second] = document.fixtures;
    const next = edit.applyIes(document, [first.id], { name: "a.ies", text: "IESNA:LM-63-2002" });
    expect(next.fixtures[0].product.iesId).toBe(next.ies[0].id);
    expect(next.fixtures[1]).toBe(second);
    expect(edit.pruneIes(next)).toBe(next);
  });
});

describe("a light under a cabinet", () => {
  /** The kitchen with one more downlight, clicked onto the underside of the wall cabinets. */
  function underCabinet() {
    const document = template("kitchen");
    const family = catalog.get("generic-downlight")!;
    const point: Vec3 = [0.889, 1.438, -document.room.depth / 2 + 0.2];
    const { guides: _guides, ...placed } = placeFixtureAt(document, family, family.options[0], edit.defaultChoice(family), { point, normal: [0, -1, 0] })!;
    const added = edit.addFixtures(document, [placed]);
    return { document: added.document, id: added.ids[0], height: placed.position[1] };
  }
  const heightOf = (document: StudioDocument, id: string) => document.fixtures.find((item) => item.id === id)!.position[1];

  it("stays there when the room is painted, gets higher or gets smaller", () => {
    const { document, id, height } = underCabinet();
    const { room } = document;
    expect(height).toBe(1.438);
    for (const patch of [{ finishes: { ...room.finishes, south: "paint-greige" } }, { baseboard: !room.baseboard }, { height: feet(10) }, { depth: feet(16) }]) {
      expect(heightOf(updateRoom(document, patch), id), Object.keys(patch).join()).toBeCloseTo(height, 9);
    }
    // The other lights are on the ceiling and follow it.
    const higher = updateRoom(document, { height: feet(10) });
    for (const item of higher.fixtures) if (item.id !== id) expect(item.position[1], item.tag).toBeCloseTo(feet(10));
    // It never ends up above the ceiling.
    expect(heightOf(updateRoom(document, { height: 1.4 }), id)).toBeCloseTo(1.4);
  });

  it("is copied at the same height", () => {
    const { document, id, height } = underCabinet();
    const copied = edit.duplicateSelection(document, { kind: "fixture", id });
    expect(heightOf(copied.document, copied.selection!.id)).toBe(height);
  });
});

describe("the starting bathroom", () => {
  it("only has lights in the shower whose sheet lists wet places", () => {
    const catalog = studioCatalog();
    const bath = TEMPLATES.find((item) => item.id === "bath")!.build(catalog);
    const shower = bath.zones.find((zone) => zone.name === "Shower")!;
    const lights = [...bath.fixtures.filter((item) => item.zoneId === shower.id), ...bath.runs.filter((run) => run.slotId?.startsWith("niche/"))];
    expect(lights).toHaveLength(2);
    for (const { tag, product } of lights) expect(catalog.get(product.familyId)?.ratings, `${tag} ${product.familyId}`).toContain("wet");
  });
});

describe("swapping a product", () => {
  const kitchen = template("kitchen");
  const [ceilingLight] = kitchen.fixtures.filter((item) => item.mount === "ceiling");
  const choice = (id: string) => edit.defaultChoice(catalog.get(id)!);
  const swap = (document: StudioDocument, id: string, familyId: string) => edit.replaceProduct(document, [id], choice(familyId), catalog);
  const light = (document: StudioDocument, id = ceilingLight.id) => document.fixtures.find((item) => item.id === id)!;

  it("hangs a pendant where a downlight was, and puts a downlight back flush", () => {
    const swapped = swap(kitchen, ceilingLight.id, "generic-pendant-cone");
    // Just like one that was placed there: high enough to walk under.
    const look = resolveProduct(catalog, choice("generic-pendant-cone"));
    const drop = firstDrop(kitchen, ceilingLight.position, look);
    expect(light(swapped)).toMatchObject({ mount: "pendant", drop, position: ceilingLight.position });
    expect(ceilingLight.position[1] - drop - extentOf(look).below).toBeCloseTo(2.1, 1);
    expect(light(swap(swapped, ceilingLight.id, "generic-downlight"))).toMatchObject({ mount: "ceiling", drop: 0 });
  });

  it("keeps the height of a pendant that becomes another pendant", () => {
    const pendant = kitchen.fixtures.find((item) => item.mount === "pendant")!;
    const lower = edit.updateFixture(kitchen, pendant.id, { drop: 1.35 });
    const edge = (document: StudioDocument) => {
      const item = light(document, pendant.id);
      return item.position[1] - item.drop - extentOf(resolveProduct(catalog, item.product)).below;
    };
    const globe = swap(lower, pendant.id, "generic-pendant-globe");
    expect(light(globe, pendant.id)).toMatchObject({ mount: "pendant", position: pendant.position });
    // Its lower edge, which is what one sees from the island, stays where it was.
    expect(edge(globe)).toBeCloseTo(edge(lower), 6);
  });

  it("leaves a light alone when the new product can't be mounted there", () => {
    const lamp = template("great-room").fixtures.find((item) => item.mount === "floor")!;
    const both = { ...kitchen, fixtures: [...kitchen.fixtures, lamp] };
    for (const familyId of ["generic-table-lamp", "generic-floor-lamp", "generic-sconce", "generic-step"]) {
      expect(edit.canReplace(both, ceilingLight, choice(familyId), catalog), familyId).toBe(false);
      // Nothing changed, so there is nothing to undo either.
      expect(swap(kitchen, ceilingLight.id, familyId), familyId).toBe(kitchen);
    }
    expect(edit.canReplace(both, ceilingLight, choice("generic-pendant-globe"), catalog)).toBe(true);
    expect(edit.canReplace(both, lamp, choice("generic-downlight"), catalog)).toBe(false);
    expect(edit.canReplace(both, lamp, choice("generic-table-lamp"), catalog)).toBe(true);
    // Of several lights, those it does fit are swapped.
    const next = edit.replaceProduct(both, [ceilingLight.id, lamp.id], choice("generic-pendant-cone"), catalog);
    expect(light(next).product.familyId).toBe("generic-pendant-cone");
    expect(light(next, lamp.id)).toBe(lamp);
  });

  it("points a wall washer the way its lens expects, whatever stood there before", () => {
    const tilted = edit.updateFixture(kitchen, ceilingLight.id, { product: choice("generic-adjustable"), tilt: 28 });
    const washer = swap(tilted, ceilingLight.id, "generic-wall-washer");
    expect(light(washer).tilt).toBe(0);
    // A spot keeps its aim, as far as the new one tilts.
    expect(light(swap(tilted, ceilingLight.id, "generic-track")).tilt).toBe(28);
    const head = catalog.families.find((family) => family.options.some((option) => option.distribution === "wall-wash" && option.wallWash?.tiltDeg && option.form === "track"));
    if (head) {
      const option = head.options.find((item) => item.wallWash?.tiltDeg)!;
      const aimed = edit.replaceProduct(tilted, [ceilingLight.id], edit.defaultChoice(head, option), catalog);
      expect(light(aimed).tilt).toBe(option.wallWash!.tiltDeg);
      // Aimed by hand after that, it stays so in another finish.
      const byHand = edit.updateFixture(aimed, ceilingLight.id, { tilt: 12 });
      expect(light(edit.replaceProduct(byHand, [ceilingLight.id], (own) => ({ ...own, finish: "Black" }), catalog)).tilt).toBe(12);
    }
  });

  it("can give every light something of its own", () => {
    const [first, second] = kitchen.fixtures.filter((item) => item.product.optionId === ceilingLight.product.optionId);
    const mixed = edit.updateFixture(kitchen, second.id, { product: { ...second.product, cctK: 4000 } });
    const next = edit.replaceProduct(mixed, [first.id, second.id], (own) => ({ ...own, finish: "Black" }), catalog);
    expect(light(next, first.id).product).toEqual({ ...first.product, finish: "Black" });
    expect(light(next, second.id).product).toEqual({ ...second.product, cctK: 4000, finish: "Black" });
  });

  it("still changes the finish of a light that an older version let into the ceiling", () => {
    const product = choice("generic-table-lamp");
    const odd = edit.updateFixture(kitchen, ceilingLight.id, { product });
    const next = edit.replaceProduct(odd, [ceilingLight.id], { ...product, finish: "Black" }, catalog);
    expect(light(next)).toMatchObject({ mount: "ceiling", product: { finish: "Black" } });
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

  it("keeps a loaded IES file, so a light placed after an undo can still use it", () => {
    const store = new StudioStore(template("empty"));
    store.change(rename("A"));
    store.adjust((document) => edit.addIes(document, { name: "a.ies", text: "IESNA:LM-63-2002" }).document);
    const { ies } = store.document;
    store.undo();
    expect(store.document.ies).toEqual(ies);
    store.redo();
    expect(store.document.ies).toEqual(ies);
  });
});

describe("room files", () => {
  it("explains files it can't open", () => {
    expect(() => parseStudioDocument({ hello: 1 })).toThrow(StudioFileError);
    expect(() => parseStudioDocument({ version: 1, hello: 1 })).toThrow("This isn't a Light Studio room.");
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
  it("rounds what is only told to whole inches or centimetres, and limits down", () => {
    expect(formatAbout(inches(50.7), "imperial")).toBe(`4'-3"`);
    expect(formatAbout(inches(50.7), "imperial", true)).toBe(`4'-2"`);
    expect(formatAbout(inches(50), "imperial", true)).toBe(`4'-2"`);
    expect([formatArea(120, "imperial"), formatArea(120, "metric")]).toEqual(["1,292 sq ft", "120.0 m²"]);
    expect(formatAbout(1.287, "metric")).toBe("1.29 m");
    expect(formatAbout(0.918, "metric", true)).toBe("910 mm");
  });

  it("prints fractions of an inch the way a tape measure reads", () => {
    expect(formatInches(20.375)).toBe('20 3/8"');
    expect(formatFeetInches(0.3048 * 8 + 0.0254 * 6.5)).toBe(`8'-6 1/2"`);
    // Rounding up carries into the next foot instead of printing 12 inches.
    expect(formatFeetInches(0.3048 * 9 - 0.00001)).toBe(`9'-0"`);
    expect(formatFeetInches(0.3048 * 17 + 0.0254 * 0.75)).toBe(`17'-0 3/4"`);
    expect(parseLength(`17'-0 3/4"`, "imperial")).toBeCloseTo(0.3048 * 17 + 0.0254 * 0.75, 6);
    expect(formatLength(2.4384, "metric")).toMatch(/2\.44 m|2438 mm/);
  });

  it("reads what people type", () => {
    expect(parseLength("8' 6 1/2\"", "imperial")).toBeCloseTo(feet(8) + 6.5 * 0.0254, 6);
    expect(parseLength("8'6", "imperial")).toBeCloseTo(feet(8.5), 6);
    expect(parseLength("30in", "imperial")).toBeCloseTo(0.762, 6);
    expect(parseLength("2.4m", "imperial")).toBeCloseTo(2.4, 6);
    expect(parseLength("2400mm", "metric")).toBeCloseTo(2.4, 6);
    expect(parseLength("nonsense", "imperial")).toBeNull();
  });
});

describe("new furniture", () => {
  const { room } = TEMPLATES.find((item) => item.id === "empty")!.build(createCatalog(GENERIC_FAMILIES));

  it("turns its back to the closest wall", () => {
    expect(settleFurniture(room, 0, -room.depth / 2 + 1.5, 0.9).rotation).toBe(0);
    expect(settleFurniture(room, room.width / 2 - 1.5, 0, 0.9).rotation).toBe(270);
    expect(settleFurniture(room, 0, room.depth / 2 - 1.5, 0.9).rotation).toBe(180);
    expect(settleFurniture(room, -room.width / 2 + 1.5, 0, 0.9).rotation).toBe(90);
  });

  it("stands against a wall it is dropped next to", () => {
    const { x } = settleFurniture(room, -room.width / 2 + 0.1, 0, 0.5);
    expect(x).toBeCloseTo(-room.width / 2 + 0.27, 6);
  });
});
