/** Finds what lies around a sheet of paper that was photographed on a table, in a grid of light levels. */

import { opened } from "./mask";

type Grid = { columns: number; rows: number };
type Cell = [x: number, y: number];

const SHEET = 1;
const OUTSIDE = 2;

/** The squares beside, above and below one. */
function beside(i: number, { columns, rows }: Grid) {
  const x = i % columns;
  return [x > 0 ? i - 1 : -1, x < columns - 1 ? i + 1 : -1, i - columns, i + columns < columns * rows ? i + columns : -1].filter((k) => k >= 0);
}

/** Marks everything connected with `start` that is wanted, and says how many squares that are. */
function flood(marks: Uint8Array, start: number, mark: number, grid: Grid, wanted: (i: number) => boolean) {
  const stack = [start];
  marks[start] = mark;
  let count = 0;
  while (stack.length > 0) {
    const i = stack.pop()!;
    count += 1;
    for (const next of beside(i, grid)) {
      if (marks[next] || !wanted(next)) continue;
      marks[next] = mark;
      stack.push(next);
    }
  }
  return count;
}

/** One side of the smallest shape without corners inward around points that are sorted. */
function half(points: Cell[]) {
  const hull: Cell[] = [];
  for (const p of points) {
    while (hull.length > 1) {
      const [a, b] = hull.slice(-2);
      if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
      hull.pop();
    }
    hull.push(p);
  }
  return hull.slice(0, -1);
}

/** How large a shape would be without its corners inward. */
function filledOut(marks: Uint8Array, { columns, rows }: Grid) {
  const edge: Cell[] = [];
  for (let y = 0; y < rows; y += 1) {
    const row = marks.subarray(y * columns, (y + 1) * columns);
    const [first, last] = [row.indexOf(SHEET), row.lastIndexOf(SHEET) + 1];
    if (first >= 0) edge.push([first, y], [last, y], [first, y + 1], [last, y + 1]);
  }
  edge.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull = [...half(edge), ...half(edge.reverse())];
  return Math.abs(hull.reduce((sum, [x, y], i) => sum + x * hull[(i + 1) % hull.length][1] - y * hull[(i + 1) % hull.length][0], 0)) / 2;
}

/**
 * Whether the light drops at once along most of the edge, and doesn't rise again
 * further out: a shadow fades, and a home with dark walls has a lighter garden.
 */
function hasEdge(marks: Uint8Array, levels: Float32Array, grid: Grid) {
  let [all, sharp, near, far] = [0, 0, 0, 0];
  for (let i = 0; i < marks.length; i += 1) {
    if (marks[i] !== OUTSIDE) continue;
    const x = i % grid.columns;
    for (const inside of beside(i, grid)) {
      if (marks[inside] !== SHEET) continue;
      const step = i - inside;
      const [out, back, away] = [i + step, inside - step, i + step * 5];
      const inRow = Math.abs(step) > 1 || (x + step * 5 >= 0 && x + step * 5 < grid.columns);
      if (!inRow || marks[out] !== OUTSIDE || marks[back] !== SHEET) continue;
      all += 1;
      if (levels[out] < levels[back] * 0.8) sharp += 1;
      if (marks[away] !== OUTSIDE) continue;
      near += (levels[i] + levels[out]) / 2;
      far += levels[away];
    }
  }
  return all > 0 && sharp > all * 0.8 && near >= far * 0.75;
}

/**
 * Whether what is outside can be a table and no wall that runs along the edge of
 * the picture: it is darker than the sheet around most of it, and is uneven, or
 * wider than any wall somewhere. Thick walls around one room have paper outside.
 */
function isTable(marks: Uint8Array, levels: Float32Array, { columns, rows }: Grid, bright: number) {
  const outside = Uint8Array.from(marks, (mark) => (mark === OUTSIDE ? 1 : 0));
  let [shown, all] = [0, 0];
  for (let i = 0; i < marks.length; i += 1) {
    const [x, y] = [i % columns, Math.floor(i / columns)];
    if (x > 0 && x < columns - 1 && y > 0 && y < rows - 1) continue;
    all += 1;
    if (levels[i] < bright) shown += outside[i];
  }
  if (shown < all * 0.45) return false;
  const light = levels.filter((_, i) => outside[i]).sort();
  const spread = light[Math.floor(light.length * 0.8)] - light[Math.floor(light.length * 0.2)];
  return spread >= 5 || opened(outside, { width: columns, height: rows }, Math.ceil(Math.max(columns, rows) * 0.08)).some((value) => value > 0);
}

/**
 * The squares that aren't on the paper, with 1 in them; null when the paper
 * fills the picture. `filled` are the levels with walls and lines taken away.
 */
export function aroundSheet(filled: Float32Array, levels: Float32Array, grid: Grid): Uint8Array | null {
  const { columns, rows } = grid;
  const bright = Float32Array.from(filled).sort()[Math.floor(filled.length * 0.9)] * 0.66;
  const marks = new Uint8Array(filled.length);
  // The sheet covers most of the bright squares, so one of these places is on it.
  let sheet = 0;
  for (const [u, v] of [[0.5, 0.5], [0.4, 0.4], [0.6, 0.6], [0.4, 0.6], [0.6, 0.4]]) {
    const start = Math.floor(rows * v) * columns + Math.floor(columns * u);
    if (sheet === 0 && filled[start] >= bright) sheet = flood(marks, start, SHEET, grid, (i) => filled[i] >= bright);
  }
  if (sheet < marks.length * 0.2 || sheet > marks.length * 0.98) return null;
  let outside = 0;
  for (let i = 0; i < marks.length; i += 1) {
    const x = i % columns;
    if (!marks[i] && (x === 0 || x === columns - 1 || i < columns || i >= marks.length - columns)) outside += flood(marks, i, OUTSIDE, grid, () => true);
  }
  // What is left between is on the sheet: walls and dark rooms.
  if (marks.length - outside < filledOut(marks, grid) * 0.93 || !hasEdge(marks, levels, grid) || !isTable(marks, levels, grid, bright)) return null;
  // The edge of the sheet itself goes as well.
  const reach = Math.max(1, Math.round(Math.max(columns, rows) * 0.008));
  let out = Uint8Array.from(marks, (mark) => (mark === OUTSIDE ? 1 : 0));
  for (let step = 0; step < reach; step += 1) {
    const last = out;
    out = last.map((value, i) => (value || beside(i, grid).some((k) => last[k]) ? 1 : 0));
  }
  return out;
}
