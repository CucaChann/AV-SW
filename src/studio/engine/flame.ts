/**
 * A low line of fire. It is made of see-through tongues that add up where they
 * overlap: blue where the gas leaves the burner, yellow-white inside and orange
 * toward the tips. Photos of a fire are exposed long enough to blur it, so it
 * is soft and stands still.
 */
import { AdditiveBlending, BufferGeometry, DoubleSide, Float32BufferAttribute, MeshBasicMaterial } from "three";
import { seededNumbers } from "../scene/meshBuilder";

type Rgb = [number, number, number];

/** Shares of the flame's brightness. The light itself is deep orange already, so yellow and blue need more green and blue of it. */
const CORE: Rgb = [0.72, 1.2, 2.6];
const EDGE: Rgb = [0.95, 0.84, 0.5];
const FOOT: Rgb = [0.01, 0.06, 2.6];
/** How much red, green and blue count for the brightness of light in the color of a fire. */
export const LUMA: Rgb = [0.44, 0.55, 0.01];

/** Corners across a tongue, from its edge to its middle and back. */
const ACROSS = [-1, -0.68, -0.34, 0, 0.34, 0.68, 1];
const ROWS = 9;
/** One tongue for every so many metres of burner. */
const SPACING = 0.021;
const TALLEST = 0.195;

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

export type FlameShape = {
  geometry: BufferGeometry;
  /** Width in metres of a flat strip that is as bright as the brightest flame and gives off as much light. */
  glowWidth: number;
};

/** Flames above a burner along x, standing up along y. The colors of the corners are shares of the lens's brightness. */
export function flameShape(length: number, seed: string): FlameShape {
  const random = seededNumbers(`${seed}|flame`);
  const between = (low: number, high: number) => low + (high - low) * random();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const [slow, fast] = [between(0, 6), between(0, 6)];
  const count = Math.max(2, Math.round(length / SPACING));

  for (let i = 0; i < count; i += 1) {
    const x = ((i + 0.5 + between(-0.45, 0.45)) / count - 0.5) * length;
    // Gas doesn't leave a long burner evenly: some stretches burn higher.
    const swell = 0.72 + 0.2 * Math.sin(x * 5.2 + slow) + 0.14 * Math.sin(x * 13.7 + fast);
    const ends = smooth(0, 0.09, length / 2 - Math.abs(x) + 0.02);
    const tall = TALLEST * Math.min(1, swell * between(0.42, 1.12)) * (0.5 + 0.5 * ends);
    const wide = between(0.017, 0.036) * (0.7 + tall * 2.2);
    const lean = between(-0.026, 0.026);
    const [bend, phase] = [between(0.003, 0.012), between(0, 6.3)];
    const turn = between(-0.7, 0.7);
    const deep = between(-0.002, 0.002);
    const strength = between(0.55, 1);
    const first = positions.length / 3;
    for (let row = 0; row <= ROWS; row += 1) {
      const t = (row / ROWS) ** 0.9;
      const middle = lean * t * t + bend * Math.sin(phase + t * 5) * t;
      const half = wide * (0.62 + 0.62 * Math.sin(Math.min(1, t * 1.9) * Math.PI * 0.5)) * (1 - t ** 1.7) ** 0.8 + 0.0008;
      // All of it comes out of one narrow slot.
      const free = smooth(0, 0.028, t * tall);
      // Hardly any light at the foot, the most in the lower half, and a tip that thins out.
      const lit = strength * smooth(0.02, 0.3, t) * (1 - t) ** 0.75;
      for (const d of ACROSS) {
        const across = middle + d * half;
        positions.push(x + across * Math.cos(turn), t * tall, deep + across * Math.sin(turn) * free);
        normals.push(-Math.sin(turn), 0, Math.cos(turn));
        const thick = (1 - d * d) ** 1.4;
        const heart = smooth(0.12, 0.85, thick * (1 - t * 0.85));
        const foot = thick * (1 - smooth(0, 0.024, t * tall)) * 0.5;
        for (let k = 0; k < 3; k += 1) colors.push(lit * thick * (EDGE[k] + (CORE[k] - EDGE[k]) * heart) + foot * FOOT[k]);
      }
    }
    for (let row = 0; row < ROWS; row += 1) {
      for (let k = 0; k + 1 < ACROSS.length; k += 1) {
        const a = first + row * ACROSS.length + k;
        const b = a + ACROSS.length;
        indices.push(a, a + 1, b + 1, a, b + 1, b);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return { geometry, glowWidth: Math.max(1e-3, (2 * glowOver(positions, colors, indices)) / length) };
}

/** Square metres times the share of brightness, for one side. */
function glowOver(positions: number[], colors: number[], indices: number[]) {
  let sum = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [i, j, k] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const e = [0, 1, 2].map((axis) => positions[j + axis] - positions[i + axis]);
    const f = [0, 1, 2].map((axis) => positions[k + axis] - positions[i + axis]);
    const area = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
    for (const corner of [i, j, k]) for (let c = 0; c < 3; c += 1) sum += (area / 3) * colors[corner + c] * LUMA[c];
  }
  return sum;
}

/** Fire hides nothing behind it; its light is added to what is there. */
export const flameMaterial = () => {
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
  material.name = "flame";
  return material;
};
