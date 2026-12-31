import { describe, expect, it } from "vitest";
import type { Moment, Site } from "../model/types";
import { luminanceOf, type Rgb } from "../photometry/color";
import { DEFAULT_SITE } from "./daylight";
import { BANDS, bandShare, cloudAt, columnOfAngle, daylightLevels, rowOfHeight, skyAt, throughGlass, windowLight, type Sky } from "./sky";
import { sunTimes } from "./sun";

const RAD = Math.PI / 180;
const at = (day: number, time: number, sky: Moment["sky"] = "clear", moon = false, site: Site = DEFAULT_SITE) => skyAt(site, { day, time, sky, moon });

/** Brightness of the sky in a direction, cd/m2, read from its table the way the picture outside reads it. */
function brightness(sky: Sky, height: number, away: number): Rgb {
  const row = Math.min(sky.clear.rows - 1.001, rowOfHeight(height));
  const column = Math.min(sky.clear.columns - 1.001, columnOfAngle(away));
  const [i, j, s, t] = [Math.floor(row), Math.floor(column), row % 1, column % 1];
  const cell = (r: number, c: number, k: number) => sky.clear.light[(r * sky.clear.columns + c) * 3 + k];
  return [0, 1, 2].map((k) => {
    const blue = (cell(i, j, k) * (1 - t) + cell(i, j + 1, k) * t) * (1 - s) + (cell(i + 1, j, k) * (1 - t) + cell(i + 1, j + 1, k) * t) * s;
    return blue * (1 - sky.cover) + sky.cloud[k] * cloudAt(sky.cover, Math.sin(height * RAD)) * sky.cover;
  }) as Rgb;
}

/** Adds up a hemisphere or part of it, small piece by small piece. */
function gathered(sky: Sky, weight: (up: number, heading: number) => number) {
  let total = 0;
  const rows = 180;
  const columns = 360;
  for (let i = 0; i < rows; i += 1) {
    const up = (i + 0.5) / rows;
    const height = Math.asin(up) / RAD;
    for (let j = 0; j < columns; j += 1) {
      const heading = (j + 0.5) * (360 / columns);
      const share = weight(up, heading);
      if (share <= 0) continue;
      const away = Math.abs(((((heading - sky.sunHeading) % 360) + 540) % 360) - 180);
      total += (share * luminanceOf(brightness(sky, height, away)) * 2 * Math.PI) / (rows * columns);
    }
  }
  return total;
}

describe("light of the sky", () => {
  it("has the levels that were measured outdoors", () => {
    // Civil twilight begins at sunset with about 400 lux and ends at 6 degrees below with about 3.4.
    expect(daylightLevels("clear", -0.83).sky).toBeGreaterThan(300);
    expect(daylightLevels("clear", -0.83).sky).toBeLessThan(500);
    expect(daylightLevels("clear", -6).sky).toBeGreaterThan(2.5);
    expect(daylightLevels("clear", -6).sky).toBeLessThan(4.5);
    // A high sun on a clear day: around 100,000 lux facing it, and 10,000 to 20,000 from the blue sky.
    const noon = daylightLevels("clear", 60);
    expect(noon.direct).toBeGreaterThan(90_000);
    expect(noon.direct).toBeLessThan(110_000);
    expect(noon.sky).toBeGreaterThan(10_000);
    expect(noon.sky).toBeLessThan(20_000);
    // Clouds take the sun away, and thin ones make the sky brighter than blue.
    expect(daylightLevels("overcast", 60).direct).toBe(0);
    expect(daylightLevels("partly", 60).sky).toBeGreaterThan(noon.sky);
  });

  it("only grows as the sun rises", () => {
    for (const sky of ["clear", "partly", "overcast"] as const) {
      let before = { direct: 0, sky: 0 };
      for (let height = -18; height <= 90; height += 0.5) {
        const now = daylightLevels(sky, height);
        expect(now.sky, `${sky} at ${height}`).toBeGreaterThanOrEqual(before.sky);
        expect(now.direct, `${sky} at ${height}`).toBeGreaterThanOrEqual(before.direct);
        before = now;
      }
    }
  });

  it("adds up to its level on open ground, whatever the clouds", () => {
    for (const sky of ["clear", "partly", "overcast"] as const) {
      const now = at(172, 780, sky);
      const wanted = daylightLevels(sky, now.sun.altitude).sky;
      expect(luminanceOf(now.skylight) / wanted, sky).toBeCloseTo(1, 2);
      expect(gathered(now, (up) => up) / wanted, sky).toBeCloseTo(1, 1);
    }
  });

  it("makes an overcast sky three times as bright overhead as at the horizon", () => {
    const sky = at(80, 720, "overcast");
    expect(luminanceOf(brightness(sky, 89, 0)) / luminanceOf(brightness(sky, 0.1, 0))).toBeCloseTo(3, 1);
    expect(sky.beam).toBeNull();
  });

  it("is blue away from the sun by day and warm around it when it sets", () => {
    const noon = brightness(at(172, 780), 40, 180);
    expect(noon[2]).toBeGreaterThan(noon[0] * 1.7);
    const { set } = sunTimes(DEFAULT_SITE, 80);
    const evening = at(80, set! - 10);
    const near = brightness(evening, 2, 3);
    expect(near[0]).toBeGreaterThan(near[2] * 1.5);
    expect(luminanceOf(near)).toBeGreaterThan(luminanceOf(brightness(evening, 60, 170)) * 5);
    // The low sun itself is orange.
    expect(evening.beam!.color[0]).toBeGreaterThan(evening.beam!.color[2] * 2);
  });

  it("has moonlight only when the moon is wanted and up", () => {
    expect(at(80, 60).beam).toBeNull();
    const night = at(80, 60, "clear", true);
    expect(night.beam?.moon).toBe(true);
    expect(night.beam!.toward[1]).toBeGreaterThan(0.5);
    // A quarter of a lux at most, as measured under a high full moon.
    expect(luminanceOf(night.daylight)).toBeGreaterThan(0.1);
    expect(luminanceOf(night.daylight)).toBeLessThan(0.35);
    expect(luminanceOf(at(80, 60).daylight)).toBeLessThan(0.02);
    expect(at(80, 60, "overcast", true).beam).toBeNull();
    // By day the sun wins.
    expect(at(80, 780, "clear", true).beam?.moon).toBe(false);
  });

  it("turns with the room", () => {
    const turned = at(80, 1020, "clear", false, { ...DEFAULT_SITE, turn: 90 });
    const straight = at(80, 1020);
    expect(turned.sunHeading).toBeCloseTo(straight.sunHeading - 90, 6);
    // A window facing 10 degrees in the turned room looks the same way as one facing 100 degrees in the other.
    for (const band of BANDS) expect(luminanceOf(windowLight(turned, 10)[band])).toBeCloseTo(luminanceOf(windowLight(straight, 100)[band]), 6);
  });
});

describe("light on a window", () => {
  it("splits every direction between ground, low and high sky without loss", () => {
    for (let up = -1; up <= 1; up += 0.01) expect(BANDS.reduce((sum, band) => sum + bandShare(band, up), 0)).toBeCloseTo(1, 12);
    expect(bandShare("low", 0.01)).toBe(1);
    expect(bandShare("high", 1)).toBe(1);
  });

  it("lets less through at a slant, and never more than straight on", () => {
    expect(throughGlass(1)).toBe(1);
    expect(throughGlass(Math.cos(60 * RAD))).toBeGreaterThan(0.75);
    expect(throughGlass(Math.cos(80 * RAD))).toBeLessThan(0.4);
    expect(throughGlass(0)).toBe(0);
    let before = 0;
    for (let angle = 90; angle >= 0; angle -= 1) {
      expect(throughGlass(Math.cos(angle * RAD))).toBeGreaterThanOrEqual(before - 0.02);
      before = throughGlass(Math.cos(angle * RAD));
    }
  });

  it("is what the sky in front of it adds up to", () => {
    for (const sky of [at(80, 600), at(80, 1080), at(172, 780, "partly"), at(355, 720, "overcast")]) {
      for (const facing of [0, 135, 270]) {
        const light = windowLight(sky, facing);
        for (const band of ["low", "high"] as const) {
          const wanted = gathered(sky, (up, heading) => {
            const cos = Math.sqrt(1 - up * up) * Math.cos((heading - facing) * RAD);
            return cos > 0 ? cos * throughGlass(cos) * bandShare(band, up) : 0;
          });
          expect(Math.abs(luminanceOf(light[band]) / wanted - 1), `${band} facing ${facing}`).toBeLessThan(0.04);
        }
      }
    }
  });

  it("gets more from the side of the sun", () => {
    const morning = at(80, 540);
    const all = (facing: number) => BANDS.reduce((sum, band) => sum + luminanceOf(windowLight(morning, facing)[band]), 0);
    expect(all(90)).toBeGreaterThan(all(270) * 1.5);
    // The lawn reflects a fifth of what falls on it, and half of the outdoors is lawn.
    const ground = luminanceOf(windowLight(morning, 0).ground);
    expect(ground / luminanceOf(morning.daylight)).toBeGreaterThan(0.08);
    expect(ground / luminanceOf(morning.daylight)).toBeLessThan(0.1);
  });
});
