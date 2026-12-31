/** Linear lights: an aluminium channel with a lens, or a burner with its fire. */
import { BufferGeometry, Float32BufferAttribute, type Group, Matrix4, Mesh, type MeshBasicMaterial, Vector3 } from "three";
import type { PlacedRun } from "../light/assemble";
import { LENS } from "../scene/elements/builder";
import { MeshBuilder } from "../scene/meshBuilder";
import { bodyMaterial } from "./fixtureMaterials";
import { add } from "./fixtureParts";
import { geometryOf } from "./fixtureShapes";
import { flameMaterial, flameShape } from "./flame";
import { GlowLineMaterial } from "./glowLine";

export type RunVisual = {
  group: Group;
  lens: Mesh<BufferGeometry, GlowLineMaterial | MeshBasicMaterial>;
  lensWidth: number;
  /** Only for fire, which glows the same from all sides: width of a flat strip that is as bright and gives off as much light, metres. */
  glowWidth?: number;
};

/** The product that is a gas burner instead of a strip of LEDs. */
export const isFire = ({ product }: PlacedRun) => product.family.id === "generic-flame";

const middle = (a: readonly number[], b: readonly number[]) => new Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);

export function buildLine(placed: PlacedRun, group: Group): RunVisual {
  const along = new Vector3(placed.end[0] - placed.start[0], placed.end[1] - placed.start[1], placed.end[2] - placed.start[2]);
  const length = Math.max(0.001, along.length());
  along.normalize();
  const face = new Vector3(...placed.axis).normalize();
  const across = new Vector3().crossVectors(along, face).normalize();
  /** Along the light, out of its lens, and across it. */
  const basis = new Matrix4().makeBasis(along, face, across);
  const place = <T extends Mesh>(mesh: T, at: Vector3) => {
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(basis).setPosition(at);
    return mesh;
  };
  const centre = middle(placed.start, placed.end);
  const lit = middle(placed.litStart, placed.litEnd);
  const litLength = Math.max(0.002, placed.litLength);
  // Millwork grooves are drawn for a small channel; a bigger profile would show through a thin shelf.
  const profile = placed.product.family.profile ?? { width: 0.016, height: 0.01 };
  const size = placed.slot ? { width: Math.min(0.024, profile.width), height: Math.min(0.014, profile.height) } : profile;
  const lensWidth = Math.min(0.02, size.width * 0.75);

  if (isFire(placed)) {
    place(add(group, burnerShape(Math.max(length, litLength), placed.slot ? 0.0285 : 0.012), bodyMaterial("black")), centre);
    const { geometry, glowWidth } = flameShape(litLength, placed.run.id);
    const fire = place(new Mesh<BufferGeometry, MeshBasicMaterial>(geometry, flameMaterial()), lit.addScaledVector(face, -0.004));
    group.add(fire);
    return { group, lens: fire, lensWidth, glowWidth };
  }

  const lean = placed.slot ? leanOf(face, across) : 0;
  // In millwork it reaches back to the wood; elsewhere it is as deep as the product.
  const channel = channelShape(length, size.width, lean, (placed.slot ? LENS : size.height + 0.001) - 0.0002, placed.slot ? JOINT : 0);
  place(add(group, channel, bodyMaterial(placed.run.product.finish || "aluminum", true)), centre);

  const half = litLength / 2;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute([-half, 0, 0, half, 0, 0, half, 0, 0, -half, 0, 0], 3));
  geometry.setAttribute("across", new Float32BufferAttribute([0, 1, 2, 3].flatMap(() => [0, 0, lensWidth / 2]), 3));
  geometry.setAttribute("along", new Float32BufferAttribute([0, 1, 2, 3].flatMap(() => [1, 0, 0]), 3));
  geometry.setAttribute("side", new Float32BufferAttribute([-1, -1, 1, 1], 1));
  geometry.setIndex([0, 2, 1, 0, 3, 2]);
  const lens = place(new Mesh<BufferGeometry, GlowLineMaterial>(geometry, new GlowLineMaterial()), lit.addScaledVector(face, 0.0004));
  group.add(lens);
  return { group, lens, lensWidth };
}

/**
 * Angle between the way the lens faces and the surface behind it. Slots under
 * shelves are aimed at the back of the shelf, but the channel is screwed to the
 * wood, which is level or upright.
 */
function leanOf(face: Vector3, across: Vector3) {
  const upright = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]
    .map((axis) => axis.multiplyScalar(Math.sign(axis.dot(face)) || 1))
    .reduce((best, axis) => (axis.dot(face) > best.dot(face) ? axis : best));
  const angle = Math.atan2(upright.dot(across), upright.dot(face));
  return Math.abs(angle) < 0.7 ? angle : 0;
}

/** The caps are this much larger than the channel. */
const CAP = 0.0003;
/** The sides stand out this far beyond the lens, so that nobody looks straight into its edge. */
const RIM = 0.0009;
/** Height of the joint between the wood and a channel in millwork: it hangs there on clips and looks as slim as it is. */
const JOINT = 0.004;
/** Clips are this wide and at most this far apart. */
const CLIP = 0.011;
const CLIPS_EVERY = 0.75;
/** Shares of the metal's brightness. In the live view no shadow falls into so small a joint. */
const TONES = { metal: 1, joint: 0.12, clip: 0.55, capped: 0.9 };

/** Channel along x with its lens facing +y. Its back is `joint` away from the surface, which is `depth` behind the lens and leans by `lean`. */
function channelShape(length: number, width: number, lean: number, depth: number, joint: number) {
  const normal: [number, number] = [Math.cos(lean), Math.sin(lean)];
  const half = width / 2;
  /** Four corners around the channel: along the way it faces, and across. */
  const outline = (grow: number, front: number, above = joint): Array<[number, number]> => {
    const corners: Array<[number, number]> = [[front, -half - grow], [front, half + grow]];
    const back = ([a, c]: [number, number]): [number, number] => {
      const reach = Math.max(0.001, a * normal[0] + c * normal[1] + depth - above);
      return [a - normal[0] * reach, c - normal[1] * reach];
    };
    return [...corners, back(corners[1]), back(corners[0])];
  };
  const builder = new MeshBuilder();
  // Along the light, so that outlines can be drawn across it.
  const b = builder.placed({ origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], z: [1, 0, 0] });
  const back = builder.placed({ origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, -1], z: [-1, 0, 0] });
  const tones: number[] = [];
  /** For everything drawn since the last time. */
  const paint = (tone: number) => {
    while (tones.length < builder.vertexCount) tones.push(tone);
  };
  const end = length / 2;

  b.slab(outline(0, -0.0001), -end, end, { back: joint > 0 });
  const [low, high, outer, inner] = [-0.0001, RIM, half, half - 0.0012];
  b.slab([[low, inner], [high, inner], [high, outer - 0.0004], [high - 0.0004, outer], [low, outer]], -end, end);
  b.slab([[low, -outer], [high - 0.0004, -outer], [high, -outer + 0.0004], [high, -inner], [low, -inner]], -end, end);
  paint(TONES.metal);
  const cap = outline(CAP, RIM + 0.0001);
  b.slab(cap, end, end + 0.0014, { bevel: 0.0003, back: true });
  back.slab(cap.map(([a, c]): [number, number] => [a, -c]).reverse(), end, end + 0.0014, { bevel: 0.0003, back: true });
  paint(TONES.capped);
  if (joint > 0) b.slab(outline(-0.0026, -0.002, 0), -end + 0.0004, end - 0.0004, { back: true });
  paint(TONES.joint);
  const clips = length > 0.12 ? Math.max(2, Math.ceil(length / CLIPS_EVERY)) : 0;
  const edge = Math.min(0.07, length * 0.2);
  for (let i = 0; i < clips; i += 1) {
    const x = -end + edge + ((length - edge * 2) * i) / Math.max(1, clips - 1);
    // Close behind the lens: further back, a leaning clip would come out of the channel's side.
    const clip = joint > 0 ? outline(-0.0008, -0.0004, 0) : outline(0.0005, -0.0012);
    b.slab(clip, x - CLIP / 2, x + CLIP / 2, { bevel: 0.0002, back: true });
  }
  paint(TONES.clip);

  const geometry = geometryOf(builder);
  const { position } = geometry.attributes;
  // Less light gets to the metal close to the surface.
  const shades = tones.flatMap((tone, i) => Array<number>(3).fill(tone * (1 - 0.3 * Math.min(1, Math.max(0, -position.getY(i) / depth)))));
  geometry.setAttribute("color", new Float32BufferAttribute(shades, 3));
  return geometry;
}

/**
 * Steel burner along x with the slot that the gas comes out of, just below
 * y = 0. It is narrow enough to stand in the channel of a fireplace.
 */
function burnerShape(length: number, deep: number) {
  const b = new MeshBuilder();
  const [x, low, high] = [length / 2 + 0.001, -deep, -0.002];
  const [slot, side] = [0.0024, 0.0086];
  for (const [near, far] of [[slot, side], [-side, -slot]]) b.box([-x, low, near], [x, high, far], { step: 1, bevel: 0.0009 });
  b.quad([-x + 0.001, high - 0.006, slot + 0.0001], [x * 2 - 0.002, 0, 0], [0, 0, -slot * 2 - 0.0002], { step: 1 });
  for (const end of [-x + 0.0002, x - 0.0062]) b.box([end, low + 0.0002, -slot - 0.0001], [end + 0.006, high - 0.0004, slot + 0.0001], { step: 1, skip: ["-y", "+z", "-z"] });
  return geometryOf(b);
}
