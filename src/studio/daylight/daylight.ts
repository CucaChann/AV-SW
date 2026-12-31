/** The daylight of a room: its sky, and what of it falls on windows that look one way or another. */
import type { LightingScene, Moment, Site, StudioDocument } from "../model/types";
import { luminanceOf, unitLuminance, type Rgb } from "../photometry/color";
import { BANDS, skyAt, windowLight, type Band, type Sky } from "./sky";

/** Lux on the glass, and the color of that with luminance 1. */
export type BandLight = { lux: number; color: Rgb };

export type Daylight = {
  sky: Sky;
  /** What falls on glass that looks this way, in degrees clockwise from the top of the plan. */
  onGlass: (heading: number) => Record<Band, BandLight>;
};

/** The time and sky a scene shows: its own, or else the room's. */
export function outdoorsOf(document: StudioDocument, scene?: LightingScene): Moment {
  const shown = scene ?? document.scenes.find((item) => item.id === document.activeSceneId);
  return shown?.outdoors ?? document.view.outdoors;
}

const known = new Map<string, Daylight>();

export function daylightAt(site: Site, moment: Moment): Daylight {
  const key = [site.latitude, site.longitude, site.timeZone, site.turn, moment.day, moment.time, moment.sky, moment.moon].join("|");
  const found = known.get(key);
  if (found) return found;
  const sky = skyAt(site, moment);
  const walls = new Map<number, Record<Band, BandLight>>();
  const onGlass = (heading: number) => {
    const seen = walls.get(heading);
    if (seen) return seen;
    const light = windowLight(sky, heading);
    const bands = Object.fromEntries(
      BANDS.map((band) => {
        const lux = luminanceOf(light[band]);
        return [band, { lux, color: lux > 0 ? unitLuminance(light[band].map((value) => value / lux) as Rgb) : [1, 1, 1] }];
      }),
    ) as Record<Band, BandLight>;
    walls.set(heading, bands);
    return bands;
  };
  const daylight: Daylight = { sky, onGlass };
  if (known.size > 24) known.delete(known.keys().next().value!);
  known.set(key, daylight);
  return daylight;
}

export const daylightOf = (document: StudioDocument, scene?: LightingScene) => daylightAt(document.site, outdoorsOf(document, scene));

/** New York: where a room stands until someone says otherwise. */
export const DEFAULT_SITE: Site = { name: "New York", latitude: 40.7, longitude: -74, timeZone: "America/New_York", turn: 0 };

/** The blue hour on the first day of autumn: lamps look their best, and there is still something to see outside. */
export const DEFAULT_OUTDOORS: Moment = { day: 265, time: 19 * 60 + 15, sky: "clear", moon: false };
