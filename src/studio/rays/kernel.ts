/**
 * Finds what a ray hits, in WebAssembly: four boxes or four triangles to an
 * instruction, which is five to eight times as fast as the same in JavaScript.
 *
 * `closest` gives the place of the nearest triangle (leaf x 4 + place in it) or
 * -1, and leaves its distance, u and v at the start of memory. `blocked` gives
 * 1 as soon as anything is in the way.
 */
import { br, brIf, encodeModule, F32, f32, FunctionBuilder, give, I32, i32, loop, select, unreachable, V128, when, x4, type Code, type Local } from "./assembler";
import { LEAF_BYTES, NODES_AT } from "./tree";

/** Where the four distances, u and v of a leaf go while the nearest is picked. */
const FOUND_T = 16;
const FOUND_U = 32;
const FOUND_V = 48;
/** Boxes still to visit: link and distance, eight bytes each. */
const STACK = 1024;
/** Links to children in a node, and kinds of triangles in a leaf. */
const LINKS = 96;
const KINDS = 144;

/** Rays may pass this far outside a triangle, as part of its size, so none slips between two. */
export const EDGE = 0.000001;
/** Makes up for rounding, so that a ray along the edge of a box still counts. */
export const ROUNDING = 1.0000005;

function traversal(name: "closest" | "blocked") {
  const nearest = name === "closest";
  const f = new FunctionBuilder(name, [I32, F32, F32, F32, F32, F32, F32, F32, F32, I32], I32);
  const leaves = f.param(0);
  const [minimum, maximum] = [f.param(7), f.param(8)];
  const skip = f.param(9);
  const axes = [0, 1, 2].map((axis) => {
    const from = f.param(1 + axis);
    const along = f.param(4 + axis);
    const [origin, direction, inverse] = [f.local(V128), f.local(V128), f.local(V128)];
    const [nearAt, farAt] = [f.local(I32), f.local(I32)];
    f.add(
      origin.set(x4.splat(from.get)),
      direction.set(x4.splat(along.get)),
      // Adding 0 turns a negative zero into a plain one, whose inverse has the sign the next line expects.
      inverse.set(x4.splat(f32.div(f32.const(1), f32.add(along.get, f32.const(0))))),
      nearAt.set(select(i32.const(axis * 16), i32.const(48 + axis * 16), f32.ge(along.get, f32.const(0)))),
      farAt.set(i32.sub(i32.const(48 + axis * 32), nearAt.get)),
    );
    return { origin, direction, inverse, nearAt, farAt };
  });
  const [node, top, at, mask] = [f.local(I32), f.local(I32), f.local(I32), f.local(I32)];
  const [near, far, t, u, v, inverse, hit] = Array.from({ length: 7 }, () => f.local(V128));
  const vector = () => [f.local(V128), f.local(V128), f.local(V128)];
  const [ab, ac, p, q, s] = [vector(), vector(), vector(), vector(), vector()];
  const [best, bestU, bestV, distance, other] = Array.from({ length: 5 }, () => f.local(F32));
  const [found, child, place] = [f.local(I32), f.local(I32), f.local(I32)];

  const word = (base: Code, index: Code) => i32.add(base, i32.shl(index, i32.const(2)));
  const dropLowest = mask.set(i32.and(mask.get, i32.sub(mask.get, i32.const(1))));
  const push = (link: Code, toward: Code): Code => [
    i32.store(top.get, 0, i32.load(word(at.get, link), LINKS)),
    f32.store(top.get, 4, toward),
    top.set(i32.add(top.get, i32.const(8))),
  ];
  const dot = (a: Local[], b: Array<{ get: Code }>) => x4.add(x4.add(x4.mul(a[0].get, b[0].get), x4.mul(a[1].get, b[1].get)), x4.mul(a[2].get, b[2].get));
  const cross = (out: Local[], a: Local[], b: Local[]): Code =>
    out.map((one, i) => {
      const [j, k] = [(i + 1) % 3, (i + 2) % 3];
      return one.set(x4.sub(x4.mul(a[j].get, b[k].get), x4.mul(a[k].get, b[j].get)));
    });
  const directions = axes.map(({ direction }) => direction);
  const reach = nearest ? x4.splat(best.get) : x4.splat(maximum.get);

  /** The boxes of a node: goes to the nearest one hit and keeps the others for later. */
  const visitNode: Code[] = [
    at.set(i32.add(node.get, i32.const(NODES_AT))),
    near.set(x4.splat(minimum.get)),
    far.set(reach),
    ...axes.map(({ origin, inverse: slope, nearAt, farAt }): Code => [
      near.set(x4.max(near.get, x4.mul(x4.sub(x4.load(i32.add(at.get, nearAt.get)), origin.get), slope.get))),
      far.set(x4.min(far.get, x4.mul(x4.sub(x4.load(i32.add(at.get, farAt.get)), origin.get), slope.get))),
    ]),
    mask.set(x4.bits(x4.le(near.get, x4.mul(far.get, x4.splat(f32.const(ROUNDING)))))),
    when(mask.get, [
      child.set(i32.ctz(mask.get)),
      dropLowest,
      when(mask.get, [
        x4.store(i32.const(0), FOUND_T, near.get),
        distance.set(f32.load(word(i32.const(0), child.get), FOUND_T)),
        loop(
          place.set(i32.ctz(mask.get)),
          dropLowest,
          other.set(f32.load(word(i32.const(0), place.get), FOUND_T)),
          when(
            f32.lt(other.get, distance.get),
            [push(child.get, distance.get), distance.set(other.get), child.set(place.get)],
            [push(place.get, other.get)],
          ),
          brIf(0, mask.get),
        ),
      ]),
      node.set(i32.load(word(at.get, child.get), LINKS)),
      // Out of this, out of the choice between node and leaf, back to the start.
      br(2),
    ]),
  ];

  const leaf = i32.xor(node.get, i32.const(-1));
  /** The triangles of a leaf, all four at once (Moller and Trumbore's test). */
  const visitLeaf: Code[] = [
    at.set(i32.add(leaves.get, i32.mul(leaf, i32.const(LEAF_BYTES)))),
    ...ab.map((one, i) => one.set(x4.load(at.get, 48 + i * 16))),
    ...ac.map((one, i) => one.set(x4.load(at.get, 96 + i * 16))),
    cross(p, directions, ac),
    inverse.set(x4.div(x4.splat(f32.const(1)), dot(ab, p))),
    ...s.map((one, i) => one.set(x4.sub(axes[i].origin.get, x4.load(at.get, i * 16)))),
    cross(q, s, ab),
    u.set(x4.mul(dot(s, p), inverse.get)),
    v.set(x4.mul(dot(directions, q), inverse.get)),
    t.set(x4.mul(dot(ac, q), inverse.get)),
    // Triangles without size give no number here, and that never counts.
    hit.set(x4.and(x4.ge(u.get, x4.splat(f32.const(-EDGE))), x4.ge(v.get, x4.splat(f32.const(-EDGE))))),
    hit.set(x4.and(hit.get, x4.le(x4.add(u.get, v.get), x4.splat(f32.const(1 + EDGE))))),
    hit.set(x4.and(hit.get, x4.gt(t.get, x4.splat(minimum.get)))),
    hit.set(x4.and(hit.get, x4.lt(t.get, reach))),
    hit.set(x4.and(hit.get, x4.equalInt(x4.and(x4.load(at.get, KINDS), x4.splatInt(skip.get)), x4.splatInt(i32.const(0))))),
    nearest
      ? [
          mask.set(x4.bits(hit.get)),
          when(mask.get, [
            x4.store(i32.const(0), FOUND_T, t.get),
            x4.store(i32.const(0), FOUND_U, u.get),
            x4.store(i32.const(0), FOUND_V, v.get),
            loop(
              place.set(i32.ctz(mask.get)),
              dropLowest,
              distance.set(f32.load(word(i32.const(0), place.get), FOUND_T)),
              when(f32.lt(distance.get, best.get), [
                best.set(distance.get),
                bestU.set(f32.load(word(i32.const(0), place.get), FOUND_U)),
                bestV.set(f32.load(word(i32.const(0), place.get), FOUND_V)),
                found.set(i32.add(i32.shl(leaf, i32.const(2)), place.get)),
              ]),
              brIf(0, mask.get),
            ),
          ]),
        ]
      : when(x4.anyTrue(hit.get), [give(i32.const(1))]),
  ];

  f.add(
    best.set(maximum.get),
    found.set(i32.const(-1)),
    top.set(i32.const(STACK)),
    node.set(i32.const(0)),
    loop(
      when(i32.geS(node.get, i32.const(0)), visitNode, visitLeaf),
      // Takes the next box that can still hold something nearer.
      loop(
        when(i32.eq(top.get, i32.const(STACK)), [
          nearest
            ? [f32.store(i32.const(0), 0, best.get), f32.store(i32.const(0), 4, bestU.get), f32.store(i32.const(0), 8, bestV.get), give(found.get)]
            : give(i32.const(0)),
        ]),
        top.set(i32.sub(top.get, i32.const(8))),
        nearest ? brIf(0, i32.eqz(f32.lt(f32.load(top.get, 4), best.get))) : [],
        node.set(i32.load(top.get)),
        br(1),
      ),
    ),
    unreachable,
  );
  return f;
}

export const kernelBytes = () => encodeModule([traversal("closest"), traversal("blocked")]);
