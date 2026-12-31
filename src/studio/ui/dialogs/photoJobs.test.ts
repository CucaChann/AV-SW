import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../../catalog/generic";
import { createCatalog } from "../../catalog/types";
import { daylightOf, outdoorsOf } from "../../daylight/daylight";
import { activeScene, setSceneOutdoors } from "../../model/operations";
import { TEMPLATES } from "../../model/templates";
import { photoJobs, sheetLayout, sheetSubtitle } from "./photoJobs";

const catalog = createCatalog(GENERIC_FAMILIES);
const room = TEMPLATES.find(({ id }) => id === "great-room")!.build(catalog);

describe("pictures of a session", () => {
  it("shows every scene at its own time", () => {
    const jobs = photoJobs(room, "scenes");
    expect(jobs.map(({ label }) => label)).toEqual(room.scenes.map(({ name }) => name));
    for (const [index, { document, detail }] of jobs.entries()) {
      expect(activeScene(document)).toBe(room.scenes[index]);
      expect(detail).toMatch(/^\d+:\d\d [AP]M, (clear|partly cloudy|overcast)$/);
    }
    const [evening, late] = ["Evening", "Late night"].map((name) => jobs.find(({ label }) => label === name)!);
    expect(evening.detail).toBe("7:15 PM, clear");
    expect(late.detail).toBe("2:30 AM, clear");
  });

  it("takes the scene that is on through a day", () => {
    const jobs = photoJobs(room, "day");
    expect(jobs.map(({ label }) => label)).toEqual(["Morning", "Midday", "Afternoon", "Golden hour", "Blue hour", "Night"]);
    const heights = jobs.map(({ document }) => daylightOf(document).sky.sun.altitude);
    expect(heights[1]).toBe(Math.max(...heights));
    expect(heights[2]).toBeGreaterThan(heights[3]);
    expect(heights[4]).toBeLessThan(0);
    expect(heights[5]).toBeLessThan(-12);
    for (const { document } of jobs) {
      expect(document.activeSceneId).toBe(room.activeSceneId);
      expect(document.fixtures).toBe(room.fixtures);
    }
  });

  it("does so too when the scene has a time of its own, and leaves the design alone", () => {
    const own = setSceneOutdoors(room, room.activeSceneId, { ...room.view.outdoors, day: 172, sky: "overcast" });
    const jobs = photoJobs(own, "day");
    expect(new Set(jobs.map(({ document }) => outdoorsOf(document).time)).size).toBe(6);
    expect(jobs.every(({ document }) => outdoorsOf(document).day === 172 && outdoorsOf(document).sky === "overcast")).toBe(true);
    expect(outdoorsOf(own).time).toBe(room.view.outdoors.time);
  });

  it("names saved views and what is lit in them", () => {
    const jobs = photoJobs(room, "views");
    expect(jobs.map(({ view }) => view)).toEqual(room.views);
    expect(jobs.every(({ detail, document }) => detail === "Evening" && document === room)).toBe(true);
    expect(photoJobs(room, "view")).toEqual([{ label: "Evening", detail: "7:15 PM, clear", document: room }]);
  });

  it("leaves the time out where it can't be seen", () => {
    const closed = { ...room, elements: room.elements.filter(({ kind }) => kind !== "window") };
    expect(photoJobs(closed, "scenes").every(({ detail }) => detail === "")).toBe(true);
  });

  it("says what the sheet is about", () => {
    expect(sheetSubtitle(room, "day")).toBe("Evening, New York, Sep 22");
    expect(sheetSubtitle(room, "scenes")).toBe("Lighting scenes");
  });
});

describe("sheet of pictures", () => {
  it.each([
    [2, 16 / 9],
    [3, 16 / 9],
    [5, 1.5],
    [6, 16 / 9],
    [6, 1],
    [6, 9 / 16],
    [7, 1.6],
    [12, 1.5],
  ])("places %i pictures of shape %f without overlap", (count, ratio) => {
    const { width, height, margin, pictures } = sheetLayout(count, ratio);
    expect(pictures).toHaveLength(count);
    expect(Math.max(width, height)).toBeLessThanOrEqual(3302);
    expect(width / height).toBeGreaterThan(0.7);
    expect(width / height).toBeLessThan(2.6);
    for (const [i, a] of pictures.entries()) {
      expect(a.width / a.height).toBeCloseTo(ratio, 1);
      expect(a.width).toBeGreaterThan(300);
      expect(a.x).toBeGreaterThanOrEqual(Math.floor(margin));
      expect(a.x + a.width).toBeLessThanOrEqual(width - margin + 2);
      expect(a.y + a.height).toBeLessThan(height - margin);
      for (const b of pictures.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    }
  });

  it("puts a day of six wide pictures in full rows", () => {
    const { pictures } = sheetLayout(6, 16 / 9);
    const rows = new Set(pictures.map(({ y }) => y)).size;
    expect(6 % rows).toBe(0);
    expect(rows).toBeGreaterThan(1);
  });
});
