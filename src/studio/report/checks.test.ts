import { describe, expect, it } from "vitest";
import { extentOf } from "../catalog/bodies";
import { HANGING_BAR } from "../catalog/testing/lines";
import { createCatalog, type LightFamily } from "../catalog/types";
import { startFromPlan } from "../model/fromPlan";
import { addElement, addIes, addRun, defaultChoice } from "../model/operations";
import { updateRoom } from "../model/roomChange";
import type { Element, StudioDocument, Vec3 } from "../model/types";
import { inches } from "../model/units";
import { HOUSES } from "../plan/testing/houses";
import { wallFrame } from "../scene/frames";
import { checks } from "./checks";
import type { Finding } from "./findings";
import { catalog, choose, emptyRoom, KURV, sceneOf, TEST_BAR, TEST_SPOT, TestRoom } from "./testRoom";

const find = (document: StudioDocument, own = catalog) => checks(document, sceneOf(document), own);
/** The findings with one title; most rooms below also hold something else worth a note. */
const titled = (document: StudioDocument, title: string, own = catalog) => find(document, own).filter((finding) => finding.title === title);
const brief = (findings: Finding[]) => findings.map((finding) => [finding.severity, finding.detail]);

const spot = choose("test-spot");
const kurv = choose("qtl-qcap-kurv");
const generic = choose("generic-linear");

/** A room with one zone the test spot can be dimmed on. */
function spots() {
  const room = new TestRoom();
  return { room, zone: room.zone("Art", "0-10v") };
}

function runs() {
  const room = new TestRoom();
  return { room, zone: room.zone("Cove", "phase") };
}

const element = (change: Partial<Element>): Omit<Element, "id"> => ({
  kind: "niche",
  name: "Bar niche",
  wall: "north",
  along: 0,
  x: 0,
  z: 0,
  rotation: 0,
  elevation: 0.9,
  params: {},
  finishes: {},
  ...change,
});

describe("checks", () => {
  it("has nothing to say about an empty room or a finished design", () => {
    expect(find(emptyRoom())).toEqual([]);
    const { room, zone } = spots();
    room.fixture(zone, spot, 0, 0, { tilt: 30 });
    room.fixture(zone, spot, 1, 0);
    room.run(room.zone("Cove", "phase"), kurv, 72);
    expect(find(room.document)).toEqual([]);
  });

  it("puts problems first", () => {
    const { room, zone } = spots();
    room.fixture(zone, choose("generic-downlight"), 0, 0);
    room.fixture(zone, choose("test-spot", { optionId: "bare" }), 1, 0);
    room.fixture(zone, spot, 9, 0);
    expect(find(room.document).map((finding) => finding.severity)).toEqual(["problem", "check", "check", "info"]);
  });
});

describe("checks on the data behind a light", () => {
  it("points out products, options and files that are gone", () => {
    const { room, zone } = spots();
    const added = addIes(room.document, { name: "broken.ies", text: "not an IES file" });
    room.document = added.document;
    room.fixture(zone, { familyId: "gone", optionId: "x", cctK: 3000, finish: "" }, 0, 0);
    room.fixture(zone, choose("test-spot", { optionId: "gone-too" }), 1, 0);
    room.fixture(zone, choose("test-spot", { iesId: added.id }), 2, 0);
    expect(brief(find(room.document))).toEqual([
      ["problem", "D1: this version's catalog doesn't have the product any more. Pick another one."],
      ["check", "D2: the chosen Test brand Test spot option is gone, so 20° is used. Pick one again."],
      ["check", "D3: the catalog's numbers are used instead. Load the file again."],
    ]);
  });

  it("points out missing lumens and watts", () => {
    const { room, zone } = spots();
    room.fixture(zone, choose("test-spot", { optionId: "bare" }), 0, 0);
    // Another version of the same product is the same question for the maker.
    room.fixture(zone, choose("test-spot", { optionId: "bare", finish: "Black" }), 1, 0);
    room.fixture(zone, spot, 2, 0);
    expect(brief(find(room.document))).toEqual([
      ["check", "D1, D2: Test brand Test spot lists no lumens for the chosen option, so no light shows. Load an IES file or ask Test brand."],
      ["check", "D1, D2: Test brand Test spot lists no watts for the chosen option, so the connected load is too low. Ask Test brand."],
    ]);
  });

  it("points out placeholders, and one that was set to no light", () => {
    const { room, zone } = runs();
    const downlight = choose("generic-downlight", { generic: { beamDeg: 40, lumens: 0, watts: 9 } });
    room.fixture(zone, downlight, 0, 0);
    room.fixture(zone, choose("generic-downlight"), 1, 0);
    room.run(zone, generic, 48);
    room.run(room.zone("Fire", "switched"), choose("generic-flame"), 48);
    expect(brief(find(room.document))).toEqual([
      ["check", "D1: set to 0 lumens, so no light shows. Type in a number."],
      ["info", "D1, D2: Downlight stands in for a product still to be picked. Pick it before ordering."],
      ["info", "L1: Linear, diffused stands in for a product still to be picked. Pick it before ordering. It has no power supply until then."],
      ["info", "L2: Fire glow stands in for a product still to be picked. Pick it before ordering."],
    ]);
  });

  it("repeats what the library says nobody should miss before ordering", () => {
    const sheet = { title: "Test sheet", url: "https://example.com/sheet.pdf", locator: "p.6" };
    const abroad = { text: "220-240 V article, not for 120 V", warning: true, citation: sheet };
    const dark = { text: "Not dimmable", warning: true, citation: { ...sheet, locator: "p.7" } };
    const parts = { text: "Order the trim too", citation: sheet };
    const [narrow] = TEST_SPOT.options;
    const own = createCatalog([
      {
        ...TEST_SPOT,
        options: [
          { ...narrow, id: "a", orderingNotes: [parts, abroad] },
          { ...narrow, id: "b", orderingNotes: [abroad, dark] },
          { ...narrow, id: "c", orderingNotes: [parts] },
        ],
      },
      { ...KURV, options: [{ ...KURV.options[0], orderingNotes: [abroad] }] },
    ]);
    const { room, zone } = spots();
    ["a", "b", "a", "c"].forEach((optionId, x) => room.fixture(zone, choose("test-spot", { optionId }), x, 0));
    room.run(zone, kurv, 48);
    const findings = titled(room.document, "Read before ordering", own);
    // Once for each product, however many versions and lights it is about.
    expect(brief(findings)).toEqual([
      ["check", "D1 to D3, Test brand Test spot: 220-240 V article, not for 120 V."],
      ["check", "L1, QTL Q-CAP KURV: 220-240 V article, not for 120 V."],
      ["check", "D2, Test brand Test spot: Not dimmable."],
    ]);
    expect(findings.map(({ citations, unverified }) => [citations.map(({ locator }) => locator), unverified])).toEqual([
      [["p.6"], false],
      [["p.6"], true],
      [["p.7"], false],
    ]);
    expect(new Set(findings.map(({ id }) => id)).size).toBe(3);
  });

  it("finds a color temperature that the version isn't sold in", () => {
    const [narrow] = TEST_SPOT.options;
    const own = createCatalog([
      { ...TEST_SPOT, options: [{ ...narrow, id: "low", unavailableCctK: [2700] }, narrow] },
      { ...TEST_SPOT, id: "warm", colorMode: "warm-dim", cctRange: [1800, 3000], options: [{ ...narrow, unavailableCctK: [2700] }] },
    ]);
    const { room, zone } = spots();
    for (const [optionId, cctK] of [["low", 2700], ["low", 3000], ["narrow", 2700], ["low", 2700]] as const) {
      room.fixture(zone, choose("test-spot", { optionId, cctK }), room.document.fixtures.length, 0);
    }
    // Where it starts to dim comes with the product; the color picked here only tints the preview.
    room.fixture(zone, { ...choose("test-spot", { cctK: 2700 }), familyId: "warm" }, 4, 0);
    expect(brief(titled(room.document, "Color temperature not sold", own))).toEqual([
      ["problem", "D1, D4: the sheet doesn't offer Test brand Test spot in 2700 K in this version. Pick another color temperature or version."],
    ]);
  });

  it("reminds of the power supply that a fixture is sold without", () => {
    const sheet = { title: "Test sheet", url: "https://example.com/sheet.pdf", locator: "p.8" };
    const own = createCatalog([{ ...TEST_SPOT, options: TEST_SPOT.options.map((option) => ({ ...option, supply: { text: "48 V DC power supply for the track", citation: sheet } })) }]);
    const { room, zone } = spots();
    for (let x = 0; x < 6; x += 1) room.fixture(zone, spot, x / 2, 0);
    const [finding, ...rest] = find(room.document, own);
    expect(rest).toEqual([]);
    // 6 x 12.4 W.
    expect(finding).toMatchObject({
      severity: "check",
      title: "Power supply still to choose",
      detail:
        "Art: Test brand Test spot (D1 to D6), 74.4 W. 48 V DC power supply for the track. " +
        "Ask Test brand which model works with 0-10V and how many are needed.",
      target: { kind: "fixture", id: room.document.fixtures[0].id },
      tags: ["D1", "D2", "D3", "D4", "D5", "D6"],
      citations: [sheet],
    });
    room.fixture(zone, choose("test-spot", { optionId: "bare" }), 4, 0);
    expect(titled(room.document, "Power supply still to choose", own)[0].detail).toContain("Art: Test brand Test spot (D1 to D7), watts not known. 48 V DC");
  });

  it("compares the control type with what the product lists", () => {
    const { room, zone } = runs();
    room.fixture(zone, spot, 0, 0);
    expect(brief(find(room.document))).toEqual([
      ["problem", "Cove is set to phase dimming. Test brand Test spot (D1) lists 0-10V. Change the zone's control or the product."],
    ]);
    // On/off is often possible without being listed, and a placeholder's list is only typical.
    const switched = spots();
    switched.room.fixture(switched.room.zone("Closet", "switched"), spot, 0, 0);
    switched.room.fixture(switched.room.zone("Suite", "lutron-ketra"), choose("generic-downlight"), 1, 0);
    expect(titled(switched.room.document, "Control type doesn't match").map((finding) => finding.severity)).toEqual(["check", "check"]);
    // A product without any listed control proves nothing.
    const silent: LightFamily = { ...KURV, controls: [] };
    const quiet = runs();
    quiet.room.run(quiet.room.zone("Bar", "dali"), kurv, 48);
    expect(titled(quiet.room.document, "Control type doesn't match", createCatalog([silent]))).toEqual([]);
  });

  it("tells versions apart that take different control types", () => {
    const [narrow] = TEST_SPOT.options;
    const own = createCatalog([
      { ...TEST_SPOT, options: [narrow, { ...narrow, id: "article", controls: ["dali"] }] },
      { ...TEST_SPOT, id: "test-spot:warm-dim", libraryId: "test-spot", colorMode: "warm-dim" },
    ]);
    const { room } = spots();
    const hall = room.zone("Hall", "phase");
    room.fixture(hall, spot, 0, 0);
    room.fixture(hall, choose("test-spot", { optionId: "article" }), 1, 0);
    // Another light source of the same product with the same dimming doesn't need a line of its own.
    room.fixture(hall, { ...spot, familyId: "test-spot:warm-dim" }, 2, 0);
    const findings = find(room.document, own);
    expect(brief(findings)).toEqual([
      ["problem", "Hall is set to phase dimming. Test brand Test spot (D1, D3) lists 0-10V. Change the zone's control or the product."],
      ["problem", "Hall is set to phase dimming. Test brand Test spot (D2) lists DALI. Change the zone's control or the product."],
    ]);
    expect(new Set(findings.map(({ id }) => id)).size).toBe(2);
  });

  it("points out lights that aren't on a zone", () => {
    const { room } = spots();
    room.fixture("deleted-zone", spot, 0, 0);
    room.fixture("deleted-zone", spot, 1, 0);
    expect(brief(find(room.document))).toEqual([["check", "D1, D2: nothing dims or switches them. Pick a zone."]]);
  });
});

describe("checks on aim and position", () => {
  it("compares tilt with the product's limit", () => {
    const { room, zone } = spots();
    // The limit is 30°; aiming tools can land a hair over it.
    room.fixture(zone, spot, 0, 0, { tilt: 30.04 });
    expect(find(room.document)).toEqual([]);
    room.fixture(zone, spot, 1, 0, { tilt: 31 });
    expect(brief(find(room.document))).toEqual([
      ["problem", "D2: tilted 31°. Test brand Test spot tilts 30° at most. Move it closer to what it lights."],
    ]);
    room.fixture(zone, spot, 2, 0, { tilt: 42.56 });
    room.fixture(zone, choose("generic-adjustable"), 3, 0, { tilt: 60 });
    expect(brief(titled(room.document, "Tilted too far"))).toEqual([
      ["problem", "D2, D3: tilted up to 42.6°. Test brand Test spot tilts 30° at most. Move them closer to what they light."],
      ["check", "D4: tilted 60°. Adjustable accent tilts 40° at most. Move it closer to what it lights."],
    ]);
    // No limit recorded, nothing to compare with.
    const free = spots();
    free.room.fixture(free.zone, spot, 0, 0, { tilt: 50 });
    expect(find(free.room.document, createCatalog([{ ...TEST_SPOT, maxTilt: undefined }]))).toEqual([]);
  });

  it("points out a fixed trim that was tilted", () => {
    const fixed: LightFamily = { ...TEST_SPOT, options: [{ ...TEST_SPOT.options[0], form: "downlight" }] };
    const { room, zone } = spots();
    room.fixture(zone, spot, 0, 0, { tilt: 20 });
    room.fixture(zone, spot, 1, 0);
    // The line also comes with a trim that tilts 30°, but this isn't it.
    expect(find(room.document, createCatalog([fixed]))).toMatchObject([
      {
        severity: "problem",
        title: "This version doesn't tilt",
        detail: "D1: tilted 20°. Test brand Test spot doesn't tilt in this version. Pick one that aims, or set the tilt to 0°.",
      },
    ]);
  });

  it("finds lights outside the room", () => {
    const { room, zone } = spots();
    // The room is 10 x 5 m around the middle, so x stops at 5 and z at 2.5.
    room.fixture(zone, spot, 5.5, 0);
    room.fixture(zone, spot, 0, -2.6);
    room.fixture(zone, spot, 5, 2.5);
    room.fixture(zone, spot, 0, 0, { mount: "floor", position: [0, -0.5, 0], normal: [0, 1, 0] });
    room.fixture(zone, spot, 0, 0, { mount: "wall", position: [0, 3, -2.5], normal: [0, 0, 1] });
    room.run(room.zone("Cove"), kurv, 100, { start: [4, 2.6, 0], end: [6.54, 2.6, 0] });
    expect(titled(room.document, "Outside the room")).toMatchObject([
      {
        severity: "problem",
        detail: "D1, D2, D4, D5, L1: past the walls, the floor or the ceiling. Move them back into the room.",
        target: { kind: "fixture", id: room.document.fixtures[0].id },
        tags: ["D1", "D2", "D4", "D5", "L1"],
      },
    ]);
  });

  it("finds ceiling lights left behind by a ceiling that moved", () => {
    const { room, zone } = spots();
    room.fixture(zone, spot, 0, 0);
    room.fixture(zone, spot, 1, 0);
    // 2.7 m to 2.4 m: the lights are 0.3 m = 11 13/16" up in the void.
    const lowered = { ...room.document, room: { ...room.document.room, height: 2.4 } };
    expect(brief(find(lowered))).toEqual([["problem", 'D1, D2: 11 13/16" above the ceiling. Move them back onto the ceiling.']]);
    // 2.7 m to 3 m: they hang in the air, which still gives light.
    const raised = { ...room.document, room: { ...room.document.room, height: 3 } };
    expect(brief(find(raised))).toEqual([["check", 'D1, D2: 11 13/16" below the ceiling. Move them back onto the ceiling.']]);
    const metric = { ...raised, view: { ...raised.view, units: "metric" as const } };
    expect(find(metric)[0].detail).toContain("300 mm below the ceiling");
    // The studio's own way of changing the room takes them along.
    expect(find(updateRoom(room.document, { height: 3 }))).toEqual([]);
  });

  it("accepts every level of a cove or floating ceiling", () => {
    const { room, zone } = spots();
    room.document = { ...room.document, room: { ...room.document.room, ceiling: { type: "tray", border: 0.8, rise: 0.3, trough: 0.15, lip: 0.1 } } };
    // 2.7 m under the border, 3 m in the raised middle.
    room.fixture(zone, spot, 4.8, 0);
    room.fixture(zone, spot, 0, 0, { position: [0, 3, 0] });
    expect(find(room.document)).toEqual([]);
    room.fixture(zone, spot, 1, 0);
    expect(brief(find(room.document))).toEqual([["check", 'D3: 11 13/16" below the ceiling. Move it back onto the ceiling.']]);
  });

  it("doesn't take the slab above a floating panel for the ceiling", () => {
    const { room, zone } = spots();
    room.document = { ...room.document, room: { ...room.document.room, ceiling: { type: "floating", gap: 0.3, drop: 0.3 } } };
    // The panel hangs at 2.7 m; the slab is at 3 m, seen only in the 0.3 m gap along the walls.
    room.fixture(zone, spot, 0, 0);
    room.fixture(zone, spot, 4.8, 0, { position: [4.8, 3, 0] });
    expect(find(room.document)).toEqual([]);
    room.fixture(zone, spot, 1, 0, { position: [1, 3, 0] });
    const hidden = [["problem", 'D3: 11 13/16" above the ceiling. Move it back onto the ceiling.']];
    expect(brief(find(room.document))).toEqual(hidden);
    // The answer can't depend on the order the ceiling was built in.
    const scene = sceneOf(room.document);
    const meshes = scene.meshes.map((mesh) => ({ ...mesh, indices: mesh.indices.slice().reverse() })).reverse();
    expect(brief(checks(room.document, { ...scene, meshes }, catalog))).toEqual(hidden);
  });

  it("goes by the ceiling as it is built in a room too small for its border", () => {
    const { room, zone } = spots();
    // 2 m deep with a 0.8 m border: the raised middle is kept 0.8 m deep, so 0.35 m off centre is still under it.
    room.document = {
      ...room.document,
      room: { ...room.document.room, depth: 2, ceiling: { type: "tray", border: 0.8, rise: 0.3, trough: 0.15, lip: 0.1 } },
    };
    room.fixture(zone, spot, 0, 0.35, { position: [0, 3, 0.35] });
    room.fixture(zone, spot, 1, 0.45);
    expect(find(room.document)).toEqual([]);
    room.fixture(zone, spot, 1, 0.35);
    expect(brief(find(room.document))).toEqual([["check", 'D3: 11 13/16" below the ceiling. Move it back onto the ceiling.']]);
  });

  it("finds wall lights that are off their wall", () => {
    const { room, zone } = spots();
    const wall = (position: Vec3, normal: Vec3) => room.fixture(zone, spot, 0, 0, { mount: "wall", position, normal });
    wall([1, 1.5, -2.5], [0, 0, 1]);
    wall([1, 1.5, -2.5 + inches(4)], [0, 0, 1]);
    wall([-5 + inches(4), 1.5, 0], [1, 0, 0]);
    expect(brief(find(room.document))).toEqual([
      ["check", 'D2: 4" in front of the north wall. Move it back onto the wall.'],
      ["check", 'D3: 4" in front of the west wall. Move it back onto the wall.'],
    ]);
  });

  it("finds wall lights that hang in a window, a door or a passage", () => {
    const { room, zone } = spots();
    const wall = (along: number, height: number) => room.fixture(zone, spot, 0, 0, { mount: "wall", position: [along, height, -2.5], normal: [0, 0, 1] });
    for (const [kind, along] of [["window", -2.5], ["door", 0], ["passage", 2.5]] as const) {
      room.document = addElement(room.document, element({ kind, name: kind, along, elevation: kind === "window" ? 1 : 0 })).document;
      wall(along, 1.8);
    }
    // There is a wall beside them and under the window.
    for (const [along, height] of [[-1.2, 1.8], [1.2, 1.8], [-2.5, 0.5]]) wall(along, height);
    expect(brief(titled(room.document, "Not on the wall"))).toEqual([
      ["check", "D1 to D3: over an opening in the north wall. Move them back onto the wall."],
    ]);
  });

  it("knows the doors of a home from both of their rooms", () => {
    const room = new TestRoom();
    room.document = { ...startFromPlan(HOUSES.bay, { name: "Home", height: 2.9 }), fixtures: [], zones: [] };
    const zone = room.zone("Art", "0-10v");
    const doors = sceneOf(room.document).openings.filter(({ window, depth }) => !window && depth);
    for (const { wall, u0, u1 } of doors) {
      const { origin, z } = wallFrame(room.document.room, wall, (u0 + u1) / 2);
      room.fixture(zone, spot, 0, 0, { mount: "wall", position: [origin[0], 1.5, origin[2]], normal: z });
    }
    expect(doors.length).toBeGreaterThan(3);
    expect(titled(room.document, "Not on the wall").flatMap(({ tags }) => tags)).toHaveLength(doors.length);
  });

  it("leaves lights on millwork alone", () => {
    const { room, zone } = spots();
    const added = addElement(room.document, element({ kind: "bookcase", name: "Bookcase", elevation: 0, params: { width: 2.4, height: 2.2, depth: 0.35 } }));
    room.document = added.document;
    // A puck under a shelf and a picture light on the front edge.
    room.fixture(zone, spot, 0, 0, { position: [0.3, 1.8, -2.35] });
    room.fixture(zone, spot, 0, 0, { mount: "wall", position: [0.3, 2.1, -2.15], normal: [0, 0, 1] });
    expect(find(room.document)).toEqual([]);
    const gone = { ...room.document, elements: [] };
    expect(find(gone).map((finding) => finding.title)).toEqual(["Not on the ceiling", "Not on the wall"]);
  });

  it("knows that a niche goes into the wall", () => {
    const { room, zone } = spots();
    const added = addElement(room.document, element({}));
    room.document = added.document;
    const top = sceneOf(room.document).slots.find((item) => item.id === `${added.id}/top`);
    if (!top) throw new Error("The niche has no top edge");
    // The wall is at z = -2.5 and the top of the niche lies behind it.
    expect(top.start[2]).toBeLessThan(-2.52);
    room.fixture(zone, spot, 0, 0, { position: [0, top.start[1], top.start[2]] });
    expect(find(room.document)).toEqual([]);
    expect(find({ ...room.document, elements: [] }).map((finding) => finding.title)).toEqual(["Outside the room"]);
  });

  it("finds pendants that reach the floor", () => {
    const { room, zone } = spots();
    room.fixture(zone, spot, 0, 0, { mount: "pendant", drop: 2.5 });
    room.fixture(zone, spot, 1, 0, { mount: "pendant", drop: 2.9 });
    expect(brief(find(room.document))).toEqual([["problem", "D2: the drop is longer than the ceiling is high. Shorten it."]]);
  });

  it("finds pendants that hang into what is below them", () => {
    const { room, zone } = spots();
    room.document = addElement(room.document, element({ kind: "island", name: "Island", wall: null, elevation: 0, params: { width: 2.4, depth: 1, styled: 0 } })).document;
    room.fixture(zone, spot, 0, 0, { mount: "pendant", drop: 1.9 });
    room.fixture(zone, spot, 0.5, 0, { mount: "pendant", drop: 1 });
    room.fixture(zone, spot, 3, 0, { mount: "pendant", drop: 1.9 });
    expect(brief(titled(room.document, "Pendant hangs into furniture"))).toEqual([["check", "D1: lower than the top of what is below. Hang it higher."]]);
  });

  it("compares the cable of a pendant with the longest one its maker lists", () => {
    const citation = { title: "Test sheet", url: "https://example.com/sheet.pdf", locator: "p.3" };
    const [option] = TEST_SPOT.options;
    const pendant: LightFamily = { ...TEST_SPOT, id: "test-pendant", name: "Test pendant", options: [{ ...option, form: "pendant-cylinder", hangsOn: "stem", longestDrop: { length: inches(24), text: "Up to 24 in", citation } }] };
    const own = createCatalog([...catalog.families, pendant]);
    const { room, zone } = spots();
    const product = { familyId: pendant.id, optionId: option.id, cctK: 3000, finish: "White" };
    const body = extentOf({ family: pendant, option: pendant.options[0] }).above;
    room.fixture(zone, product, 0, 0, { mount: "pendant", drop: inches(24) + body });
    room.fixture(zone, product, 1, 0, { mount: "pendant", drop: inches(30) + body });
    const [finding, ...rest] = titled(room.document, "Hangs lower than the maker's longest cable", own);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ severity: "check", tags: ["D2"], citations: [citation] });
    expect(finding.detail).toBe("D2: Test brand Test pendant is listed with up to 2'-0\" of stem. Hang it higher, or ask for a longer one.");
  });

  it("finds lines of light on cables that are too long, and ones that hang into furniture", () => {
    const own = createCatalog([...catalog.families, HANGING_BAR]);
    const { room } = runs();
    room.document = addElement(room.document, element({ kind: "island", name: "Island", wall: null, elevation: 0, params: { width: 2.4, depth: 1, styled: 0 } })).document;
    const hang = (y: number, z: number) => {
      room.document = addRun(room.document, { product: defaultChoice(HANGING_BAR), start: [-0.5, y, z], end: [0.5, y, z], normal: [0, -1, 0] }).document;
    };
    hang(1.7, 0);
    hang(0.85, 0);
    hang(1.1, 1.5);
    const into = titled(room.document, "Pendant hangs into furniture", own);
    expect(into).toMatchObject([{ severity: "check", tags: ["L2"] }]);
    const [long, ...rest] = titled(room.document, "Hangs lower than the maker's longest cable", own);
    expect(rest).toEqual([]);
    expect(long).toMatchObject({ severity: "check", tags: ["L2", "L3"], citations: [HANGING_BAR.options[0].longestDrop!.citation] });
    expect(long.detail).toBe("L2, L3: Acme hanging-bar is listed with up to 5'-0\" of cable. Hang them higher, or ask for a longer one.");
  });

  it("finds stems in a length that the maker doesn't list", () => {
    const citation = { title: "Test sheet", url: "https://example.com/sheet.pdf", locator: "p.3" };
    const [option] = TEST_SPOT.options;
    const stems = { lengths: [12, 24, 36].map(inches), text: "12, 24 and 36 in", citation };
    const longestDrop = { length: inches(36), text: "Up to 36 in", citation };
    const pendant: LightFamily = { ...TEST_SPOT, id: "test-pendant", name: "Test pendant", options: [{ ...option, form: "pendant-cylinder", hangsOn: "stem", stems, longestDrop }] };
    const own = createCatalog([...catalog.families, pendant]);
    const { room, zone } = spots();
    const product = { familyId: pendant.id, optionId: option.id, cctK: 3000, finish: "White" };
    const body = extentOf({ family: pendant, option: pendant.options[0] }).above;
    // One as listed, one between two sizes, and one that is too long, which has a finding of its own.
    [24, 30, 40].forEach((length, i) => room.fixture(zone, product, i, 0, { mount: "pendant", drop: inches(length) + body }));
    expect(brief(titled(room.document, "Stem length isn't on the maker's list", own))).toEqual([
      ["check", "D2: Test brand Test pendant comes with stems of 12, 24 and 36 in. Hang it on one of these, or ask for another length."],
    ]);
    expect(titled(room.document, "Hangs lower than the maker's longest cable", own).map(({ tags }) => tags)).toEqual([["D3"]]);
  });

  it("finds lights in the same place as a speaker, a detector or an air slot", () => {
    const title = "Light on a ceiling device";
    const { room, zone } = spots();
    const device = (kind: string, name: string, change: Partial<Element>) =>
      (room.document = addElement(room.document, element({ kind, name, wall: null, ceiling: true, elevation: 0, ...change })).document);
    device("speaker-ceiling", "Speaker", { x: 1 });
    device("speaker-ceiling", "Speaker", { x: 2 });
    device("speaker-ceiling", "Square speaker", { x: 3, params: { shape: 1 } });
    device("air-diffuser", "", { x: -2, rotation: 90 });
    for (const x of [1, 2.05]) room.fixture(zone, spot, x, 0);
    // Beside the round one there is room in the corners, beside the square one there isn't.
    for (const x of [1, 3]) room.fixture(zone, spot, x + 0.12, 0.12);
    room.fixture(zone, spot, -2, 0.5);
    room.fixture(zone, spot, -1.5, 0);
    expect(brief(titled(room.document, title))).toEqual([
      ["problem", "D1, D2: in the same place as Speaker. Move them to one side."],
      ["problem", "D4: in the same place as Square speaker. Move it to one side."],
      ["problem", "D5: in the same place as Linear air diffuser. Move it to one side."],
    ]);
  });

  it("finds fixtures on the same spot", () => {
    const { room, zone } = spots();
    // 5 cm counts, 6 cm doesn't.
    room.fixture(zone, spot, 1, 0);
    room.fixture(zone, spot, 1.05, 0);
    room.fixture(zone, spot, 1.11, 0);
    expect(brief(find(room.document))).toEqual([["check", "D1, D2: on top of each other. Keep one, or move them apart."]]);
    // A row of lights each 5 cm from the next is one group.
    room.fixture(zone, spot, 1.08, 0);
    expect(find(room.document).map((finding) => finding.tags)).toEqual([["D1", "D2", "D3", "D4"]]);
    // Above each other on a wall is fine.
    const wall = spots();
    wall.room.fixture(wall.zone, spot, 0, 0, { mount: "wall", position: [0, 1, -2.5], normal: [0, 0, 1] });
    wall.room.fixture(wall.zone, spot, 0, 0, { mount: "wall", position: [0, 2, -2.5], normal: [0, 0, 1] });
    expect(find(wall.room.document)).toEqual([]);
  });
});

describe("checks on linear light", () => {
  it("compares length with the limits QTL prints", () => {
    const { room, zone } = runs();
    room.run(zone, kurv, 8);
    room.run(zone, kurv, 200);
    room.run(zone, kurv, 383);
    room.run(zone, kurv, 100);
    const findings = find(room.document);
    // 200 / 191 = 1.05, so 2 pieces; 383 / 191 = 2.005, so 3.
    expect(brief(findings)).toEqual([
      ["problem", 'L1: the shortest QTL Q-CAP KURV in this version is 12". Use a longer edge or another product, or ask QTL.'],
      ["check", 'L2: the longest QTL Q-CAP KURV in this version is 191", so the run takes at least 2 pieces. Check where the joints land.'],
      ["check", 'L3: the longest QTL Q-CAP KURV in this version is 191", so the run takes at least 3 pieces. Check where the joints land.'],
    ]);
    expect(findings[0].citations).toMatchObject([{ title: "Q-CAP KURV", locator: "Technical Information > Length" }]);
    expect(findings[0].unverified).toBe(true);
  });

  it("counts the pieces on the order, not the ones the drawing would take", () => {
    const { room, zone } = runs();
    const he = choose("qtl-qcap-kurv", { optionId: "qtl-qcap-kurv-6he-etl" });
    // 191 9/16 in is shortened to one piece of 191 in, so there is no joint to look at.
    room.run(zone, kurv, 191.5625);
    expect(find(room.document)).toEqual([]);
    // The 6.0HE version comes in 2 in steps from 12 in, so its longest piece is 190 in and 382 in takes three.
    room.run(zone, he, 382);
    expect(brief(find(room.document))).toEqual([
      ["check", 'L2: the longest QTL Q-CAP KURV in this version is 191", so the run takes at least 3 pieces. Check where the joints land.'],
    ]);
  });

  it("says so when a product only comes in one length", () => {
    const { room, zone } = spots();
    room.run(zone, choose("test-bar"), 96);
    room.run(zone, choose("test-bar"), 90);
    room.run(zone, choose("test-bar"), 25.04);
    expect(brief(titled(room.document, "Run needs more than one piece"))).toEqual([
      ["check", 'L1, L2: Test brand Test bar comes in pieces of 25 1/16" in this version, so each run takes 3. Check where the joints land.'],
    ]);
  });

  it("points out runs that leave part of their edge dark", () => {
    const { room, zone } = spots();
    // One bar of 25.04 in for 48 in: 22.96 in stays dark. Two of them for 52 in leave 1.92 in, which is as good as it gets.
    room.run(zone, choose("test-bar"), 48);
    room.run(zone, choose("test-bar"), 52);
    const title = "Run is shorter than drawn";
    const [gap] = titled(room.document, title);
    expect(gap).toMatchObject({ severity: "check", tags: ["L1"], unverified: false, citations: [{ title: "Test sheet", locator: "p.2" }] });
    expect(gap.detail).toBe(
      'L1: Test brand Test bar doesn\'t come in the length drawn, so 22 15/16" stays dark. Pick another version or product if that shows.',
    );
    room.run(zone, choose("test-bar"), 40);
    expect(brief(titled(room.document, title))).toEqual([
      ["check", 'L1, L3: Test brand Test bar doesn\'t come in the lengths drawn, so up to 22 15/16" stays dark. Pick another version or product if that shows.'],
    ]);
    // QTL's steps of an inch or two always leave a little.
    const { room: other, zone: cove } = runs();
    other.run(cove, kurv, 72.98);
    expect(titled(other.document, title)).toEqual([]);
  });

  it("keeps versions with different limits apart", () => {
    // SW24 runs up to 228 in at 5 W/ft and up to 384 in at 3 W/ft, so 390 in takes two pieces of either.
    const strip = (wattsPerFt: number) => ({ ...KURV.options[0], id: `${wattsPerFt}`, wattsPerFt, orderCode: undefined });
    const own = createCatalog([{ ...KURV, id: "strip", libraryId: "qtl-sw24", name: "SW24", options: [strip(3), strip(5)] }]);
    const { room, zone } = runs();
    room.run(zone, { ...kurv, familyId: "strip", optionId: "3" }, 390);
    room.run(zone, { ...kurv, familyId: "strip", optionId: "5" }, 390);
    expect(titled(room.document, "Run needs more than one piece", own).map(({ detail }) => detail)).toEqual([
      'L1: the longest QTL SW24 in this version is 384", so the run takes at least 2 pieces. Check where the joints land.',
      'L2: the longest QTL SW24 in this version is 228", so the run takes at least 2 pieces. Check where the joints land.',
    ]);
    // Two sizes of one bar: 10 in is too short for either.
    const [bar] = TEST_BAR.options;
    const sizes = createCatalog([{ ...TEST_BAR, options: [bar, { ...bar, id: "12", pieceLength: inches(12) }] }]);
    const { room: short, zone: shelf } = runs();
    short.run(shelf, choose("test-bar"), 10);
    short.run(shelf, choose("test-bar", { optionId: "12" }), 10);
    expect(titled(short.document, "Run is too short", sizes).map(({ detail }) => detail)).toEqual([
      'L1: the shortest Test brand Test bar in this version is 25 1/16". Use a longer edge or another product, or ask Test brand.',
      'L2: the shortest Test brand Test bar in this version is 12". Use a longer edge or another product, or ask Test brand.',
    ]);
  });

  it("doesn't judge lengths nobody printed a limit for", () => {
    const { room, zone } = runs();
    room.run(zone, generic, 2);
    room.run(zone, generic, 380);
    expect(find(room.document).map((finding) => finding.title)).toEqual(["Placeholder product"]);
  });

  it("notes LED that is shorter than its channel", () => {
    const { room, zone } = runs();
    room.run(zone, kurv, 48, { led: "start", ledLength: inches(36) });
    room.run(zone, kurv, 48, { led: "start", ledLength: inches(36) });
    // Shorter by less than anyone can see.
    room.run(zone, kurv, 48, { led: "start", ledLength: inches(47.99) });
    expect(brief(find(room.document))).toEqual([["info", 'L1, L2: 36" of LED in a 48" channel. The rest stays dark.']]);
  });

  it("names runs without a power supply", () => {
    const room = new TestRoom();
    const bar = room.zone("Bar", "phase");
    room.run(bar, choose("qtl-vers-flush-02"), 240);
    const [finding] = titled(room.document, "Power supply still to choose");
    // 20 ft x 5 W/ft = 100 W, over what one output carries.
    expect(finding).toMatchObject({
      severity: "check",
      detail: "Bar: QTL VERS-FLUSH (02) (L1), 100 W. L1 is more than one supply output can carry. Choose the power supply with QTL.",
      target: { kind: "run", id: room.document.runs[0].id },
      // What an output carries is printed in this guide, and nobody has checked our copy of it.
      unverified: true,
    });
    expect(finding.citations.map(({ title }) => title)).toContain("QZ-PRO-PH/0-10V Master Ordering Guide Set");
    // Without watts there is no supply either.
    const unlisted: LightFamily = { ...KURV, options: [{ ...KURV.options[0], wattsPerFt: undefined }, KURV.options[1]] };
    const silent = runs();
    silent.room.run(silent.zone, kurv, 48);
    expect(find(silent.room.document, createCatalog([unlisted])).map((item) => item.title)).toEqual(["Watts missing", "Power supply still to choose"]);
    // The watts of one run aren't the watts of both.
    silent.room.run(silent.zone, choose("qtl-qcap-kurv", { optionId: "qtl-qcap-kurv-6he-etl" }), 48);
    expect(titled(silent.room.document, "Power supply still to choose", createCatalog([unlisted]))[0].detail).toBe(
      "Cove: QTL Q-CAP KURV (L1, L2), watts not known. No watts are listed for L1, so the supply can't be sized.",
    );
  });

  it("finds runs that lost their edge, share one, or have no length", () => {
    const { room, zone } = runs();
    const added = addElement(room.document, element({}));
    room.document = added.document;
    const slot = sceneOf(room.document).slots.find((item) => item.id === `${added.id}/top`);
    if (!slot) throw new Error("The niche has no top edge");
    room.document = addRun(room.document, { product: kurv, slot, zoneId: zone }).document;
    expect(find(room.document)).toEqual([]);
    room.document = addRun(room.document, { product: kurv, slot, zoneId: zone }).document;
    expect(brief(find(room.document))).toEqual([["check", "L1, L2: all on Bar niche, Niche top. Keep one if that isn't meant."]]);

    const gone = { ...room.document, elements: [] };
    expect(titled(gone, "Edge is gone").map((finding) => finding.detail)).toEqual([
      "L1, L2: mounted on an edge that no longer exists. Put them on another edge or remove them.",
    ]);
    expect(titled(gone, "More than one run on an edge")).toEqual([]);

    const empty = runs();
    empty.room.run(empty.zone, kurv, 0);
    expect(brief(find(empty.room.document))).toEqual([["problem", "L1: start and end are the same point. Draw it again or remove it."]]);
  });

  it("points out a channel for drywall that sits on a piece", () => {
    const { room, zone } = runs();
    const added = addElement(room.document, element({}));
    room.document = added.document;
    const slot = sceneOf(room.document).slots.find((item) => item.id === `${added.id}/top`)!;
    room.document = addRun(room.document, { product: kurv, slot, zoneId: zone }).document;
    // In a ceiling or a wall it is right.
    room.run(zone, kurv, 48);
    const own = createCatalog([{ ...KURV, description: "Plaster-in channel that recesses in drywall." }]);
    expect(brief(titled(room.document, "Made for drywall", own))).toEqual([
      ["check", "L1: QTL Q-CAP KURV is a channel that gets plastered into drywall. Pick another product for wood, stone or glass."],
    ]);
    expect(titled(room.document, "Made for drywall")).toEqual([]);
  });

  it("counts lights without a mark instead of leaving a gap", () => {
    const { room, zone } = spots();
    room.fixture(zone, spot, 6, 0, { tag: "" });
    room.fixture(zone, spot, 7, 0);
    expect(find(room.document)[0].detail).toMatch(/^D1 and 1 unmarked light: past the walls/);
  });

  it("has a name for a zone that was left without one", () => {
    const room = new TestRoom();
    room.fixture(room.zone("", "phase"), spot, 0, 0);
    room.run(room.zone(" ", "dmx"), kurv, 48);
    expect(find(room.document).map((finding) => finding.detail.split(/ is set to |: /)[0])).toEqual(["Unnamed zone", "Unnamed zone", "Unnamed zone"]);
  });
});
