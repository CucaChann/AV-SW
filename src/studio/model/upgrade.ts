/** Brings rooms that were saved by earlier versions up to date, before they are checked. */
import { DEFAULT_OUTDOORS, DEFAULT_SITE } from "../daylight/daylight";
import { sunAt } from "../daylight/sun";
import { headingOf, wallNormal } from "../scene/frames";
import { WALLS, type Moment, type WallId } from "./types";

type Loose = Record<string, unknown>;

const isLoose = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);

/** Before the sky had a time and a place, it was one of these. */
const OLD_SKIES: Record<string, Partial<Moment>> = {
  night: { time: 22 * 60 },
  dusk: {},
  day: { time: 13 * 60, sky: "overcast" },
  sun: { time: 10 * 60 + 30 },
};

export function upgraded(data: unknown): unknown {
  if (!isLoose(data) || !isLoose(data.view) || "outdoors" in data.view || typeof data.view.exterior !== "string") return data;
  const { exterior, ...view } = data.view;
  const outdoors = { ...DEFAULT_OUTDOORS, ...OLD_SKIES[exterior as string] };
  const turn = exterior === "sun" ? turnToSun(data.elements, outdoors) : 0;
  return { ...data, site: { ...DEFAULT_SITE, turn }, view: { ...view, outdoors } };
}

/** The sun used to shine into whichever wall has the most glass. Turned like this, the room still gets it. */
function turnToSun(elements: unknown, moment: Moment) {
  const glass: Record<WallId, number> = { north: 0, east: 0, south: 0, west: 0 };
  for (const element of Array.isArray(elements) ? elements : []) {
    if (!isLoose(element) || element.kind !== "window" || !isLoose(element.params)) continue;
    const wall = WALLS.find((id) => id === element.wall);
    if (wall) glass[wall] += (Number(element.params.width) || 1) * (Number(element.params.height) || 1);
  }
  const wall = WALLS.reduce((most, id) => (glass[id] > glass[most] ? id : most), "east");
  const [x, , z] = wallNormal(wall);
  const slant = 25;
  return Math.round(sunAt(DEFAULT_SITE, moment).azimuth - headingOf([-x, 0, -z]) - slant + 720) % 360;
}
