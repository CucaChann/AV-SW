/** Divides a room into boxes, to remember what light is like in each of them. */

/** Length of their sides, metres. */
export const BOX = 0.5;

export type Boxes = {
  /** How many boxes there are, times six sides. */
  sides: number;
  /** Number of a surface: that of the box it is in and of the side it faces. */
  sideOf(x: number, y: number, z: number, nx: number, ny: number, nz: number): number;
  /** Middle of the box that a number belongs to. */
  middleOf(side: number): [number, number, number];
};

/** `bounds` are the corners of the room: smallest x, y and z, then largest. */
export function createBoxes(bounds: ArrayLike<number>): Boxes {
  const [x0, y0, z0] = [bounds[0], bounds[1], bounds[2]];
  const across = (axis: number, most: number) => Math.max(1, Math.min(most, Math.ceil((bounds[axis + 3] - bounds[axis]) / BOX)) || 1);
  const wide = across(0, 96);
  const high = across(1, 32);
  const deep = across(2, 96);
  return {
    sides: wide * high * deep * 6,
    sideOf(px, py, pz, nx, ny, nz) {
      const x = Math.min(wide - 1, Math.max(0, Math.floor((px - x0) / BOX)));
      const y = Math.min(high - 1, Math.max(0, Math.floor((py - y0) / BOX)));
      const z = Math.min(deep - 1, Math.max(0, Math.floor((pz - z0) / BOX)));
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const az = Math.abs(nz);
      const side = ax > ay && ax > az ? (nx > 0 ? 0 : 1) : ay > az ? (ny > 0 ? 2 : 3) : nz > 0 ? 4 : 5;
      return ((z * high + y) * wide + x) * 6 + side;
    },
    middleOf(side) {
      const box = Math.floor(side / 6);
      const x = box % wide;
      const y = Math.floor(box / wide) % high;
      const z = Math.floor(box / (wide * high));
      return [x0 + (x + 0.5) * BOX, y0 + (y + 0.5) * BOX, z0 + (z + 0.5) * BOX];
    },
  };
}
