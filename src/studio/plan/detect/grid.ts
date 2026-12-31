/** Finds what is near a place without looking at everything. */
import { distance } from "../geometry";
import type { Point } from "../types";

export class Grid<T> {
  private cells = new Map<number, T[]>();

  constructor(private readonly size: number) {}

  private key(x: number, y: number) {
    return (Math.floor(x / this.size) + 32768) * 65536 + (Math.floor(y / this.size) + 32768);
  }

  addAt(item: T, [x, y]: Point) {
    const key = this.key(x, y);
    const cell = this.cells.get(key);
    if (!cell) this.cells.set(key, [item]);
    else if (cell[cell.length - 1] !== item) cell.push(item);
  }

  /** Puts a line into every cell it goes through. */
  addLine(item: T, a: Point, b: Point) {
    const steps = Math.min(4096, Math.ceil(distance(a, b) / (this.size / 2)));
    for (let i = 0; i <= steps; i += 1) {
      const t = steps === 0 ? 0 : i / steps;
      this.addAt(item, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }

  /** Everything within about `reach` of a place, and some more. At most `most` things. */
  near([x, y]: Point, reach: number, most = 4000): Set<T> {
    const found = new Set<T>();
    const around = reach + this.size / 2;
    for (let i = Math.floor((x - around) / this.size); i <= Math.floor((x + around) / this.size); i += 1) {
      for (let j = Math.floor((y - around) / this.size); j <= Math.floor((y + around) / this.size); j += 1) {
        for (const item of this.cells.get((i + 32768) * 65536 + (j + 32768)) ?? []) {
          found.add(item);
          if (found.size >= most) return found;
        }
      }
    }
    return found;
  }
}
