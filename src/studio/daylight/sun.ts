/**
 * Where the sun stands: from a place, a day and the time on the clock there.
 *
 * The formulas are the low-precision ones of astronomical almanacs, good to a
 * hundredth of a degree in this century, far better than a design needs.
 */
import type { Moment, Site, Vec3 } from "../model/types";

const RAD = Math.PI / 180;
const MINUTE = 60_000;

/** Days are kept without a year. This one is used for all, so that a room looks the same next year. */
export const YEAR = 2026;
export const DAYS = 365;
/** Height of its middle when the sun's edge is seen on the horizon: the air bends its light by half a degree. */
export const SUNSET = -0.833;

export type SunPlace = {
  /** Degrees above the horizon, without the bending of its light by the air. */
  altitude: number;
  /** Compass direction, degrees clockwise from north. */
  azimuth: number;
};

const zones = new Map<string, Intl.DateTimeFormat | null>();

/** Minutes the clocks of a time zone are ahead of UTC at a moment. An unknown zone counts as UTC. */
export function clockOffset(timeZone: string, utc: number) {
  let format = zones.get(timeZone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch {
      format = null;
    }
    zones.set(timeZone, format);
  }
  if (!format) return 0;
  const parts: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(utc)) parts[type] = Number(value);
  const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((local - utc) / MINUTE);
}

/** Moment in UTC (milliseconds) when clocks at the place show this time. */
export function utcOf(timeZone: string, day: number, time: number) {
  const local = Date.UTC(YEAR, 0, day, 0, time);
  // The offset is that of the moment itself, which needs the offset: the second round settles it.
  const guess = local - clockOffset(timeZone, local) * MINUTE;
  return local - clockOffset(timeZone, guess) * MINUTE;
}

function sunAtUtc(site: Pick<Site, "latitude" | "longitude">, utc: number): SunPlace {
  // Days since noon on 1 January 2000.
  const n = utc / 86_400_000 - 10957.5;
  const meanLongitude = 280.46 + 0.9856474 * n;
  const anomaly = (357.528 + 0.9856003 * n) * RAD;
  const longitude = (meanLongitude + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = (23.439 - 0.0000004 * n) * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const siderealTime = (280.46062 + 360.98564737 * n + site.longitude) * RAD;
  const hour = siderealTime - ascension;
  const latitude = site.latitude * RAD;
  const up = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hour);
  const north = Math.cos(latitude) * Math.sin(declination) - Math.sin(latitude) * Math.cos(declination) * Math.cos(hour);
  const east = -Math.cos(declination) * Math.sin(hour);
  return { altitude: Math.asin(Math.min(1, Math.max(-1, up))) / RAD, azimuth: (Math.atan2(east, north) / RAD + 360) % 360 };
}

export function sunAt(site: Pick<Site, "latitude" | "longitude" | "timeZone">, { day, time }: Pick<Moment, "day" | "time">): SunPlace {
  return sunAtUtc(site, utcOf(site.timeZone, day, time));
}

export type SunTimes = {
  /** Minutes after midnight on the clocks there; null when the sun stays up or down all day. */
  rise: number | null;
  set: number | null;
  /** When the sun is highest. */
  noon: number;
  /** Its height then. */
  highest: number;
};

/** Sunrise and sunset of a day, by looking at the sun every ten minutes and then closer. */
export function sunTimes(site: Pick<Site, "latitude" | "longitude" | "timeZone">, day: number): SunTimes {
  const heightAt = (time: number) => sunAt(site, { day, time }).altitude;
  const crossing = (from: number, to: number) => {
    const rising = heightAt(to) > heightAt(from);
    let a = from;
    let b = to;
    for (let i = 0; i < 12; i += 1) {
      const middle = (a + b) / 2;
      if (heightAt(middle) > SUNSET === rising) b = middle;
      else a = middle;
    }
    return Math.round((a + b) / 2);
  };
  const result: SunTimes = { rise: null, set: null, noon: 720, highest: -90 };
  let before = heightAt(0);
  for (let time = 0; time <= 1440; time += 10) {
    const height = heightAt(time);
    if (height > result.highest) {
      result.highest = height;
      result.noon = time;
    }
    if (time > 0 && before <= SUNSET !== height <= SUNSET) result[height > before ? "rise" : "set"] ??= crossing(time - 10, time);
    before = height;
  }
  return result;
}

/** Direction from the room to a point in the sky, in the room's own axes. */
export function skyDirection(place: SunPlace, turn: number): Vec3 {
  const h = place.altitude * RAD;
  const a = (place.azimuth - turn) * RAD;
  return [Math.cos(h) * Math.sin(a), Math.sin(h), -Math.cos(h) * Math.cos(a)];
}

/** Where a full moon stands: opposite the sun. */
export function fullMoon(sun: SunPlace): SunPlace {
  return { altitude: -sun.altitude, azimuth: (sun.azimuth + 180) % 360 };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatDay(day: number) {
  const date = new Date(Date.UTC(YEAR, 0, day));
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** 1110 -> "6:30 PM", or "18:30" with metric units. */
export function formatClock(time: number, metric = false) {
  const minutes = ((Math.round(time) % 1440) + 1440) % 1440;
  const hour = Math.floor(minutes / 60);
  const rest = String(minutes % 60).padStart(2, "0");
  if (metric) return `${String(hour).padStart(2, "0")}:${rest}`;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${rest} ${hour < 12 ? "AM" : "PM"}`;
}
