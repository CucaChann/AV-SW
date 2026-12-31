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

const finite = (points: Point[]) => points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y));

export class Collector implements Ink {
  lines: SheetLine[] = [];
  arcs: SheetArc[] = [];
  fills: SheetFill[] = [];
  texts: SheetText[] = [];
  layers: string[] = [];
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

  /**
   * Part of a circle in the units of the matrix, from `start` on by `sweep`
   * degrees the way its angles count. Becomes short lines when the matrix
   * squeezes it, or when it is dashed, which arcs can't say.
   */
  arc(m: Matrix, center: Point, radius: number, start: number, sweep: number, pen: number, layer: number, dashed = false) {
    if (!(radius > 0) || !Number.isFinite(start + sweep) || sweep === 0) return;
    if (dashed || !keepsCircles(m)) {
      this.chain(arcPoints(center, radius, start, sweep).map((p) => put(m, p)), false, pen, layer, dashed);
      return;
    }
    const middle = put(m, center);
    if (!finite([middle])) return;
    this.count();
    const size = radius * sizeOf(m);
    if (Math.abs(sweep) > 360 - 1e-6) {
      this.arcs.push({ center: middle, radius: size, from: 0, to: 360, pen, layer });
      return;
    }
    const first = angleOf(aim(m, [Math.cos((start * Math.PI) / 180), Math.sin((start * Math.PI) / 180)]));
    const forward = sweep > 0 !== isMirrored(m);
    const from = ((((forward ? first : first - Math.abs(sweep)) % 360) + 360) % 360);
    this.arcs.push({ center: middle, radius: size, from, to: from + Math.abs(sweep), pen, layer });
  }

  text(text: SheetText) {
    if (!text.text || !finite([text.at]) || !(text.height > 0)) return;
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
