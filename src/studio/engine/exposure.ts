/** How bright pictures get: what a photographer sets before pressing the button. */

/** Average luminance of a comfortably lit room in the evening, cd/m². */
export const TYPICAL_LUMINANCE = 9;
/** The eye never gets used to less than this, cd/m²: a room lit by the moon is made visible, one lit by nothing stays black. */
export const DARKEST_ROOM = 0.004;
/** Brightness that a surface of average light gets in the picture. */
const MIDDLE_GRAY = 0.18;

/** Walls that are cut to look in from above are this bright in the picture, whatever the light. Middle gray is 0.18. */
export const CUT_TONE = 0.085;

/** Exposure for a room of this average luminance, cd/m²; `stops` makes the picture brighter. */
export function exposureFor(brightness: number, stops = 0): number {
  // Partly adapts: a goodnight scene should still feel darker than a cleaning scene.
  return (MIDDLE_GRAY / (Math.max(DARKEST_ROOM, brightness) ** 0.7 * TYPICAL_LUMINANCE ** 0.3)) * 2 ** stops;
}

/** Light that surfaces give back in the sun. */
export class SunlitAreas {
  private sum = 0;
  private squares = 0;

  /** Square metres, and the luminance that the sun alone gives them. */
  add(area: number, luminance: number) {
    this.sum += area * luminance;
    this.squares += area * luminance * luminance;
  }

  /** With the patches of another room. */
  join({ sum, squares }: SunlitAreas) {
    this.sum += sum;
    this.squares += squares;
  }

  /** Luminance of the patch. The brightest parts count most, so an edge that the sun only grazes doesn't thin it out. */
  get luminance() {
    return this.sum > 0 ? this.squares / this.sum : 0;
  }

  /** Square metres it would cover if it were equally bright all over. */
  get area() {
    return this.squares > 0 ? this.sum ** 2 / this.squares : 0;
  }
}

/** Stops above middle gray from which film loses what is in the light: the grain of a floor, the joints of tiles. */
const HOLDS = 2.4;
/** Most stops to give away for that. More would leave the room in the dark. */
const MOST = 1.2;

/**
 * Stops to take off for a room with sun in it. Photographers expose for the
 * bright patch on the floor and let the room around it fall a little darker.
 */
export function sunRelief(sunlit: Pick<SunlitAreas, "luminance" | "area">, brightness: number, roomArea: number): number {
  if (sunlit.luminance <= 0 || roomArea <= 0) return 0;
  const over = Math.log2((sunlit.luminance * exposureFor(brightness)) / MIDDLE_GRAY) - HOLDS;
  // A sliver of sun on a window sill may burn out.
  const share = Math.min(1, sunlit.area / roomArea / 0.02);
  return Math.min(MOST, Math.max(0, over * 0.5)) * share;
}

/**
 * The distance to focus on: what most of the middle of the picture shows. A
 * gap between two chairs doesn't put the wall behind them in focus.
 */
export function focusOn(distances: ReadonlyArray<number | null>, otherwise: number): number {
  const found = distances.filter((distance) => distance !== null).sort((a, b) => a - b);
  // Rather the front of a thing than the middle of it.
  return found.length > 0 ? found[Math.floor((found.length - 1) * 0.4)] : otherwise;
}
