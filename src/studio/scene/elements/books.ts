/** Bound books: a round or flat spine with a groove beside it, two boards, and the pages set back between them. */
import type { Vec3 } from "../../model/types";
import type { MeshBuilder } from "../meshBuilder";
import { COLUMN, PAGES, PLAIN, type Edition } from "./editions";

/** Thickness of a board, and how far the boards stand out past the pages. */
const BOARD = 0.0026;
const LIP = 0.003;

export type Volume = { edition: Edition; thick: number; height: number; deep: number; flat?: boolean };

/** What can be seen of a book. Each side counts from this height up; the foot only when it lies down. */
export type Seen = { left: number; right: number; foot?: boolean };

export const BOTH: Seen = { left: 0, right: 0 };

/** Half of the outline of a spine seen from the head, from its edge to its middle: share of the thickness, metres on top of it, and place behind the front. */
type Outline = Array<[number, number, number]>;

function outlineOf({ thick, flat }: Volume): Outline {
  const bulge = flat ? 0.0008 : Math.min(0.0065, thick * 0.17);
  return [
    [0, 0, -bulge - 0.0085],
    [0, 0.0015, -bulge - 0.005],
    [0, 0.0002, -bulge - 0.0012],
    flat ? [0, 0.0014, -0.0002] : [0.2, 0, -bulge * 0.34],
    [0.5, 0, 0],
  ];
}

/** Drawn with x across the spine, y up to the head and the spine at z = 0. */
export function book(m: MeshBuilder, volume: Volume, seen: Seen) {
  const { edition, thick, height, deep } = volume;
  const half = outlineOf(volume);
  const front = [
    ...half.map(([share, more, z]): [number, number] => [share * thick + more, z]),
    ...half.slice(0, -1).reverse().map(([share, more, z]): [number, number] => [thick - share * thick - more, z]),
  ];
  const last = front.length - 1;
  const normals = front.map((_, i): [number, number] => {
    // The boards are flat, so the outline starts and ends square to them.
    if (i === 0 || i === last) return [i === 0 ? -1 : 1, 0];
    const [dx, dz] = [front[i + 1][0] - front[i - 1][0], front[i + 1][1] - front[i - 1][1]];
    const l = Math.hypot(dx, dz);
    return [-dz / l, dx / l];
  });
  const [plain, paper] = [plainAt(edition), pagesAt(edition)];

  // The spine.
  const rows = height > 0.29 ? 3 : 2;
  const first = m.vertexCount;
  for (let j = 0; j <= rows; j += 1) {
    const y = (height * j) / rows;
    front.forEach(([x, z], i) => m.vertex([x, y, z], [normals[i][0], 0, normals[i][1]], edition.u + x - thick / 2, edition.top - height + y));
  }
  strips(m, first, front.length, rows);

  const back = -deep;
  const edge = front[0][1];
  for (const [x, facing, from] of [[0, -1, seen.left], [thick, 1, seen.right]] as const) {
    if (height - from < 0.002) continue;
    cover(m, [x, from, facing < 0 ? back : edge], facing, edge - back, height - from, plain(0, 0));
  }
  end(m, volume, front, height, 1, plain, paper);
  if (seen.foot) end(m, volume, front, 0, -1, plain, paper);
}

/** The picture has room for a small piece of plain cloth only. Narrow rims show it squeezed. */
const SQUEEZE = 0.3;
const PIECE = [COLUMN - 0.008, PLAIN[1] - PLAIN[0] - 0.006];

/** Side of a book. It goes back and forth over the piece of cloth, so that the weave keeps its size. */
function cover(m: MeshBuilder, [x, y, z]: Vec3, facing: number, long: number, high: number, [u, v]: [number, number]) {
  const [columns, rows] = [Math.ceil(long / PIECE[0]), Math.ceil(high / PIECE[1])];
  const [du, dv] = [long / columns, high / rows];
  const first = m.vertexCount;
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= columns; i += 1) m.vertex([x, y + j * dv, z - facing * i * du], [facing, 0, 0], u + (i % 2) * du, v + (j % 2) * dv);
  }
  strips(m, first, columns + 1, rows);
}

const plainAt = ({ cloth }: Edition) => (x: number, y: number): [number, number] => [cloth * COLUMN + 0.004 + x * SQUEEZE, PLAIN[0] + 0.003 + y * SQUEEZE];
/** Page edges only change across the thickness of a book, so they show as fine lines. */
const pagesAt = ({ cloth, which }: Edition) => (x: number, z: number): [number, number] => [cloth * COLUMN + 0.006 + which * 0.02 + x, PAGES[0] + 0.012 + z * 0.02];

/** Head or foot: the rim of the cover, and the pages a little deeper. */
function end(
  m: MeshBuilder,
  { thick, deep }: Volume,
  front: Array<[number, number]>,
  y: number,
  up: 1 | -1,
  plain: (x: number, y: number) => [number, number],
  paper: (x: number, z: number) => [number, number],
) {
  const n: Vec3 = [0, up, 0];
  const inside = y - up * LIP;
  // Every other point is enough for a rim this thin.
  const rim = front.filter((_, i) => i % 2 === 0);
  const edge = rim[0][1];
  const inner = rim.map(([x, z], i): [number, number] => [Math.min(thick - BOARD, Math.max(BOARD, x)), i === 0 || i === rim.length - 1 ? edge : z - BOARD * 0.8]);
  const flat = (points: Array<[number, number]>, height: number, at: (x: number, z: number) => [number, number]) => {
    const start = m.vertexCount;
    for (const [x, z] of points) m.vertex([x, height, z], n, ...at(x, z));
    return start;
  };
  const cloth = (x: number, z: number) => plain(x, -z);
  /** Joins two rows of points, the first of them nearer to the front. */
  const join = (a: number, b: number, count: number) => {
    for (let i = 0; i + 1 < count; i += 1) {
      for (const [p, q, r] of [[a + i, a + i + 1, b + i + 1], [a + i, b + i + 1, b + i]]) m.triangle(p, up > 0 ? q : r, up > 0 ? r : q);
    }
  };
  const count = rim.length;
  join(flat(rim, y, cloth), flat(inner, y, cloth), count);
  const pages = inner.slice(1, -1).map(([x, z]): [number, number] => [x, z + 0.0006]);
  join(flat(pages, inside, paper), flat(pages.map(([x]) => [x, -deep + LIP]), inside, paper), pages.length);
  for (const side of [0, 1]) {
    const [from, to] = side === 0 ? [0, BOARD] : [thick - BOARD, thick];
    join(flat([[from, edge], [to, edge]], y, cloth), flat([[from, -deep], [to, -deep]], y, cloth), 2);
    // Inside of the board.
    const x = side === 0 ? to : from;
    const run: Vec3 = side === 0 ? [0, 0, -deep - edge] : [0, 0, deep + edge];
    m.quad([x, Math.min(y, inside), run[2] < 0 ? edge : -deep], run, [0, LIP, 0], { step: 0.5, uv: plain(0, 0), uvStep: [SQUEEZE, SQUEEZE] });
  }
}

/** Triangles between rows of corners that were made one row after another. */
function strips(m: MeshBuilder, first: number, columns: number, rows: number) {
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i + 1 < columns; i += 1) {
      const a = first + j * columns + i;
      m.triangle(a, a + 1, a + columns + 1);
      m.triangle(a, a + columns + 1, a + columns);
    }
  }
}
