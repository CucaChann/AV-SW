/**
 * Published layout advice the placement helpers use.
 *
 * Every number carries the source it was read from, quoted word for word, so the
 * interface can show it. These are manufacturers' and suppliers' recommendations,
 * not code requirements; a person decides whether they suit the room.
 */
import type { Citation } from "../catalog/types";

export type LayoutRule<T = number> = { value: T; text: string; citation: Citation };

const LUCIFER_WALLWASH =
  "https://www.luciferlighting.com/LuciferLighting/media/Lucifer-Lighting-Media/Spec%20Sheets/2%20Series/Lucifer_Lighting_2Series_LED_Wallwash.pdf?ext=.pdf";
const LUTRON_D2_GUIDE = "https://assets.lutron.com/a/documents/048852.pdf";
const LIGHTING_TERMS = "https://www.lightology.com/pdfs/resources/lighting_glossary.pdf";

/** Distance from the wall for a row of wall washers, inches. */
export const WALL_WASH_SETBACK_IN: LayoutRule = {
  value: 36,
  text: "Start 36 in from the wall and 36 in apart",
  citation: {
    title: "Lucifer Lighting, 2 Series LED Wallwash spec sheet",
    url: LUCIFER_WALLWASH,
    locator: "p.11 spacing note",
    excerpt: "Recommended fixture spacing is 36” on center with 36” setback from wall plane.",
  },
};

/** Spacing divided by setback above which light at the top of the wall turns scalloped. */
export const WALL_WASH_SPACING_RATIO: LayoutRule = {
  value: 1,
  text: "Keep the spacing no wider than the setback. At a 2 ft setback and 4 ft spacing, the top of the wall drops from 24 to 10 fc between fixtures",
  citation: {
    title: "Lutron, D2 Downlight Design Guide (Application Note #852)",
    url: LUTRON_D2_GUIDE,
    locator: "p.28 table, 2 ft setback, 1 ft below the ceiling",
    excerpt: "1 ft (0.305 m) 34 32 34 26 18 26 24 10 24",
  },
};

/** Angle from straight down for light on art, degrees. */
export const ART_AIMING_DEG: LayoutRule = {
  value: 30,
  text: "Aim at art 30 degrees from straight down",
  citation: {
    title: "American Lighting Association, Residential Lighting glossary",
    url: "https://www.lightology.com/pdfs/resources/glossary.pdf",
    locator: "p.G-1 Aiming Angle",
    excerpt: "The aiming angle is calculated from vertical, or nadir. An aiming angle of 30 degrees is effective for paintings and sculpture.",
  },
};

export const ART_AIM_AT_CENTER: LayoutRule<true> = {
  value: true,
  text: "Aim the center of the beam at the center of the piece",
  citation: {
    title: "Visual Comfort, Home Art Lighting",
    url: "https://www.visualcomfort.com/inspiration/art-lighting-techniques-to-showcase-your-home-collection/",
    locator: "Ceiling Mounted Fixtures",
    excerpt: "When placing the fixture, be sure that the center of the beam is aligned with the center of the piece you are showcasing.",
  },
};

export const LARGE_ART_TWO_LIGHTS: LayoutRule<2> = {
  value: 2,
  text: "Cross the beams of two fixtures on large pieces",
  citation: {
    title: "Lightology, Q&A with Artist Kim Curtis: How to Light Artwork",
    url: "https://www.lightology.com/index.php?module=how_to&sub=kim-curtis-artwork-lighting",
    locator: "How to light artwork",
    excerpt: "For larger artworks, try two cans and cross beams to get a nice, even light on the piece.",
  },
};

/** Height of the surface people work at, inches. */
export const WORK_PLANE_IN: LayoutRule = {
  value: 30,
  text: "Spacing is worked out for a table-height surface, 30 in above the floor",
  citation: {
    title: "Lighting Terms and Concepts (hosted by Lightology)",
    url: LIGHTING_TERMS,
    locator: "p.8 WORK PLANE",
    excerpt:
      "unless otherwise indicated, it is assumed to be a horizontal plane 30 inches above the floor (table-top height) having the same area as the floor.",
  },
};

export const SPACING_CRITERION: LayoutRule<null> = {
  value: null,
  text: "Downlights stay even up to the spacing criterion times the height above the work plane",
  citation: {
    title: "Lighting Terms and Concepts (hosted by Lightology)",
    url: LIGHTING_TERMS,
    locator: "p.7 SPACING TO MOUNTING HEIGHT RATIO",
    excerpt: "Ratio of fixture spacing (distance apart) to mounting height above the work plane; sometimes called spacing criterion.",
  },
};

const PLACING_DOWNLIGHTS: Citation = {
  title: "Visual Comfort, Recessed Lighting: The Modern Way to Brighten Your Home",
  url: "https://www.visualcomfort.com/inspiration/recessed-lighting-the-modern-way-to-brighten-your-home/",
  locator: "Guidelines for Placement and Spacing",
  excerpt:
    "A good starting point is to place one recessed light per every 4-6 feet of ceiling space, with 2-5 feet of space between them, while keeping the fixtures 24 inches from walls or cabinets.",
};

/** Distance between general downlights to choose the beam for, feet: near the wide end, because every light more is one more hole in the ceiling. */
export const DOWNLIGHT_SPACING_FT: LayoutRule = { value: 5.5, text: "One general downlight every 4 to 6 ft", citation: PLACING_DOWNLIGHTS };

/** Closest a general downlight sits to a wall, inches. */
export const DOWNLIGHT_WALL_OFFSET_IN: LayoutRule = {
  value: 24,
  text: "Keep general downlights 24 in off the walls",
  citation: PLACING_DOWNLIGHTS,
};

export const GENERAL_BEAM_DEG: LayoutRule = {
  value: 40,
  text: "Use a 40 degree beam for general light",
  citation: {
    title: "Lutron, D2 Downlight Design Guide (Application Note #852)",
    url: LUTRON_D2_GUIDE,
    locator: "p.19 beam spread",
    excerpt: "The 40° beam spread is the most common option. It is normally used in general lighting applications with standard ceiling heights.",
  },
};

/** Furthest a grazing fixture sits from the surface it grazes, inches. */
export const GRAZE_SETBACK_IN: LayoutRule = {
  value: 12,
  text: "Graze textured walls from 12 in or less",
  citation: {
    title: "QTL, The Art of Grazing",
    url: "https://www.qtl.lighting/blog/the-art-of-grazing/",
    locator: "first paragraph",
    excerpt: "The fixture is typically positioned 12” or less from the wall and accentuates textured vertical surfaces by exaggerating their shadows.",
  },
};
