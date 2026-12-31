import { describe, expect, it } from "vitest";
import { exposureFor, focusOn, SunlitAreas, sunRelief, TYPICAL_LUMINANCE } from "./exposure";

describe("exposure", () => {
  it("puts average light at middle gray, and keeps a dim room dimmer than a bright one", () => {
    expect(TYPICAL_LUMINANCE * exposureFor(TYPICAL_LUMINANCE)).toBeCloseTo(0.18, 9);
    const shown = (luminance: number) => luminance * exposureFor(luminance);
    expect(shown(0.5)).toBeLessThan(shown(9));
    expect(shown(9)).toBeLessThan(shown(300));
    expect(exposureFor(9, 1)).toBeCloseTo(2 * exposureFor(9), 9);
  });

  const patch = (area: number, luminance: number) => {
    const sunlit = new SunlitAreas();
    for (let i = 0; i < 100; i += 1) sunlit.add(area / 100, luminance);
    return sunlit;
  };

  it("measures the patch by its brightest part", () => {
    const sunlit = patch(3, 5000);
    expect(sunlit.luminance).toBeCloseTo(5000, 6);
    expect(sunlit.area).toBeCloseTo(3, 6);
    // A wide edge in the last of the light hardly changes that.
    sunlit.add(3, 100);
    expect(sunlit.luminance).toBeGreaterThan(4800);
    expect(sunlit.area).toBeLessThan(3.2);
    expect(new SunlitAreas()).toMatchObject({ luminance: 0, area: 0 });
  });

  it("takes about a stop off for sun on the floor, and nothing without it", () => {
    // A bathroom of 90 m² of walls, floor and ceiling around 3 m² of sun: 28 000 lux on pale stone.
    const relief = sunRelief(patch(3, 5400), 700, 90);
    expect(relief).toBeGreaterThan(0.8);
    expect(relief).toBeLessThanOrEqual(1.2);
    expect(sunRelief(new SunlitAreas(), 700, 90)).toBe(0);
    // Dull sun that the film can hold.
    expect(sunRelief(patch(3, 900), 700, 90)).toBe(0);
    // A sliver on the sill.
    expect(sunRelief(patch(0.05, 5400), 700, 90)).toBeLessThan(0.05);
  });

  it("grows steadily, so that a day passes without a jump", () => {
    let before = 0;
    for (let luminance = 0; luminance <= 9000; luminance += 100) {
      const relief = sunRelief(patch(2, luminance), 500, 120);
      expect(relief).toBeGreaterThanOrEqual(before);
      expect(relief - before).toBeLessThan(0.12);
      before = relief;
    }
  });
});

describe("focus", () => {
  it("is on what fills the middle, not on what shows through a gap", () => {
    expect(focusOn([6, 2.1, 2, 2.2, 6.1, 2.1, 2, null, 6.2], 3)).toBeCloseTo(2.1);
    expect(focusOn([4], 3)).toBe(4);
    expect(focusOn([null, null], 3)).toBe(3);
  });
});
