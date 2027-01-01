/** Finds what is near a place without looking at everything. */
import { distance } from "../geometry";
import type { Point } from "../types";

export class Grid<T> {
  private cells = new Map<number, T[]>();
  /** The first and the last column and row with something in them. */
  private left = Infinity;
  private right = -Infinity;
  private top = Infinity;
  private bottom = -Infinity;

  constructor(private readonly size: number) {}

  private place(value: number) {
    return Math.floor(value / this.size);
  }

  private key(column: number, row: number) {
    return (column + 32768) * 65536 + (row + 32768);
  }

  addAt(item: T, [x, y]: Point) {
    const column = this.place(x);
    const row = this.place(y);
    this.left = Math.min(this.left, column);
    this.right = Math.max(this.right, column);
    this.top = Math.min(this.top, row);
    this.bottom = Math.max(this.bottom, row);
    const key = this.key(column, row);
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
    const right = Math.min(this.right, this.place(x + around));
    const bottom = Math.min(this.bottom, this.place(y + around));
    for (let column = Math.max(this.left, this.place(x - around)); column <= right; column += 1) {
      for (let row = Math.max(this.top, this.place(y - around)); row <= bottom; row += 1) {
        for (const item of this.cells.get(this.key(column, row)) ?? []) {
          found.add(item);
          if (found.size >= most) return found;
        }
      }
    }
    return found;
  }
}
