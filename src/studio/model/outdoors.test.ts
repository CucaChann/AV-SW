/** Time of day, sky and place in the document: older files, scenes with a time of their own, and undo. */
import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { daylightOf, DEFAULT_OUTDOORS, DEFAULT_SITE, outdoorsOf } from "../daylight/daylight";
import { assembleLights, LayerTable } from "../light/assemble";
import { buildScene } from "../scene/build";
import * as edit from "./operations";
import { parseStudioDocument } from "./schema";
import { StudioStore } from "./store";
import { TEMPLATES } from "./templates";
import type { Moment, StudioDocument } from "./types";
import { formatIlluminance, formatRoughIlluminance } from "./units";

const catalog = createCatalog(GENERIC_FAMILIES);
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);
const NOON: Moment = { ...DEFAULT_OUTDOORS, time: 12 * 60 };

/** The room as versions before the sun had a clock saved it. */
function old(document: StudioDocument, exterior: string): unknown {
  const { site: _site, view, scenes, ...rest } = structuredClone(document);
  const { outdoors: _outdoors, ...looking } = view;
  return { ...rest, scenes: scenes.map(({ outdoors: _, ...scene }) => scene), view: { ...looking, exterior } };
}

describe("rooms saved before the sky had a time", () => {
  it("open with the time that looks like what they had", () => {
    const heights = Object.fromEntries(
      ["night", "dusk", "day", "sun"].map((exterior) => {
        const opened = parseStudioDocument(old(template("great-room"), exterior));
        expect("exterior" in opened.view).toBe(false);
        expect(opened.scenes.every(({ outdoors }) => outdoors === undefined)).toBe(true);
        return [exterior, daylightOf(opened).sky];
      }),
    );
    expect(heights.night.sun.altitude).toBeLessThan(-12);
    expect(heights.dusk.sun.altitude).toBeLessThan(0);
    expect(heights.dusk.sun.altitude).toBeGreaterThan(-9);
    // "Day" was daylight without sun.
    expect(heights.day.sun.altitude).toBeGreaterThan(30);
    expect(heights.day.beam).toBeNull();
    expect(heights.sun.beam?.lux).toBeGreaterThan(50_000);
  });

  it("still get the sun they had, whichever wall their windows are in", () => {
    const room = template("great-room");
    for (const wall of ["north", "east", "south", "west"] as const) {
      const turned = { ...room, elements: room.elements.map((element) => (element.kind === "window" ? { ...element, wall, along: 0 } : element)) };
      const opened = parseStudioDocument(old(turned, "sun"));
      const plan = assembleLights(opened, buildScene(opened), catalog, new LayerTable());
      expect(plan.lights.some(({ kind }) => kind === "sun"), wall).toBe(true);
    }
  });

  it("are left alone once they are up to date", () => {
    const document = template("great-room");
    const saved: unknown = JSON.parse(JSON.stringify(document));
    expect(parseStudioDocument(saved)).toEqual(saved);
    expect(document.site.turn).not.toBe(DEFAULT_SITE.turn);
  });
});

describe("scenes with a time of their own", () => {
  it("show it, and the room's again once it is taken away", () => {
    const room = { ...template("empty"), view: { ...template("empty").view, outdoors: DEFAULT_OUTDOORS } };
    const [first] = room.scenes;
    const own = edit.setSceneOutdoors(room, first.id, NOON);
    expect(outdoorsOf(own)).toEqual(NOON);
    expect(outdoorsOf(room)).toEqual(DEFAULT_OUTDOORS);
    const back = edit.setSceneOutdoors(own, first.id, null);
    expect(outdoorsOf(back)).toEqual(DEFAULT_OUTDOORS);
    expect(back).toEqual(room);
    // A new scene starts as a copy of the one on screen, its time included.
    const more = edit.addScene(own, "Lunch");
    expect(edit.activeScene(more)).toMatchObject({ name: "Lunch", outdoors: NOON });
  });

  it("can be undone, unlike looking at another time of day", () => {
    const store = new StudioStore(template("great-room"));
    const { id } = edit.activeScene(store.document);
    const look = (time: number) => store.adjust((document) => ({ ...document, view: { ...document.view, outdoors: { ...document.view.outdoors, time } } }), true);
    look(600);
    look(610);
    expect(store.getState()).toMatchObject({ canUndo: false, interacting: true });
    store.settle();
    expect(store.getState().interacting).toBe(false);
    store.change((document) => edit.setSceneOutdoors(document, id, NOON));
    for (const time of [730, 740, 750]) store.change((document) => edit.setSceneOutdoors(document, id, { ...NOON, time }), { key: "outdoors" });
    store.settle();
    store.undo();
    expect(outdoorsOf(store.document)).toEqual(NOON);
    store.undo();
    // What the room itself shows is still where it was left.
    expect(outdoorsOf(store.document).time).toBe(610);
  });
});

describe("light levels in words", () => {
  it("groups the large numbers of daylight and rounds what is only roughly known", () => {
    expect(formatIlluminance(12345.6, "metric")).toBe("12,346 lx");
    expect(formatIlluminance(323, "imperial")).toBe("30.0 fc");
    expect(formatRoughIlluminance(88_640, "metric")).toBe("89,000 lx");
    expect(formatRoughIlluminance(88_640, "imperial")).toBe("8,200 fc");
    expect(formatRoughIlluminance(0.2134, "metric")).toBe("0.21 lx");
  });
});
