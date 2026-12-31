/**
 * Learns where the light in a room comes from.
 *
 * In a room with a cove, most of the light on the walls comes from a thin
 * bright band around the ceiling. Rays sent alike in all directions rarely find
 * it, and the picture stays grainy. So for each part of the room this remembers
 * how bright it was in which direction, and sends more rays where it pays.
 * Each ray then counts for less in return, so the average stays the same.
 */
import type { Boxes } from "./boxes";
import { OUT } from "./sampling";

/** Directions are told apart by two random numbers between 0 and 1: so many steps for each of them. */
const ROWS = 8;
const COLUMNS = 16;
const CELLS = ROWS * COLUMNS;
/** Share of rays that still go anywhere, so that nothing is missed. */
const ANYWHERE = 0.3;
/** Rays after which the first conclusions are drawn, and the most that are learned from. */
const FIRST = 96;
const LAST = 1 << 16;

type Place = {
  rays: number;
  /** Number of rays at which to draw conclusions again. */
  next: number;
  /** For every direction: squares of the brightness, and rays that went there. */
  bright: Float32Array;
  sent: Float32Array;
  /** How much likelier than usual a direction is. Null while nothing is known. */
  likely: Float32Array | null;
  /** The same added up along each row, and over the rows. */
  along: Float32Array;
  down: Float32Array;
};

export type Guide = {
  /**
   * Turns two even random numbers for a surface into two that lead to brighter
   * directions, in `OUT`. Returns how much likelier these are than usual.
   */
  aim(side: number, a: number, b: number): number;
  /** What the ray that went there has found. */
  learn(brightness: number): void;
};

export function createGuide({ sides }: Boxes): Guide {
  const places: Array<Place | undefined> = new Array(sides);
  let place: Place;
  let cell = 0;

  const conclude = (from: Place) => {
    const { bright, sent } = from;
    const likely = from.likely ?? new Float32Array(CELLS);
    let average = 0;
    for (let i = 0; i < CELLS; i += 1) average += bright[i];
    average /= from.rays;
    if (!(average > 0)) return;
    let total = 0;
    for (let i = 0; i < CELLS; i += 1) {
      // Directions with few rays are taken to be ordinary.
      likely[i] = Math.sqrt((bright[i] + average * 2) / (sent[i] + 2));
      total += likely[i];
    }
    for (let i = 0; i < CELLS; i += 1) likely[i] = ANYWHERE + ((1 - ANYWHERE) * likely[i] * CELLS) / total;
    let rows = 0;
    for (let row = 0; row < ROWS; row += 1) {
      let sum = 0;
      for (let column = 0; column < COLUMNS; column += 1) {
        sum += likely[row * COLUMNS + column];
        from.along[row * COLUMNS + column] = sum;
      }
      rows += sum;
      from.down[row] = rows;
    }
    from.likely = likely;
  };

  return {
    aim(side, a, b) {
      let at = places[side];
      if (!at) {
        at = {
          rays: 0,
          next: FIRST,
          bright: new Float32Array(CELLS),
          sent: new Float32Array(CELLS),
          likely: null,
          along: new Float32Array(CELLS),
          down: new Float32Array(ROWS),
        };
        places[side] = at;
      }
      place = at;
      const { likely, along, down } = at;
      if (!likely) {
        cell = Math.min(ROWS - 1, Math.floor(a * ROWS)) * COLUMNS + Math.min(COLUMNS - 1, Math.floor(b * COLUMNS));
        OUT[0] = a;
        OUT[1] = b;
        return 1;
      }
      // First a row, then a direction in it, both as often as they are likely. What is left of the numbers says where in it.
      let goal = a * down[ROWS - 1];
      let row = 0;
      while (row < ROWS - 1 && down[row] <= goal) row += 1;
      const above = row > 0 ? down[row - 1] : 0;
      OUT[0] = Math.min(0.9999999, (row + Math.min(1, (goal - above) / (down[row] - above))) / ROWS);
      const first = row * COLUMNS;
      goal = b * along[first + COLUMNS - 1];
      let column = 0;
      while (column < COLUMNS - 1 && along[first + column] <= goal) column += 1;
      const before = column > 0 ? along[first + column - 1] : 0;
      OUT[1] = Math.min(0.9999999, (column + Math.min(1, (goal - before) / (along[first + column] - before))) / COLUMNS);
      cell = first + column;
      return likely[cell];
    },
    learn(brightness) {
      if (place.rays >= LAST) return;
      place.bright[cell] += brightness * brightness;
      place.sent[cell] += 1;
      place.rays += 1;
      if (place.rays < place.next) return;
      place.next *= 2;
      conclude(place);
    },
  };
}
