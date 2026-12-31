/**
 * Walls and doors of AutoCAD Architecture and other programs are objects that
 * nobody else knows. They often carry a picture of themselves for the others:
 * a list of simple drawing steps, each with its size, its kind and its numbers.
 */
import type { Point } from "../types";
import { circleAround } from "./curves";
import type { Entity } from "./dxfGroups";
import { widthOf } from "./dxfText";
import type { Collector } from "./ink";
import { aim, angleOf, put, sameAngle, times, type Matrix } from "./matrix";

/** What is drawn with dark areas inside; same as for hatches. */
const SHADE = 0.15;

/** The bytes of the picture: groups of hexadecimal digits after the one that says how many there are. */
function bytesOf({ codes, values }: Entity): Uint8Array {
  const at = codes.findIndex((code, i) => (code === 92 || code === 160) && codes[i + 1] === 310);
  if (at < 0) return new Uint8Array();
  const bytes: number[] = [];
  const most = Number.parseInt(values[at], 10) || 0;
  for (let i = at + 1; codes[i] === 310 && bytes.length < most; i += 1) {
    const digits = values[i].trim();
    for (let k = 0; k + 1 < digits.length; k += 2) bytes.push(Number.parseInt(digits.slice(k, k + 2), 16));
  }
  return Uint8Array.from(bytes);
}

class Numbers {
  at = 0;
  constructor(private view: DataView) {}

  whole() {
    this.at += 4;
    return this.view.getInt32(this.at - 4, true);
  }
  real() {
    this.at += 8;
    return this.view.getFloat64(this.at - 8, true);
  }
  /** Places have three numbers; a plan needs the first two. */
  place(): [x: number, y: number, z: number] {
    return [this.real(), this.real(), this.real()];
  }
  flat(): Point {
    const [x, y] = this.place();
    return [x, y];
  }
  flats(): Point[] {
    return Array.from({ length: this.whole() }, () => this.flat());
  }
  /** Up to a zero, and on to the next whole number. */
  text(wide: boolean) {
    const codes: number[] = [];
    for (let code = -1; code !== 0; ) {
      code = wide ? this.view.getUint16(this.at, true) : this.view.getUint8(this.at);
      this.at += wide ? 2 : 1;
      if (code) codes.push(code);
    }
    this.at = Math.ceil(this.at / 4) * 4;
    return String.fromCharCode(...codes);
  }
}

/** Draws what an object carries along; false when it carries nothing. `layerAt` gives the number on the sheet for a layer of the file. */
export function drawProxy(entity: Entity, ink: Collector, outer: Matrix, ownLayer: number, layerAt: (index: number) => number | null): boolean {
  const bytes = bytesOf(entity);
  if (bytes.length < 16) return false;
  const all = new DataView(bytes.buffer);
  const stack: Matrix[] = [];
  let m = outer;
  let layer: number | null = ownLayer;
  let filled = false;
  let drawn = false;

  const chain = (points: Point[], closed: boolean) => {
    if (layer !== null) ink.chain(points.map((p) => put(m, p)), closed, 0, layer);
  };
  const arc = (center: Point, radius: number, start: number, sweep: number) => {
    if (layer !== null) ink.arc(m, center, radius, start, sweep, 0, layer);
  };
  const corners = (n: Numbers) => {
    const [a, b, c] = [n.flat(), n.flat(), n.flat()];
    const circle = circleAround([a, b, c]);
    const [start, middle, end] = [a, b, c].map((p) => (circle ? angleOf([p[0] - circle.center[0], p[1] - circle.center[1]]) : 0));
    const on = (from: number, to: number) => (((to - from) % 360) + 360) % 360;
    // Around the way that passes the point in the middle.
    return circle && { ...circle, start, sweep: on(start, middle) < on(start, end) ? on(start, end) : on(start, end) - 360 };
  };
  const words = (text: string, start: Point, direction: Point, height: number, stretch: number) => {
    const size = Math.hypot(...direction) || 1;
    const [dx, dy] = [direction[0] / size, direction[1] / size];
    const width = widthOf(text) * height * (stretch || 1);
    const reading = aim(m, [dx, dy]);
    const [along, up] = [Math.hypot(...reading), Math.hypot(...aim(m, [-dy, dx]))];
    const at = put(m, [start[0] + (dx * width - dy * height) / 2, start[1] + (dy * width + dx * height) / 2]);
    if (layer !== null) ink.text({ text: text.trim(), at, width: width * along, height: height * up, turn: sameAngle(angleOf(reading)), layer });
  };
  /** Bodies are lists of faces; their sides are the lines of a plan. */
  const faces = (points: Point[], sides: number[][]) => sides.forEach((face) => chain(face.map((i) => points[i]).filter(Boolean), true));

  const steps: Record<number, (n: Numbers) => void> = {
    2: (n) => arc(n.flat(), n.real(), 0, 360),
    3: (n) => {
      const circle = corners(n);
      if (circle) arc(circle.center, circle.radius, 0, 360);
    },
    4: (n) => {
      const [center, radius, normal, start, sweep] = [n.flat(), n.real(), n.place(), n.flat(), n.real()];
      arc(center, radius, angleOf(start), ((normal[2] < 0 ? -sweep : sweep) * 180) / Math.PI);
    },
    5: (n) => {
      const round = corners(n);
      if (round) arc(round.center, round.radius, round.start, round.sweep);
    },
    6: (n) => chain(n.flats(), false),
    7: (n) => {
      const points = n.flats();
      if (filled && layer !== null) ink.fill(points.map((p) => put(m, p)), SHADE, layer);
      else chain(points, true);
    },
    8: (n) => {
      const [rows, columns] = [n.whole(), n.whole()];
      const points = Array.from({ length: rows * columns }, () => n.flat());
      const list: number[][] = [];
      for (let i = 0; i + 1 < rows; i += 1) for (let j = 0; j + 1 < columns; j += 1) list.push([i * columns + j, i * columns + j + 1, (i + 1) * columns + j + 1, (i + 1) * columns + j]);
      faces(points, list);
    },
    9: (n) => {
      const points = n.flats();
      const list: number[][] = [];
      for (let left = n.whole(); left > 0; ) {
        const count = Math.abs(n.whole());
        list.push(Array.from({ length: count }, () => n.whole()));
        left -= count + 1;
      }
      faces(points, list);
    },
    10: (n) => {
      const [start, , direction, height, stretch] = [n.flat(), n.place(), n.flat(), n.real(), n.real(), n.real()];
      words(n.text(false), start, direction, height, stretch);
    },
    11: (n) => {
      const [start, , direction, text] = [n.flat(), n.place(), n.flat(), n.text(false), n.whole(), n.whole()];
      words(text, start, direction, n.real(), n.real());
    },
    16: (n) => {
      layer = layerAt(n.whole());
    },
    20: (n) => {
      filled = n.whole() !== 0;
    },
    29: (n) => {
      const v = Array.from({ length: 16 }, () => n.real());
      stack.push(m);
      m = times(m, [v[0], v[4], v[1], v[5], v[3], v[7]]);
    },
    31: () => {
      m = stack.pop() ?? m;
    },
    32: (n) => chain(n.flats(), false),
    36: (n) => {
      const [start, , direction, height, stretch] = [n.flat(), n.place(), n.flat(), n.real(), n.real(), n.real()];
      words(n.text(true), start, direction, height, stretch);
    },
    38: (n) => {
      const [start, , direction, text] = [n.flat(), n.place(), n.flat(), n.text(true), n.whole(), n.whole()];
      words(text, start, direction, n.real(), n.real());
    },
  };
  steps[30] = steps[29];

  for (let at = 8; at + 8 <= bytes.length; ) {
    const [size, kind] = [all.getUint32(at, true), all.getUint32(at + 4, true)];
    if (size < 8 || at + size > bytes.length) break;
    try {
      steps[kind]?.(new Numbers(new DataView(bytes.buffer, at + 8, size - 8)));
    } catch {
      // A step that says more than it holds: the next one starts at its own place.
    }
    if (kind < 14) {
      drawn ||= kind > 1;
      filled = false;
    }
    drawn ||= kind === 32 || kind === 36 || kind === 38;
    at += size;
  }
  return drawn;
}
