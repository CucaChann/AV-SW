import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { productFor } from "../catalog/roles";
import { tiltLimit } from "../catalog/types";
import { addFixtures, addZone, defaultChoice, setZoneInScene } from "../model/operations";
import { TEMPLATES } from "../model/templates";
import type { ProductChoice, StudioDocument } from "../model/types";
import { buildScene } from "../scene/build";
import { placeFixture } from "../light/assemble";
import { resolveProduct } from "../catalog/resolve";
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
    const { document, ids, spacing, setback } = washWall(room, catalog, pick("visual-comfort-element-3-wall-wash"), "west");
    expect(ids.length).toBeGreaterThan(2);
    expect(spacing).toBeLessThanOrEqual(setback + 1e-6);
    const row = document.fixtures.filter((item) => ids.includes(item.id));
    expect(new Set(row.map((item) => item.position[0].toFixed(3))).size).toBe(1);
    expect(row.every((item) => item.tilt === 0)).toBe(true);
    expect(new Set(row.map((item) => item.zoneId)).size).toBe(1);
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

  it("has nothing to say about a diffuse globe", () => {
    const family = catalog.families.find((item) => item.options[0].form === "pendant-globe")!;
    const globe = resolveProduct(catalog, { familyId: family.id, optionId: family.options[0].id, cctK: 2700, finish: "", generic: { beamDeg: 180, lumens: 800, watts: 9 } });
    expect(landing(room.room, { product: globe, position: [0, 1, 0], axis: [0, -1, 0] })).toBeNull();
  });
});
