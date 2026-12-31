/** Times of day people name, worked out from the sun of that day and place, and words for directions. */
import type { Moment, Site, SkyType, StudioDocument, WallId } from "../model/types";
import { headingOf, wallNormal } from "../scene/frames";
import { formatClock, formatDay, sunAt, sunTimes } from "./sun";

export type NamedTime = { id: "morning" | "midday" | "afternoon" | "golden" | "blue" | "night"; label: string; /** Minutes after midnight. */ time: number };

type Place = Pick<Site, "latitude" | "longitude" | "timeZone">;

const LAST = 1439;
/** Lamps have their best hour while the sun is this far below the horizon: the sky is still blue, and about as bright as the room. */
const BLUE_HOUR = -5;
/** Below this the sky is dark to the eye. */
const DARK = -12;

export function namedTimes(site: Place, day: number): NamedTime[] {
  const { rise, set, noon } = sunTimes(site, day);
  const heightAt = (time: number) => sunAt(site, { day, time }).altitude;
  /** First time from `start` on that the sun is below a height; null when that never happens before midnight. */
  const below = (height: number, start: number) => {
    for (let time = start; time <= LAST; time += 2) if (heightAt(time) < height) return time;
    return null;
  };
  // In the far north the sun may set after midnight, and on some days not at all.
  const evening = set !== null && set > noon ? set : null;
  const late = 22 * 60 + 30;
  return [
    { id: "morning", label: "Morning", time: rise === null || rise + 45 > noon ? Math.min(8 * 60, noon) : rise + 45 },
    { id: "midday", label: "Midday", time: noon },
    { id: "golden", label: "Golden hour", time: evening === null ? 20 * 60 : Math.max(noon, evening - 40) },
    { id: "blue", label: "Blue hour", time: (evening === null ? null : below(BLUE_HOUR, evening)) ?? 21 * 60 + 30 },
    { id: "night", label: "Night", time: below(DARK, late) ?? LAST },
  ];
}

/** A day in six pictures: the named times with the afternoon between them. */
export function dayInPictures(site: Place, day: number): NamedTime[] {
  const [morning, midday, golden, ...late] = namedTimes(site, day);
  return [morning, midday, { id: "afternoon", label: "Afternoon", time: Math.round((midday.time + golden.time) / 2) }, golden, ...late];
}

export const SKY_NAMES: Record<SkyType, string> = { clear: "Clear", partly: "Partly cloudy", overcast: "Overcast" };

/** "7:15 PM, partly cloudy" */
export const momentText = ({ time, sky }: Moment, metric: boolean) => `${formatClock(time, metric)}, ${SKY_NAMES[sky].toLowerCase()}`;

/** "New York, Sep 22" */
export const occasionText = ({ name }: Site, { day }: Moment) => `${name}, ${formatDay(day)}`;

const COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

/** 225 -> "southwest". */
export const compassName = (heading: number) => COMPASS[Math.round((((heading % 360) + 360) % 360) / 45) % 8];

/** Which way the windows look, the wall with the most glass first. */
export function windowsFace({ elements, site }: Pick<StudioDocument, "elements" | "site">): string[] {
  const glass = new Map<WallId, number>();
  for (const element of elements) {
    if (element.kind !== "window" || !element.wall) continue;
    glass.set(element.wall, (glass.get(element.wall) ?? 0) + (Number(element.params.width) || 1) * (Number(element.params.height) || 1));
  }
  const names = [...glass]
    .sort((a, b) => b[1] - a[1])
    .map(([wall]) => {
      const [x, , z] = wallNormal(wall);
      return compassName(headingOf([-x, 0, -z]) + site.turn);
    });
  return [...new Set(names)];
}

/** What a time and sky look like, for its symbol. */
export function lookOf(site: Place, moment: Moment): "day" | "cloudy" | "twilight" | "night" {
  const { altitude } = sunAt(site, moment);
  if (altitude < -9) return "night";
  if (altitude < 6) return "twilight";
  return moment.sky === "overcast" ? "cloudy" : "day";
}
