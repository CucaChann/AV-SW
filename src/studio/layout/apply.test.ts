import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { ceilingReach } from "../catalog/bodies";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { productFor } from "../catalog/roles";
import { HANGING_BAR } from "../catalog/testing/lines";
import { createCatalog, tiltLimit, type LightFamily, type LightOption } from "../catalog/types";
import { addFixtures, addZone, defaultChoice, setZoneInScene } from "../model/operations";
import { gapToDevice } from "../model/placement";
import { TEMPLATES } from "../model/templates";
import type { ControlType, Element, ProductChoice, StudioDocument } from "../model/types";
import { inches } from "../model/units";
import { controlFindings } from "../report/findings";
import { reportInput } from "../report/input";
import { buildScene } from "../scene/build";
import { placeFixture } from "../light/assemble";
import { buildTable } from "../photometry/distribution";
import { chosenVersion, resolveProduct } from "../catalog/resolve";
import { canLightArt, fillCeiling, fitSlots, lightArt, lightEdges, productForJob, washWall } from "./apply";
import { landing } from "./landing";
import { zoneForNew } from "./zoning";

const catalog = studioCatalog();
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);
const pick = (libraryId: string, test: (option: { form: string; beamDeg?: number }) => boolean = () => true) => {
  const family = catalog.families.find((item) => (item.libraryId ?? item.id) === libraryId)!;
  return defaultChoice(family, family.options.find(test) ?? family.options[0]);
};
const zoneName = (document: StudioDocument, id: string) => document.zones.find((zone) => zone.id === id)!.name;

describe("zones for new lights", () => {
  it("names the empty room's first zone after what goes on it", () => {
    const room = template("empty");
    const { document, zoneId } = zoneForNew(room, catalog, pick("dmf-m-series-downlight"));
    expect(document.zones).toHaveLength(room.zones.length);
    expect(zoneName(document, zoneId)).toBe("Downlights");
  });

  it("keeps products that dim differently on separate zones", () => {
    const first = zoneForNew(template("empty"), catalog, pick("lutron-ketra-d2", (option) => option.form === "downlight"));
    const placed = { ...first.document, fixtures: [{ zoneId: first.zoneId, product: pick("lutron-ketra-d2") }] } as unknown as StudioDocument;
    const second = zoneForNew(placed, catalog, pick("lucifer-atomos2-slim-fixed"));
    expect(second.zoneId).not.toBe(first.zoneId);
    const [a, b] = [first.zoneId, second.zoneId].map((id) => second.document.zones.find((zone) => zone.id === id)!);
    expect(a.control).toBe("lutron-ketra");
    expect(b.control).not.toBe("lutron-ketra");
    expect(b.name).toBe("Downlights 2");
  });

  it("keeps a version that dims another way than its line off the line's zone", () => {
    const line: LightFamily = {
      id: "acme", brand: "Acme", manufacturer: "Acme", name: "One", description: "", group: "Recessed", colorMode: "static",
      cctOptions: [3000], controls: ["phase", "dali"], finishes: [], review: "proposed",
      options: [undefined, ["dali"], ["switched"]].map((controls, index) => ({
        id: `v${index}`, label: `Version ${index}`, distribution: "spot", form: "downlight", beamDeg: 40, lumens: 800, watts: 10, controls: controls as ControlType[] | undefined,
      })),
    };
    const small = createCatalog([...GENERIC_FAMILIES, line]);
    const controls: ControlType[] = [];
    let room = template("empty");
    for (const { id } of line.options) {
      const product = { ...defaultChoice(line), optionId: id };
      const { document, zoneId } = zoneForNew(room, small, product);
      controls.push(document.zones.find((zone) => zone.id === zoneId)!.control);
      room = addFixtures(document, [{ product, mount: "ceiling", position: [0, 2.7, 0], normal: [0, -1, 0], zoneId }]).document;
      expect(controlFindings(reportInput(room, buildScene(room), small))).toEqual([]);
    }
    expect(controls).toEqual(["phase", "dali", "switched"]);
    // Moved onto the first zone by hand, the check names what the version takes.
    const moved = { ...room, fixtures: room.fixtures.map((item) => ({ ...item, zoneId: room.fixtures[0].zoneId })) };
    const findings = controlFindings(reportInput(moved, buildScene(moved), small));
    expect(findings.map((item) => item.detail).join()).toMatch(/lists DALI/);
  });

  it("joins a scene no brighter than the scene already is", () => {
    let room = template("great-room");
    const late = room.scenes[room.scenes.length - 1];
    for (const zone of room.zones) room = setZoneInScene(room, late.id, zone.id, { level: 0.1 });
    const { document, id } = addZone(room, "New");
    expect(document.scenes.find((scene) => scene.id === late.id)!.zones[id].level).toBe(0.1);
  });
});

describe("one-step layouts", () => {
  it("washes a wall with an even row", () => {
    const room = template("empty");
    const { document, ids, spacing, setback, how } = washWall(room, catalog, pick("visual-comfort-element-3-wall-wash"), "west");
    expect(ids.length).toBeGreaterThan(2);
    expect(spacing).toBeLessThanOrEqual(setback + 1e-6);
    expect(how).toMatch(/^2'-[\d/ ]+" apart and 3'-0" off the wall$/);
    const row = document.fixtures.filter((item) => ids.includes(item.id));
    expect(new Set(row.map((item) => item.position[0].toFixed(3))).size).toBe(1);
    expect(row.every((item) => item.tilt === 0)).toBe(true);
    expect(new Set(row.map((item) => item.zoneId)).size).toBe(1);
  });

  it("says nothing of a distance between lights when a short wall gets one", () => {
    const room = template("empty");
    const small = { ...room, room: { ...room.room, width: 0.8 } };
    const { ids, how } = washWall(small, catalog, pick("visual-comfort-element-3-wall-wash"), "north");
    expect(ids).toHaveLength(1);
    expect(how).toBe("3'-0\" off the wall");
  });

  it("gives every product its own distance to what is in the ceiling", () => {
    const room = template("empty");
    const middle = (product: ProductChoice) => {
      const { document, ids } = fillCeiling(room, catalog, product);
      return document.fixtures.find(({ id }) => id === ids[0])!.position;
    };
    for (const product of [pick("dmf-m-series-downlight", (option) => (option.beamDeg ?? 0) > 35), pick("generic-pendant-cylinder"), pick("generic-track")]) {
      const [x, , z] = middle(product);
      const detector: Element = { id: "detector", kind: "smoke-detector", name: "Smoke detector", wall: null, ceiling: true, along: 0, x, z, rotation: 0, elevation: 0, params: {}, finishes: {} };
      const { document, ids } = fillCeiling({ ...room, elements: [detector] }, catalog, product);
      const gaps = document.fixtures.filter(({ id }) => ids.includes(id)).map(({ position }) => gapToDevice(document.room, detector, [position[0], position[2]]));
      const reach = ceilingReach(chosenVersion(catalog, product)!);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(reach + 0.05);
      expect(Math.min(...gaps)).toBeLessThan(reach + 0.05 + inches(1));
    }
  });

  it("keeps to the maker's distance, spacing and tilt for a wash", () => {
    const citation = { title: "Wash sheet", url: "https://example.com/wash.pdf", locator: "p. 12" };
    const washer = (id: string, change: Partial<LightOption>): LightFamily => ({
      id, brand: "Acme", manufacturer: "Acme", name: id, description: "", group: "Track and surface", colorMode: "static",
      cctOptions: [3000], maxTilt: 90, controls: ["phase"], finishes: [], review: "proposed",
      options: [{ id: "wash", label: "Wash", distribution: "wall-wash", form: "track", lumens: 700, watts: 9, ...change }],
    });
    const lines = [
      washer("bar", { wallWash: { setback: inches(20), spacing: inches(16), citation } }),
      washer("head", { wallWash: { setback: inches(36), spacing: inches(36), tiltDeg: 15, citation } }),
      washer("fixed", { aims: false, wallWash: { tiltDeg: 15, citation } }),
      washer("plain", {}),
    ];
    const small = createCatalog([...GENERIC_FAMILIES, ...lines]);
    const room = template("empty");
    const washed = Object.fromEntries(lines.map((line) => [line.id, washWall(room, small, defaultChoice(line), "north")]));
    const { width, depth } = room.room;
    const tilts = (id: string) => new Set(washed[id].document.fixtures.map((item) => item.tilt));

    expect(washed.bar.ids).toHaveLength(Math.ceil(width / inches(16) - 1e-6));
    expect(washed.bar.setback).toBeCloseTo(inches(20), 9);
    expect(washed.bar.document.fixtures[0].position[2]).toBeCloseTo(-depth / 2 + inches(20), 6);
    expect(washed.bar.citation).toBe(citation);
    // No tilt printed: the lens throws to the side by itself.
    expect(tilts("bar")).toEqual(new Set([0]));
    expect(tilts("head")).toEqual(new Set([15]));
    // A head that can't tilt stays straight whatever the sheet of its line says.
    expect(tilts("fixed")).toEqual(new Set([0]));
    // Without a layout of its own, the general rule and its source.
    expect(washed.plain.setback).toBeCloseTo(inches(36), 9);
    expect(washed.plain.citation.title).toMatch(/Lucifer/);
  });

  it("aims at every piece of art within what the fixture can tilt", () => {
    const room = { ...template("gallery"), fixtures: [] };
    const art = room.elements.filter((element) => element.kind === "art");
    const { document, ids } = lightArt(room, catalog, pick("lutron-ketra-d3", (option) => option.form === "adjustable"), art);
    expect(ids.length).toBeGreaterThanOrEqual(art.length);
    for (const item of document.fixtures) {
      expect(item.tilt).toBeGreaterThan(5);
      expect(item.tilt).toBeLessThanOrEqual(catalog.get(item.product.familyId)!.maxTilt ?? 30);
    }
  });

  it("says where the lights for art really point", () => {
    const room = { ...template("great-room"), fixtures: [] };
    const art = room.elements.filter((element) => element.kind === "art");
    const said = (product: ProductChoice) => {
      const { document, how } = lightArt(room, catalog, product, art);
      return { how, tilts: document.fixtures.map(({ tilt }) => Math.round(tilt)), limit: tiltLimit(resolveProduct(catalog, product)).degrees };
    };
    for (const brand of ["", "Orluna", "Lucifer Lighting", "Modular", "DMF"]) {
      const { how, tilts, limit } = said(productFor("accent", catalog, { recessed: brand }));
      const [low, high] = [Math.min(...tilts), Math.max(...tilts)];
      expect(high, brand).toBeLessThanOrEqual(limit);
      expect(how, brand).toBe(`aimed at the art, ${low === high ? `${low}°` : `${low}° to ${high}°`} from straight down`);
    }
    expect(said(pick("generic-wall-washer"))).toMatchObject({ how: "in front of the art", tilts: said(pick("generic-wall-washer")).tilts.map(() => 0) });
  });

  it("lights art only with fixtures that can turn to it", () => {
    const can = (id: string, form: string) => canLightArt(catalog, pick(id, (option) => option.form === form));
    expect(can("generic-downlight", "downlight")).toBe(false);
    expect(can("generic-adjustable", "adjustable")).toBe(true);
    expect(can("generic-track", "track")).toBe(true);
    expect(can("generic-wall-washer", "wall-washer")).toBe(true);
  });

  it("fills a ceiling without doubling up", () => {
    const product = pick("dmf-m-series-downlight", (option) => (option.beamDeg ?? 0) > 35);
    const first = fillCeiling(template("empty"), catalog, product);
    expect(first.ids).toHaveLength(first.columns * first.rows);
    expect(fillCeiling(first.document, catalog, product).ids).toHaveLength(0);
  });

  it("fits each edge once and groups them by job", () => {
    const room = { ...template("great-room"), runs: [] };
    const { slots } = buildScene(room);
    const product = pick("qtl-vers-flush-02");
    const first = fitSlots(room, catalog, product, slots);
    expect(first.ids).toHaveLength(slots.length);
    expect(fitSlots(first.document, catalog, product, slots).ids).toHaveLength(0);
    const names = new Set(first.document.runs.map((run) => zoneName(first.document, run.zoneId)));
    expect([...names]).toEqual(expect.arrayContaining(["Cove", "Shelves"]));
  });

  it("hangs nothing on cables in millwork, and dims what hangs with the pendants", () => {
    const room = { ...template("great-room"), runs: [] };
    const own = createCatalog([...catalog.families, HANGING_BAR]);
    const product = defaultChoice(HANGING_BAR);
    expect(fitSlots(room, own, product, buildScene(room).slots)).toEqual({ document: room, ids: [] });
    const zone = zoneForNew(room, own, product, null, { start: [-0.5, 1.7, 0], end: [0.5, 1.7, 0] });
    expect(zoneName(zone.document, zone.zoneId)).toBe("Pendants");
  });
});

describe("lighting one piece with what the room uses", () => {
  it("reuses the accent already in the room", () => {
    const product = pick("lutron-ketra-d3", (option) => option.form === "adjustable");
    const empty = template("empty");
    const { document } = addFixtures(empty, [{ product, mount: "ceiling", position: [0, 2.7, 0], normal: [0, -1, 0] }]);
    expect(productForJob(document, catalog, "accent")).toBe(product);
    expect(productForJob(empty, catalog, "accent").familyId).toBe("generic-adjustable");
    expect(productForJob(document, catalog, "wash").familyId).toBe("generic-wall-washer");
  });

  it("matches new shelves to the shelves that are lit", () => {
    const room = template("great-room");
    const { slots } = buildScene(room);
    const shelves = slots.filter((slot) => slot.kind === "shelf");
    const [first, ...rest] = shelves;
    const lit = fitSlots({ ...room, runs: [] }, catalog, pick("qtl-vers-flush-02"), [first]).document;
    const { document, ids } = lightEdges(lit, catalog, rest, slots);
    expect(ids).toHaveLength(rest.length);
    expect(new Set(document.runs.map((run) => run.product.familyId))).toEqual(new Set([lit.runs[0].product.familyId]));
    expect(new Set(document.runs.map((run) => run.zoneId)).size).toBe(1);
  });

  it("doesn't put what is plastered into the ceiling on top of a bookcase", () => {
    const room = template("great-room");
    const { slots } = buildScene(room);
    const coves = slots.filter((slot) => slot.kind === "cove");
    const inCeiling = coves.filter(({ ownerId }) => ownerId === "room");
    const product = pick("pureedge-reveal-cove");
    const lit = fitSlots({ ...room, runs: [] }, catalog, product, inCeiling.slice(0, 1)).document;
    const { runs } = lightEdges(lit, catalog, coves, slots).document;
    const used = (own: typeof coves) => new Set(runs.filter(({ slotId }) => own.some(({ id }) => id === slotId)).map((run) => run.product.familyId));
    expect(used(inCeiling)).toEqual(new Set([product.familyId]));
    expect(used(coves.filter((slot) => !inCeiling.includes(slot)))).toEqual(new Set(["generic-linear"]));
  });
});

describe("where a beam lands", () => {
  const room = template("empty");
  const product = { ...pick("dmf-m-series-downlight"), familyId: "generic-downlight", optionId: catalog.get("generic-downlight")!.options[0].id, generic: { beamDeg: 40, lumens: 1000, watts: 10 } };
  const at = (tilt: number, heading: number, x = 0) => {
    const { document } = addFixtures({ ...room, fixtures: [] }, [{ product, mount: "ceiling", position: [x, room.room.height, 0], normal: [0, -1, 0], tilt, heading }]);
    return landing(room.room, placeFixture(document.fixtures[0], resolveProduct(catalog, product), 0))!;
  };

  it("follows the inverse square law straight down", () => {
    const result = at(0, 0);
    const { table } = resolveProduct(catalog, product);
    expect(result.surface).toBe("floor");
    expect(result.distance).toBeCloseTo(room.room.height - 0.008, 3);
    expect(result.lux).toBeCloseTo((table.cdPerLumen[0] * 1000) / result.distance ** 2, 3);
    expect(result.width).toBeCloseTo(2 * result.distance * Math.tan((20 * Math.PI) / 180), 3);
  });

  it("counts the slant on a wall", () => {
    const result = at(35, 90, room.room.width / 2 - 0.8);
    expect(result.surface).toBe("wall");
    expect(result.distance).toBeCloseTo(0.8 / Math.sin((35 * Math.PI) / 180), 3);
    const square = result.lux / Math.sin((35 * Math.PI) / 180);
    expect(square).toBeGreaterThan(result.lux);
  });

  it("counts only to the table that is in the way", () => {
    const { document } = addFixtures({ ...room, fixtures: [] }, [{ product, mount: "ceiling", position: [0, room.room.height, 0], normal: [0, -1, 0] }]);
    const light = placeFixture(document.fixtures[0], resolveProduct(catalog, product), 0);
    const floor = landing(room.room, light)!;
    const table = landing(room.room, light, { point: [0, 0.75, 0], normal: [0, 1, 0], owner: { kind: "element", id: "table" } })!;
    expect(table.surface).toBeNull();
    expect(table.distance).toBeCloseTo(floor.distance - 0.75, 9);
    expect(table.lux / floor.lux).toBeCloseTo((floor.distance / table.distance) ** 2, 9);
    expect(table.width / floor.width).toBeCloseTo(table.distance / floor.distance, 9);
    const wall = landing(room.room, light, { point: [0, 0.75, 0], normal: [0, 0, 1], owner: { kind: "surface", id: "north" } })!;
    expect(wall.surface).toBe("wall");
  });

  it("has nothing to say about light that leaves on the other side", () => {
    const resolved = resolveProduct(catalog, product);
    const up = buildTable((gamma) => Math.max(0, -Math.cos(gamma)));
    expect(landing(room.room, { product: { ...resolved, table: up }, position: [0, 1, 0], axis: [0, -1, 0] })).toBeNull();
  });

  it("has nothing to say about a diffuse globe", () => {
    const family = catalog.families.find((item) => item.options[0].form === "pendant-globe")!;
    const globe = resolveProduct(catalog, { familyId: family.id, optionId: family.options[0].id, cctK: 2700, finish: "", generic: { beamDeg: 180, lumens: 800, watts: 9 } });
    expect(landing(room.room, { product: globe, position: [0, 1, 0], axis: [0, -1, 0] })).toBeNull();
  });
});
