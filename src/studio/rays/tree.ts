/**
 * Bounding boxes around triangles, four to a box, laid out so that one
 * instruction can test all four. Built from the plain two-way tree.
 *
 * Everything sits in one block of memory that the WebAssembly kernel reads
 * directly; the JavaScript version reads the same block.
 */
import { buildBvh, type Bvh } from "../light/bvh";

/** Bytes for each inner node: min x, y, z and max x, y, z of four boxes, then four links. */
export const NODE_BYTES = 112;
/** Bytes for each leaf: corner a and edges ab, ac of four triangles, then their kinds. */
export const LEAF_BYTES = 160;
/** The first bytes are for results and for boxes still to visit. */
export const NODES_AT = 4096;

export type RayTree = {
  /** Nodes, then leaves; both start at a multiple of 16 bytes from `NODES_AT`. */
  data: ArrayBuffer;
  /** Where leaves start, from the beginning of the kernel's memory. */
  leavesAt: number;
  /** Triangle in each of a leaf's four places; -1 where a place is empty. */
  triangleAt: Int32Array;
};

const EMPTY = -1;

/** `kinds` has one number of flags for each triangle; rays can skip kinds. */
export function buildRayTree(positions: Float32Array, indices: Uint32Array, kinds?: Uint16Array): RayTree {
  return widen(buildBvh(positions, indices), kinds);
}

/** Lifts grandchildren until every box holds up to four. */
export function widen({ bounds, nodes, triangles, order }: Bvh, kinds?: Uint16Array): RayTree {
  const isLeaf = (node: number) => nodes[node * 2 + 1] >= 0;
  const area = (node: number) => {
    const o = node * 6;
    const x = bounds[o + 3] - bounds[o];
    const y = bounds[o + 4] - bounds[o + 1];
    const z = bounds[o + 5] - bounds[o + 2];
    return x * y + y * z + z * x;
  };
  /** Two-way nodes inside each four-way node; runs of triangles where a leaf is too big for one. */
  type Child = { box: number; first: number; count: number };
  const wide: Child[][] = [];
  const links: number[][] = [];
  const leaves: Child[] = [];

  const childOf = (node: number): Child => ({ box: node, first: nodes[node * 2], count: isLeaf(node) ? nodes[node * 2 + 1] : EMPTY });
  /** A leaf with more than four triangles, cut in two. */
  const halves = ({ box, first, count }: Child): Child[] => {
    const left = Math.ceil(count / 8) * 4;
    return [
      { box, first, count: left },
      { box, first: first + left, count: count - left },
    ];
  };
  const pending: Array<{ child: Child; parent: number; slot: number }> = order.length > 0 ? [{ child: childOf(0), parent: -1, slot: 0 }] : [];
  while (pending.length > 0) {
    const { child, parent, slot } = pending.pop()!;
    const id = wide.length;
    if (parent >= 0) links[parent][slot] = id * NODE_BYTES;
    const children: Child[] = child.count === EMPTY ? [childOf(child.box + 1), childOf(nodes[child.box * 2])] : child.count > 4 ? halves(child) : [child];
    while (children.length < 4) {
      let largest = -1;
      children.forEach(({ box, count }, i) => {
        if (count !== EMPTY && count <= 4) return;
        if (largest < 0 || area(box) > area(children[largest].box)) largest = i;
      });
      if (largest < 0) break;
      const [open] = children.splice(largest, 1);
      children.push(...(open.count === EMPTY ? [childOf(open.box + 1), childOf(nodes[open.box * 2])] : halves(open)));
    }
    wide.push(children);
    links.push(
      children.map((one, i) => {
        if (one.count !== EMPTY && one.count <= 4) {
          leaves.push(one);
          return ~(leaves.length - 1);
        }
        pending.push({ child: one, parent: id, slot: i });
        return 0;
      }),
    );
  }

  const nodeBytes = Math.max(1, wide.length) * NODE_BYTES;
  const leavesAt = NODES_AT + nodeBytes;
  const data = new ArrayBuffer(nodeBytes + leaves.length * LEAF_BYTES);
  const floats = new Float32Array(data);
  const ints = new Int32Array(data);
  // Boxes no ray can hit, for places without a child.
  for (let i = 0; i < nodeBytes / 4; i += 1) if (i % 28 < 24) floats[i] = i % 28 < 12 ? Infinity : -Infinity;
  wide.forEach((children, id) => {
    const at = (id * NODE_BYTES) / 4;
    children.forEach(({ box }, i) => {
      for (let side = 0; side < 6; side += 1) floats[at + side * 4 + i] = bounds[box * 6 + side];
      ints[at + 24 + i] = links[id][i];
    });
  });
  const triangleAt = new Int32Array(leaves.length * 4).fill(EMPTY);
  leaves.forEach(({ first, count }, leaf) => {
    const at = (nodeBytes + leaf * LEAF_BYTES) / 4;
    for (let i = 0; i < count; i += 1) {
      for (let k = 0; k < 9; k += 1) floats[at + k * 4 + i] = triangles[(first + i) * 9 + k];
      const triangle = order[first + i];
      ints[at + 36 + i] = kinds ? kinds[triangle] : 0;
      triangleAt[leaf * 4 + i] = triangle;
    }
  });
  return { data, leavesAt, triangleAt };
}
