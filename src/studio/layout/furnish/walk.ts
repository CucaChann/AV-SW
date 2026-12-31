/** Where people can walk in a room and in what it is open to, on a grid. */
import { boundsOf, distanceToSegment } from "../../plan/geometry";
import type { Point } from "../../plan/types";
import { isIn, type Space } from "../../scene/shell";
import { distanceTo, type Shape } from "./shapes";

/** Half of the narrowest way, with a little to spare for the grid, metres. */
const HALF_WAY = 0.365;
const CELL = 0.1;
/** From the middle of a way, this far past its edge is within reach of a hand. */
const AT_HAND = 0.35;
/** Floor that may be cut off from the rest, square metres: a corner behind a chair, but no part of a room. */
const LOST = 0.5;

export class Walk {
  private readonly left: number;
  private readonly top: number;
  private readonly across: number;
  private readonly down: number;
  /** 1 where a person can be, as far as walls go. */
  private readonly open: Uint8Array;
  private readonly blocked: Uint8Array;
  /** 1 where people got to from the doors before anything was added. */
  private readonly reached: Uint8Array;

  constructor(spaces: readonly Space[]) {
    const { left, top, right, bottom } = boundsOf(spaces.flatMap(({ outline }) => outline));
    [this.left, this.top] = [left + CELL / 2, top + CELL / 2];
    [this.across, this.down] = [Math.ceil((right - left) / CELL), Math.ceil((bottom - top) / CELL)];
    this.open = new Uint8Array(this.across * this.down);
    this.blocked = new Uint8Array(this.across * this.down);
    this.reached = new Uint8Array(this.across * this.down);
    const walls = spaces.flatMap(({ faces }) => faces);
    for (let i = 0; i < this.open.length; i += 1) {
      const p = this.at(i);
      this.open[i] = spaces.some((space) => isIn(space, p)) && !walls.some(({ a, b }) => distanceToSegment(a, b, p) < HALF_WAY) ? 1 : 0;
    }
  }

  private at(cell: number): Point {
    return [this.left + (cell % this.across) * CELL, this.top + Math.floor(cell / this.across) * CELL];
  }

  /** Cells whose middle is this close to a shape. */
  private near(shape: Shape, reach: number): number[] {
    const { left, top, right, bottom } = boundsOf(shape);
    const cells: number[] = [];
    const [x0, x1] = [Math.max(0, Math.ceil((left - reach - this.left) / CELL)), Math.min(this.across - 1, Math.floor((right + reach - this.left) / CELL))];
    const [z0, z1] = [Math.max(0, Math.ceil((top - reach - this.top) / CELL)), Math.min(this.down - 1, Math.floor((bottom + reach - this.top) / CELL))];
    for (let j = z0; j <= z1; j += 1) for (let i = x0; i <= x1; i += 1) if (distanceTo(shape, [this.left + i * CELL, this.top + j * CELL]) < reach) cells.push(j * this.across + i);
    return cells;
  }

  now() {
    return this.blocked.slice();
  }

  backTo(blocked: Uint8Array) {
    this.blocked.set(blocked);
  }

  /** Puts something in the way. */
  block(shapes: readonly Shape[]) {
    for (const shape of shapes) for (const cell of this.near(shape, HALF_WAY)) this.blocked[cell] = 1;
  }

  /** Connected parts of the floor with these things added: a number for each cell, 0 where nobody can be. */
  private parts(added: readonly Shape[]) {
    const label = new Uint16Array(this.open.length);
    const taken = new Uint8Array(this.blocked);
    for (const shape of added) for (const cell of this.near(shape, HALF_WAY)) taken[cell] = 1;
    const free = (cell: number) => this.open[cell] === 1 && taken[cell] === 0 && label[cell] === 0;
    let count = 0;
    const queue: number[] = [];
    for (let start = 0; start < label.length; start += 1) {
      if (!free(start)) continue;
      count += 1;
      label[start] = count;
      queue.push(start);
      while (queue.length > 0) {
        const cell = queue.pop()!;
        const x = cell % this.across;
        for (const next of [x > 0 ? cell - 1 : -1, x < this.across - 1 ? cell + 1 : -1, cell - this.across, cell + this.across]) {
          if (next < 0 || next >= label.length || !free(next)) continue;
          label[next] = count;
          queue.push(next);
        }
      }
    }
    return label;
  }

  private labelsAt(label: Uint16Array, shape: Shape, reach: number) {
    const found = new Set<number>();
    for (const cell of this.near(shape, reach)) if (label[cell] > 0) found.add(label[cell]);
    return found;
  }

  /** Those of the places that can be reached from each other, as the room is now: the largest group of them. It stays that way from here on. */
  connected(places: readonly Shape[]): Shape[] {
    const label = this.parts([]);
    const labels = places.map((place) => this.labelsAt(label, place, 0.02));
    const all = [...new Set(labels.flatMap((found) => [...found]))];
    const groups = all.map((part) => ({ part, own: places.filter((_, i) => labels[i].has(part)) }));
    const [most] = groups.sort((one, two) => two.own.length - one.own.length);
    if (!most) return [];
    label.forEach((part, cell) => (this.reached[cell] = part === most.part ? 1 : 0));
    return most.own;
  }

  /** Floor that people got to before and that is apart from a part of it now, square metres. */
  private lost(label: Uint16Array, part: number) {
    let cells = 0;
    for (let cell = 0; cell < label.length; cell += 1) if (label[cell] > 0 && label[cell] !== part && this.reached[cell] === 1) cells += 1;
    return cells * CELL * CELL;
  }

  /** Whether people still get from each of the places to all others, to every part of the room and up to the main pieces, with more things in the way. */
  allows(added: readonly Shape[], places: readonly Shape[], pieces: readonly Shape[]) {
    if (places.length === 0 && pieces.length === 0) return true;
    const label = this.parts(added);
    const wanted = [...places.map((place) => this.labelsAt(label, place, 0.02)), ...pieces.map((piece) => this.labelsAt(label, piece, HALF_WAY + AT_HAND))];
    return [...wanted[0]].some((part) => wanted.every((found) => found.has(part)) && this.lost(label, part) <= LOST);
  }
}
