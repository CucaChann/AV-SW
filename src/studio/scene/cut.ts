/** Cuts the grid of a floor or a ceiling along the walls of a room that isn't square. */

/** A closed outline, as points along the two directions of a flat surface. */
export type Loop = ReadonlyArray<readonly [number, number]>;
/** One line of an outline: x and y of both ends. */
type Edge = readonly [x0: number, y0: number, x1: number, y1: number];

const NOTHING = 1e-6;

/** Both ends of a piece at one height. */
type Side = { y: number; left: number; right: number };

/** How much one line leans more than another, as the sideways distance between them where they end. */
const bend = (a: Side, b: Side, c: Side, side: "left" | "right") => c[side] - b[side] - ((b[side] - a[side]) * (c.y - b.y)) / (b.y - a.y);

/** Whether a piece can go on to another height and stay convex. */
function goesOn(piece: Side[], from: Side, to: Side) {
  const [before, last] = piece.slice(-2);
  const meets = Math.abs(last.y - from.y) < NOTHING && Math.abs(last.left - from.left) < NOTHING && Math.abs(last.right - from.right) < NOTHING;
  return meets && bend(before, last, to, "left") > -NOTHING && bend(before, last, to, "right") < NOTHING;
}

/** The corners of a piece counter-clockwise, without those on a straight line between two others. */
function around(piece: Side[]): Array<[number, number]> {
  const isCorner = (i: number, side: "left" | "right") => i === 0 || i === piece.length - 1 || Math.abs(bend(piece[i - 1], piece[i], piece[i + 1], side)) > NOTHING;
  const up = (side: "left" | "right") => piece.flatMap((at, i): Array<[number, number]> => (isCorner(i, side) ? [[at[side], at.y]] : []));
  const corners = [...up("right"), ...up("left").reverse()];
  return corners.filter(([x, y], i) => {
    const [px, py] = corners[(i + corners.length - 1) % corners.length];
    return Math.abs(x - px) > NOTHING || Math.abs(y - py) > NOTHING;
  });
}

export class Outline {
  private readonly edges: Edge[];
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;

  /** An outline inside another one cuts a hole in it. */
  constructor(loops: readonly Loop[]) {
    this.edges = loops.flatMap((loop) => loop.map(([x, y], i): Edge => [x, y, ...loop[(i + 1) % loop.length]]));
    const xs = this.edges.map(([x]) => x);
    const ys = this.edges.map(([, y]) => y);
    [this.left, this.right] = [Math.min(...xs), Math.max(...xs)];
    [this.bottom, this.top] = [Math.min(...ys), Math.max(...ys)];
  }

  /** Whether a rectangle is anywhere near. */
  touches(x0: number, y0: number, x1: number, y1: number) {
    return x1 > this.left && x0 < this.right && y1 > this.bottom && y0 < this.top;
  }

  /** Lines of the outline that run straight up or straight across through a rectangle: a grid with lines there needs no cutting. */
  linesThrough(x0: number, y0: number, x1: number, y1: number): { xs: number[]; ys: number[] } {
    const xs = new Set<number>();
    const ys = new Set<number>();
    for (const [ax, ay, bx, by] of this.edges) {
      const overlaps = Math.max(ax, bx) > x0 && Math.min(ax, bx) < x1 && Math.max(ay, by) > y0 && Math.min(ay, by) < y1;
      if (Math.abs(ax - bx) < NOTHING && ax > x0 && ax < x1 && Math.max(ay, by) > y0 && Math.min(ay, by) < y1) xs.add(ax);
      else if (Math.abs(ay - by) < NOTHING && ay > y0 && ay < y1 && Math.max(ax, bx) > x0 && Math.min(ax, bx) < x1) ys.add(ay);
      else if (!overlaps) continue;
    }
    return { xs: [...xs], ys: [...ys] };
  }

  /**
   * Sorts the cells of a grid: which are inside, and which an outline runs
   * through. Cells count along x first.
   */
  sort(xs: number[], ys: number[]): { inside: Uint8Array; cut: Uint8Array } {
    const columns = xs.length - 1;
    const rows = ys.length - 1;
    const cut = new Uint8Array(columns * rows);
    const inside = new Uint8Array(columns * rows);
    const near = this.edges.filter(([, ay, , by]) => Math.max(ay, by) >= ys[0] && Math.min(ay, by) <= ys[rows]);
    for (let j = 0; j < rows; j += 1) {
      const [low, high] = [ys[j], ys[j + 1]];
      for (const [ax, ay, bx, by] of near) {
        const from = Math.max(low, Math.min(ay, by));
        const to = Math.min(high, Math.max(ay, by));
        const flat = Math.abs(ay - by) < NOTHING;
        if (flat ? ay < low + NOTHING || ay > high - NOTHING : to - from < NOTHING) continue;
        const at = (y: number) => ax + ((bx - ax) * (y - ay)) / (by - ay);
        const [p, q] = flat ? [ax, bx] : [at(from), at(to)];
        const [x0, x1] = p < q ? [p, q] : [q, p];
        for (let i = 0; i < columns; i += 1) if (x1 > xs[i] + NOTHING && x0 < xs[i + 1] - NOTHING) cut[j * columns + i] = 1;
      }
      const stops = this.crossings((low + high) / 2, near);
      for (let i = 0; i < columns; i += 1) {
        if (cut[j * columns + i] === 1) continue;
        const middle = (xs[i] + xs[i + 1]) / 2;
        if (stops.filter((x) => x < middle).length % 2 === 1) inside[j * columns + i] = 1;
      }
    }
    return { inside, cut };
  }

  /** What is inside of a rectangle, in convex pieces that run counter-clockwise with y up. */
  cutOut(x0: number, y0: number, x1: number, y1: number): Array<Array<[number, number]>> {
    // Between two of these heights no line of the outline ends or leaves through a side.
    const heights = [y0, y1];
    for (const [ax, ay, bx, by] of this.edges) {
      if (ay > y0 && ay < y1) heights.push(ay);
      for (const x of [x0, x1]) if (Math.min(ax, bx) < x && Math.max(ax, bx) > x) heights.push(ay + ((by - ay) * (x - ax)) / (bx - ax));
    }
    const steps = heights.filter((y) => y >= y0 && y <= y1).sort((a, b) => a - b).filter((y, i, all) => i === 0 || y - all[i - 1] > NOTHING);
    const pieces: Side[][] = [];
    const held = (x: number) => Math.min(x1, Math.max(x0, x));
    for (let k = 0; k + 1 < steps.length; k += 1) {
      const [low, high] = [steps[k], steps[k + 1]];
      const middle = (low + high) / 2;
      const crossing = this.edges.filter(([, ay, , by]) => ay < middle !== by < middle);
      const at = ([ax, ay, bx, by]: Edge, y: number) => ax + ((bx - ax) * (y - ay)) / (by - ay);
      crossing.sort((a, b) => at(a, middle) - at(b, middle));
      for (let i = 0; i + 1 < crossing.length; i += 2) {
        const [left, right] = [crossing[i], crossing[i + 1]];
        const [bottom, top]: Side[] = [
          { y: low, left: held(at(left, low)), right: held(at(right, low)) },
          { y: high, left: held(at(left, high)), right: held(at(right, high)) },
        ];
        // What goes on above another piece becomes one with it. Else there would be corners on the sides of this rectangle that the next one doesn't have.
        const below = pieces.find((piece) => goesOn(piece, bottom, top));
        if (below) below.push(top);
        else pieces.push([bottom, top]);
      }
    }
    return pieces.map(around).filter((corners) => corners.length > 2);
  }

  private crossings(y: number, edges = this.edges) {
    return edges.filter(([, ay, , by]) => ay < y !== by < y).map(([ax, ay, bx, by]) => ax + ((bx - ax) * (y - ay)) / (by - ay));
  }
}
