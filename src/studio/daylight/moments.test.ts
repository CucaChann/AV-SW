import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { TEMPLATES } from "../model/templates";
import { DEFAULT_OUTDOORS, DEFAULT_SITE } from "./daylight";
import { compassName } from "../scene/frames";
import { lookOf, namedTimes, windowsFace } from "./moments";
import { PLACES, placeLabel } from "./places";
import { clockOffset, DAYS, sunAt, sunTimes } from "./sun";

const TROMSO = { latitude: 69.65, longitude: 18.96, timeZone: "Europe/Oslo" };

describe("times of day by name", () => {
  it("follows the sun through the year", () => {
    for (const day of [80, 172, 265, 355]) {
      const times = Object.fromEntries(namedTimes(DEFAULT_SITE, day).map(({ id, time }) => [id, time]));
      const heightAt = (time: number) => sunAt(DEFAULT_SITE, { day, time }).altitude;
      const { rise, set } = sunTimes(DEFAULT_SITE, day);
      expect(times.morning).toBe(rise! + 45);
      expect(times.golden).toBe(set! - 40);
      expect(heightAt(times.golden)).toBeGreaterThan(3);
      expect(heightAt(times.golden)).toBeLessThan(9);
      expect(heightAt(times.blue)).toBeLessThan(-5);
      expect(heightAt(times.blue)).toBeGreaterThan(-6);
      expect(heightAt(times.night)).toBeLessThan(-12);
      const order = [times.morning, times.midday, times.golden, times.blue, times.night];
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
  });

  it("gives usable times where the sun doesn't set or rise", () => {
    for (let day = 1; day <= DAYS; day += 13) {
      const times = namedTimes(TROMSO, day);
      expect(times).toHaveLength(5);
      for (const { time, label } of times) {
        expect(Number.isInteger(time), `${label} on day ${day}`).toBe(true);
        expect(time).toBeGreaterThanOrEqual(0);
        expect(time).toBeLessThan(1440);
      }
    }
  });

  it("has a symbol for every look of the sky", () => {
    const at = (time: number, sky: "clear" | "overcast" = "clear") => lookOf(DEFAULT_SITE, { ...DEFAULT_OUTDOORS, time, sky });
    expect([at(780), at(780, "overcast"), at(DEFAULT_OUTDOORS.time), at(1380)]).toEqual(["day", "cloudy", "twilight", "night"]);
  });
});

describe("directions", () => {
  it("names them", () => {
    expect([0, 44, 91, 225, 338, 359, -90, 720].map(compassName)).toEqual(["north", "northeast", "east", "southwest", "north", "north", "west", "north"]);
  });

  it("says which way the windows look", () => {
    const room = TEMPLATES.find(({ id }) => id === "great-room")!.build(createCatalog(GENERIC_FAMILIES));
    // They are in the wall to the right.
    const facing = (turn: number) => windowsFace({ ...room, site: { ...room.site, turn } });
    expect(facing(0)).toEqual(["east"]);
    expect(facing(90)).toEqual(["south"]);
    expect(facing(room.site.turn)).toEqual(["southwest"]);
    expect(windowsFace({ ...room, elements: [] })).toEqual([]);
    const window = room.elements.find(({ kind }) => kind === "window")!;
    const small = { ...window, id: "small", wall: "north" as const, params: { ...window.params, width: 0.4, height: 0.4 } };
    expect(windowsFace({ ...room, site: DEFAULT_SITE, elements: [small, window] })).toEqual(["east", "north"]);
  });
});

describe("places", () => {
  it("are on the map, with a time zone the computer knows and a name of their own", () => {
    for (const { name, latitude, longitude, timeZone } of PLACES) {
      expect(Math.abs(latitude), name).toBeLessThan(70);
      expect(Math.abs(longitude), name).toBeLessThanOrEqual(180);
      expect(() => new Intl.DateTimeFormat("en-US", { timeZone }), timeZone).not.toThrow();
      // Clocks are never far from the sun: the zone fits the place.
      const hours = clockOffset(timeZone, Date.UTC(2026, 0, 15, 12)) / 60;
      expect(Math.abs(hours - longitude / 15), name).toBeLessThan(3.6);
    }
    expect(new Set(PLACES.map(placeLabel)).size).toBe(PLACES.length);
  });
});
