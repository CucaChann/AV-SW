/** Collects what is drawn on a sheet. */
import type { Point } from "../types";
import { aim, angleOf, isMirrored, keepsCircles, put, sizeOf, type Matrix } from "./matrix";
import { DrawingError, type SheetArc, type SheetFill, type SheetLine, type SheetText } from "./types";

/** More than any floor plan has; beyond it computers run out of memory. */
const MOST = 1_500_000;

export type Ink = {
  lines: SheetLine[];
  arcs: SheetArc[];
  fills: SheetFill[];
  texts: SheetText[];
  layers: string[];
};

/** How much is on each list. */
export type Counts = { lines: number; arcs: number; fills: number };

/** An area that hides what lies under it: what is on the lists before `first`, and from `last` on if that is given. */
export type Cover = { outline: Point[]; shade: number; first: Counts; last: Counts | null };

/** Numbers from here on are no places but mistakes of the program that wrote them: a building on a map in millimeters is a tenth as far from zero. */
const NOWHERE = 1e11;

/** Whether all of them are places, which not-a-number isn't either. */
const finite = (points: Point[]) => points.every(([x, y]) => Math.abs(x) < NOWHERE && Math.abs(y) < NOWHERE);

export class Collector implements Ink {
  lines: SheetLine[] = [];
  arcs: SheetArc[] = [];
  fills: SheetFill[] = [];
  texts: SheetText[] = [];
  layers: string[] = [];
  covers: Cover[] = [];
  private places = new Map<string, number>();

  layer(name: string) {
    const known = this.places.get(name);
    if (known !== undefined) return known;
    this.places.set(name, this.layers.length);
    this.layers.push(name);
    return this.layers.length - 1;
  }

  line(a: Point, b: Point, pen: number, layer: number, dashed = false) {
    if (!finite([a, b]) || (a[0] === b[0] && a[1] === b[1])) return;
    this.count();
    this.lines.push(dashed ? { a, b, pen, layer, dashed } : { a, b, pen, layer });
  }

  chain(points: Point[], closed: boolean, pen: number, layer: number, dashed = false) {
    for (let i = 1; i < points.length; i += 1) this.line(points[i - 1], points[i], pen, layer, dashed);
    if (closed && points.length > 2) this.line(points[points.length - 1], points[0], pen, layer, dashed);
  }

  fill(outline: Point[], shade: number, layer: number) {
    if (outline.length < 3 || !finite(outline)) return;
    this.count();
    this.fills.push({ outline, shade, layer });
  }

  counts = (): Counts => ({ lines: this.lines.length, arcs: this.arcs.length, fills: this.fills.length });

  /** Notes that an area hides what has been drawn before it. */
  cover(outline: Point[], shade: number, first = this.counts(), last: Counts | null = null) {
    if (outline.length > 2 && finite(outline)) this.covers.push({ outline, shade, first, last });
  }

  /**
   * Part of a circle in the units of the matrix, from `start` on by `sweep`
   * degrees the way its angles count. Becomes short lines when the matrix
   * squeezes it.
   */
  arc(m: Matrix, center: Point, radius: number, start: number, sweep: number, pen: number, layer: number, dashed = false) {
    if (!(radius > 0) || !Number.isFinite(start + sweep) || sweep === 0) return;
    if (!keepsCircles(m)) {
      this.chain(arcPoints(center, radius, start, sweep).map((p) => put(m, p)), false, pen, layer, dashed);
      return;
    }
    const middle = put(m, center);
    const size = radius * sizeOf(m);
    if (!finite([middle, [size, 0]])) return;
    this.count();
    const circle = { center: middle, radius: size, pen, layer, ...(dashed ? { dashed } : {}) };
    if (Math.abs(sweep) > 360 - 1e-6) {
      this.arcs.push({ ...circle, from: 0, to: 360 });
      return;
    }
    const first = angleOf(aim(m, [Math.cos((start * Math.PI) / 180), Math.sin((start * Math.PI) / 180)]));
    const forward = sweep > 0 !== isMirrored(m);
    const from = ((((forward ? first : first - Math.abs(sweep)) % 360) + 360) % 360);
    this.arcs.push({ ...circle, from, to: from + Math.abs(sweep) });
  }

  text(text: SheetText) {
    if (!text.text || !finite([text.at, [text.width, text.height]]) || !(text.height > 0)) return;
    this.count();
    this.texts.push(text);
  }

  private count() {
    if (this.lines.length + this.arcs.length + this.fills.length + this.texts.length >= MOST) {
      throw new DrawingError("This drawing has too many lines to read here. In your CAD program, turn off layers such as plants and hatches, save a copy and open that.");
    }
  }
}

/** Points along an arc, close enough together to look round. */
export function arcPoints(center: Point, radius: number, start: number, sweep: number, step = 6): Point[] {
  const pieces = Math.max(2, Math.ceil(Math.abs(sweep) / step));
  return Array.from({ length: pieces + 1 }, (_, i): Point => {
    const angle = ((start + (sweep * i) / pieces) * Math.PI) / 180;
    return [center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius];
  });
}
