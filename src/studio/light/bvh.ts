/**
 * Triangle bounding-volume hierarchy in flat typed arrays.
 *
 * The solver casts millions of rays per scene from a web worker, so this keeps
 * everything in typed arrays (cheap to transfer, no per-ray allocation).
 */

export type Bvh = {
  /** 6 floats per node: min xyz, max xyz. */
  bounds: Float32Array;
  /** 2 ints per node. Inner: [right child, -1] (left child is the next node). Leaf: [first triangle, count]. */
  nodes: Int32Array;
  /** 9 floats per triangle, reordered to match the leaves: vertex a, edge ab, edge ac. */
  triangles: Float32Array;
  /** Original triangle index for each reordered triangle. */
  order: Uint32Array;
};

const LEAF_SIZE = 4;
const BINS = 12;
const STACK = new Int32Array(128);

export function buildBvh(positions: Float32Array, indices: Uint32Array): Bvh {
  const count = Math.floor(indices.length / 3);
  const centroids = new Float32Array(count * 3);
  const boxes = new Float32Array(count * 6);
  const order = new Uint32Array(count);

  for (let t = 0; t < count; t += 1) {
    order[t] = t;
    for (let axis = 0; axis < 3; axis += 1) {
      const a = positions[indices[t * 3] * 3 + axis];
      const b = positions[indices[t * 3 + 1] * 3 + axis];
      const c = positions[indices[t * 3 + 2] * 3 + axis];
      const low = Math.min(a, b, c);
      const high = Math.max(a, b, c);
      boxes[t * 6 + axis] = low;
      boxes[t * 6 + 3 + axis] = high;
      centroids[t * 3 + axis] = (low + high) / 2;
    }
  }

  const maxNodes = Math.max(1, count * 2);
  const bounds = new Float32Array(maxNodes * 6);
  const nodes = new Int32Array(maxNodes * 2);
  let used = 0;

  const binCounts = new Int32Array(BINS);
  const binBounds = new Float32Array(BINS * 6);
  const rightArea = new Float32Array(BINS);
  const rightCount = new Int32Array(BINS);

  const area = (b: Float32Array, o: number) => {
    const x = b[o + 3] - b[o];
    const y = b[o + 4] - b[o + 1];
    const z = b[o + 5] - b[o + 2];
    return x < 0 ? 0 : x * y + y * z + z * x;
  };

  const work: Array<{ start: number; end: number; parent: number }> = [{ start: 0, end: count, parent: -1 }];
  while (work.length > 0) {
    const { start, end, parent } = work.pop()!;
    const node = used;
    used += 1;
    // Left children follow their parent directly; only right children need a link.
    if (parent >= 0) nodes[parent * 2] = node;

    const o = node * 6;
    bounds[o] = bounds[o + 1] = bounds[o + 2] = Infinity;
    bounds[o + 3] = bounds[o + 4] = bounds[o + 5] = -Infinity;
    let cMinX = Infinity;
    let cMinY = Infinity;
    let cMinZ = Infinity;
    let cMaxX = -Infinity;
    let cMaxY = -Infinity;
    let cMaxZ = -Infinity;
    for (let i = start; i < end; i += 1) {
      const t = order[i];
      for (let axis = 0; axis < 3; axis += 1) {
        if (boxes[t * 6 + axis] < bounds[o + axis]) bounds[o + axis] = boxes[t * 6 + axis];
        if (boxes[t * 6 + 3 + axis] > bounds[o + 3 + axis]) bounds[o + 3 + axis] = boxes[t * 6 + 3 + axis];
      }
      const x = centroids[t * 3];
      const y = centroids[t * 3 + 1];
      const z = centroids[t * 3 + 2];
      if (x < cMinX) cMinX = x;
      if (y < cMinY) cMinY = y;
      if (z < cMinZ) cMinZ = z;
      if (x > cMaxX) cMaxX = x;
      if (y > cMaxY) cMaxY = y;
      if (z > cMaxZ) cMaxZ = z;
    }

    const size = end - start;
    const leaf = () => {
      nodes[node * 2] = start;
      nodes[node * 2 + 1] = size;
    };
    if (size <= LEAF_SIZE) {
      leaf();
      continue;
    }

    // Binned surface-area heuristic over the three axes.
    let bestCost = Infinity;
    let bestAxis = -1;
    let bestSplit = 0;
    const cMin = [cMinX, cMinY, cMinZ];
    const cMax = [cMaxX, cMaxY, cMaxZ];
    for (let axis = 0; axis < 3; axis += 1) {
      const extent = cMax[axis] - cMin[axis];
      if (!(extent > 1e-7)) continue;
      binCounts.fill(0);
      for (let b = 0; b < BINS; b += 1) {
        binBounds[b * 6] = binBounds[b * 6 + 1] = binBounds[b * 6 + 2] = Infinity;
        binBounds[b * 6 + 3] = binBounds[b * 6 + 4] = binBounds[b * 6 + 5] = -Infinity;
      }
      const scale = BINS / extent;
      for (let i = start; i < end; i += 1) {
        const t = order[i];
        const b = Math.min(BINS - 1, Math.floor((centroids[t * 3 + axis] - cMin[axis]) * scale));
        binCounts[b] += 1;
        for (let k = 0; k < 3; k += 1) {
          if (boxes[t * 6 + k] < binBounds[b * 6 + k]) binBounds[b * 6 + k] = boxes[t * 6 + k];
          if (boxes[t * 6 + 3 + k] > binBounds[b * 6 + 3 + k]) binBounds[b * 6 + 3 + k] = boxes[t * 6 + 3 + k];
        }
      }
      const run = new Float32Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      let running = 0;
      for (let b = BINS - 1; b > 0; b -= 1) {
        running += binCounts[b];
        for (let k = 0; k < 3; k += 1) {
          run[k] = Math.min(run[k], binBounds[b * 6 + k]);
          run[3 + k] = Math.max(run[3 + k], binBounds[b * 6 + 3 + k]);
        }
        rightCount[b] = running;
        rightArea[b] = area(run, 0);
      }
      run.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      running = 0;
      for (let b = 0; b < BINS - 1; b += 1) {
        running += binCounts[b];
        for (let k = 0; k < 3; k += 1) {
          run[k] = Math.min(run[k], binBounds[b * 6 + k]);
          run[3 + k] = Math.max(run[3 + k], binBounds[b * 6 + 3 + k]);
        }
        if (running === 0 || rightCount[b + 1] === 0) continue;
        const cost = area(run, 0) * running + rightArea[b + 1] * rightCount[b + 1];
        if (cost < bestCost) {
          bestCost = cost;
          bestAxis = axis;
          bestSplit = b;
        }
      }
    }

    let middle = start;
    if (bestAxis >= 0) {
      const scale = BINS / (cMax[bestAxis] - cMin[bestAxis]);
      let right = end - 1;
      while (middle <= right) {
        const b = Math.min(BINS - 1, Math.floor((centroids[order[middle] * 3 + bestAxis] - cMin[bestAxis]) * scale));
        if (b <= bestSplit) middle += 1;
        else {
          const swap = order[middle];
          order[middle] = order[right];
          order[right] = swap;
          right -= 1;
        }
      }
    }
    if (middle <= start || middle >= end) {
      // All centroids coincide: nothing to gain from splitting small groups.
      if (size <= 16) {
        leaf();
        continue;
      }
      middle = (start + end) >> 1;
    }

    nodes[node * 2 + 1] = -1;
    work.push({ start: middle, end, parent: node });
    work.push({ start, end: middle, parent: -1 });
  }

  const triangles = new Float32Array(count * 9);
  for (let i = 0; i < count; i += 1) {
    const t = order[i];
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    for (let axis = 0; axis < 3; axis += 1) {
      triangles[i * 9 + axis] = positions[a + axis];
      triangles[i * 9 + 3 + axis] = positions[b + axis] - positions[a + axis];
      triangles[i * 9 + 6 + axis] = positions[c + axis] - positions[a + axis];
    }
  }

  return { bounds: bounds.slice(0, used * 6), nodes: nodes.slice(0, used * 2), triangles, order };
}

export type Hit = { triangle: number; distance: number; u: number; v: number };

/** Shared result object for `closestHit`, so tracing allocates nothing. */
export const HIT: Hit = { triangle: -1, distance: Infinity, u: 0, v: 0 };

/**
 * First triangle along a ray, or false. Details land in `HIT`; `HIT.triangle`
 * is the original triangle index.
 */
export function closestHit(
  bvh: Bvh,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance = Infinity,
): boolean {
  const { bounds, nodes, triangles, order } = bvh;
  const ix = 1 / dx;
  const iy = 1 / dy;
  const iz = 1 / dz;
  let best = maxDistance;
  let found = -1;
  let bestU = 0;
  let bestV = 0;
  let depth = 0;
  let node = 0;

  if (order.length === 0) return false;
  for (;;) {
    const o = node * 6;
    let near = 0;
    let far = best;
    let t1 = (bounds[o] - ox) * ix;
    let t2 = (bounds[o + 3] - ox) * ix;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
    t1 = (bounds[o + 1] - oy) * iy;
    t2 = (bounds[o + 4] - oy) * iy;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
    t1 = (bounds[o + 2] - oz) * iz;
    t2 = (bounds[o + 5] - oz) * iz;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));

    // NaN (ray inside a slab plane) must count as a hit, hence the negation.
    if (!(near > far)) {
      const count = nodes[node * 2 + 1];
      if (count < 0) {
        STACK[depth] = nodes[node * 2];
        depth += 1;
        node += 1;
        continue;
      }
      const first = nodes[node * 2];
      for (let i = first; i < first + count; i += 1) {
        const p = i * 9;
        const e1x = triangles[p + 3];
        const e1y = triangles[p + 4];
        const e1z = triangles[p + 5];
        const e2x = triangles[p + 6];
        const e2y = triangles[p + 7];
        const e2z = triangles[p + 8];
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        const inv = 1 / det;
        const sx = ox - triangles[p];
        const sy = oy - triangles[p + 1];
        const sz = oz - triangles[p + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < -1e-6 || u > 1.000001) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < -1e-6 || u + v > 1.000001) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > 1e-6 && t < best) {
          best = t;
          found = i;
          bestU = u;
          bestV = v;
        }
      }
    }
    if (depth === 0) break;
    depth -= 1;
    node = STACK[depth];
  }

  if (found < 0) return false;
  HIT.triangle = order[found];
  HIT.distance = best;
  HIT.u = bestU;
  HIT.v = bestV;
  return true;
}

/** True when anything blocks the straight line between two points. */
export function isBlocked(
  bvh: Bvh,
  ox: number,
  oy: number,
  oz: number,
  tx: number,
  ty: number,
  tz: number,
): boolean {
  const { bounds, nodes, triangles, order } = bvh;
  if (order.length === 0) return false;
  // Direction is unnormalized: distance 1 is the target.
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const ix = 1 / dx;
  const iy = 1 / dy;
  const iz = 1 / dz;
  const limit = 0.9999;
  let depth = 0;
  let node = 0;

  for (;;) {
    const o = node * 6;
    let near = 0;
    let far = limit;
    let t1 = (bounds[o] - ox) * ix;
    let t2 = (bounds[o + 3] - ox) * ix;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
    t1 = (bounds[o + 1] - oy) * iy;
    t2 = (bounds[o + 4] - oy) * iy;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
    t1 = (bounds[o + 2] - oz) * iz;
    t2 = (bounds[o + 5] - oz) * iz;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));

    if (!(near > far)) {
      const count = nodes[node * 2 + 1];
      if (count < 0) {
        STACK[depth] = nodes[node * 2];
        depth += 1;
        node += 1;
        continue;
      }
      const first = nodes[node * 2];
      for (let i = first; i < first + count; i += 1) {
        const p = i * 9;
        const e1x = triangles[p + 3];
        const e1y = triangles[p + 4];
        const e1z = triangles[p + 5];
        const e2x = triangles[p + 6];
        const e2y = triangles[p + 7];
        const e2z = triangles[p + 8];
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        const inv = 1 / det;
        const sx = ox - triangles[p];
        const sy = oy - triangles[p + 1];
        const sz = oz - triangles[p + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        // As generous at the edges as closestHit, so no ray slips between two triangles.
        if (u < -1e-6 || u > 1.000001) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < -1e-6 || u + v > 1.000001) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > 1e-5 && t < limit) return true;
      }
    }
    if (depth === 0) return false;
    depth -= 1;
    node = STACK[depth];
  }
}
