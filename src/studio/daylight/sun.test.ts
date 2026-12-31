import { describe, expect, it } from "vitest";
import { clockOffset, DAYS, formatClock, formatDay, fullMoon, skyDirection, sunAt, sunTimes } from "./sun";

const NEW_YORK = { latitude: 40.71, longitude: -74.01, timeZone: "America/New_York" };
const LONDON = { latitude: 51.51, longitude: -0.13, timeZone: "Europe/London" };
const SYDNEY = { latitude: -33.87, longitude: 151.21, timeZone: "Australia/Sydney" };
const DUBAI = { latitude: 25.2, longitude: 55.27, timeZone: "Asia/Dubai" };
const REYKJAVIK = { latitude: 64.15, longitude: -21.94, timeZone: "Atlantic/Reykjavik" };
const QUITO = { latitude: -0.18, longitude: -78.47, timeZone: "America/Guayaquil" };
const TROMSO = { latitude: 69.65, longitude: 18.96, timeZone: "Europe/Oslo" };

describe("where the sun stands", () => {
  /** Day, minutes after midnight, height and direction in degrees, worked out with the Solar Position Algorithm of the US National Renewable Energy Laboratory. */
  it.each([
    [NEW_YORK, 1, 420, -4.178, 116.969],
    [NEW_YORK, 67, 900, 37.736, 216.727],
    [NEW_YORK, 172, 1140, 14.666, 288.491],
    [NEW_YORK, 266, 1140, -2.471, 271.635],
    [NEW_YORK, 355, 600, 20.579, 152.078],
    [LONDON, 67, 900, 23.266, 226.772],
    [LONDON, 172, 1290, -1.808, 312.768],
    [LONDON, 305, 420, 0.031, 113.69],
    [SYDNEY, 80, 900, 46.156, 314.871],
    [SYDNEY, 305, 735, 69.779, 16.852],
    [SYDNEY, 355, 1065, 26.406, 258.374],
    [DUBAI, 67, 735, 59.751, 172.722],
    [DUBAI, 305, 600, 40.377, 139.639],
    [REYKJAVIK, 172, 1065, 32.295, 256.971],
    [REYKJAVIK, 355, 735, 1.324, 163.791],
    [QUITO, 80, 900, 50.224, 270.969],
    [QUITO, 355, 735, 66.731, 181.711],
  ])("agrees with a reference: %o on day %i at minute %i", (place, day, time, height, direction) => {
    const { altitude, azimuth } = sunAt(place, { day, time });
    expect(Math.abs(altitude - height)).toBeLessThan(0.02);
    expect(Math.abs(azimuth - direction) * Math.cos((height * Math.PI) / 180)).toBeLessThan(0.02);
  });

  it("finds sunrise, sunset and noon to within two minutes", () => {
    for (const [place, day, rise, set] of [[NEW_YORK, 1, 440.1, 999.5], [NEW_YORK, 67, 438.9, 1135.2], [LONDON, 1, 486.2, 962.2], [SYDNEY, 67, 409.3, 1163], [REYKJAVIK, 1, 679.4, 943.6], [QUITO, 67, 381.2, 1107.9]] as const) {
      const times = sunTimes(place, day);
      expect(Math.abs(times.rise! - rise)).toBeLessThanOrEqual(2);
      expect(Math.abs(times.set! - set)).toBeLessThanOrEqual(2);
      expect(times.noon).toBeGreaterThan(times.rise!);
      expect(times.noon).toBeLessThan(times.set!);
    }
  });

  it("knows days without a sunset and without a sunrise", () => {
    const summer = sunTimes(TROMSO, 172);
    expect([summer.rise, summer.set]).toEqual([null, null]);
    expect(summer.highest).toBeGreaterThan(40);
    const winter = sunTimes(TROMSO, 355);
    expect([winter.rise, winter.set]).toEqual([null, null]);
    expect(winter.highest).toBeLessThan(0);
  });

  it("follows the clocks when they change", () => {
    // Summer time starts in New York on 8 March 2026, day 67, at 2:00.
    const noon = (day: number) => sunTimes(NEW_YORK, day).noon;
    expect(noon(68) - noon(66)).toBeGreaterThanOrEqual(50);
    expect(clockOffset("America/New_York", Date.UTC(2026, 0, 15))).toBe(-300);
    expect(clockOffset("America/New_York", Date.UTC(2026, 6, 15))).toBe(-240);
    expect(clockOffset("Asia/Kolkata", Date.UTC(2026, 6, 15))).toBe(330);
    // A name no browser knows must not break the room.
    expect(clockOffset("Mars/Olympus", 0)).toBe(0);
  });

  it("turns with the room", () => {
    // Low in the west, 270 degrees. The room's own axes are x east, z south.
    const west = { altitude: 0, azimuth: 270 };
    const near = (a: readonly number[], b: readonly number[]) => a.forEach((value, k) => expect(value).toBeCloseTo(b[k], 9));
    near(skyDirection(west, 0), [-1, 0, 0]);
    // With its north wall facing west, the room has the sun in front of that wall.
    near(skyDirection(west, 270), [0, 0, -1]);
    near(skyDirection({ altitude: 90, azimuth: 0 }, 33), [0, 1, 0]);
    expect(fullMoon({ altitude: -40, azimuth: 300 })).toEqual({ altitude: 40, azimuth: 120 });
  });
});

describe("clock and calendar", () => {
  it("writes times as people do", () => {
    expect([0, 725, 720, 1110, 1439].map((time) => formatClock(time))).toEqual(["12:00 AM", "12:05 PM", "12:00 PM", "6:30 PM", "11:59 PM"]);
    expect([0, 725, 1110, 1440].map((time) => formatClock(time, true))).toEqual(["00:00", "12:05", "18:30", "00:00"]);
  });

  it("writes days without a year", () => {
    expect([1, 59, 60, 172, DAYS].map(formatDay)).toEqual(["Jan 1", "Feb 28", "Mar 1", "Jun 21", "Dec 31"]);
  });
});
