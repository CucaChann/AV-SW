/**
 * Faces that share a place, such as the lip of a cove and the ceiling border it
 * sits on. The app draws them without trouble. Blender's Cycles finds each face
 * in the way of the other's light and paints both black, and game engines
 * flicker between them.
 */
import { Box3, Vector3, type BufferAttribute, type Mesh } from "three";

/** Enough for every program to see two faces, too little for a person to see. */
const STEP = 0.0002;
/** Faces closer together than this lie in one plane, and an overlap narrower than this is only an edge. */
const TOUCH = 0.00005;

/** A flat piece of a mesh: triangles in one plane that hang together. */
type Patch = {
  mesh: Mesh;
  normal: Vector3;
  /** Height of the plane along its normal. */
  height: number;
  triangles: Array<[Vector3, Vector3, Vector3]>;
  corners: Set<number>;
  box: Box3;
  area: number;
  /** Steps back from where it was; unknown until it has been decided. */
  steps: number;
};

/**
 * Moves the smaller of two faces that share a place back behind the larger one.
 * The meshes have to be placed (matrixWorld) and own their positions.
 */
export function separateFaces(meshes: Mesh[]) {
  const largestFirst = [...neighbors(meshes)].sort(([a], [b]) => b.area - a.area);
  for (const [patch, others] of largestFirst) {
    const taken = new Set(others.map(({ steps }) => steps));
    patch.steps = 0;
    while (taken.has(patch.steps)) patch.steps += 1;
    if (patch.steps > 0) moveBack(patch);
  }
}

/** Names of the meshes behind every two faces that share a place. */
export function sharedFaces(meshes: Mesh[]): Array<[string, string]> {
  return [...neighbors(meshes)].flatMap(([patch, others]) => others.map(({ mesh }): [string, string] => [patch.mesh.name, mesh.name]));
}

/** For every flat piece that shares its place, the pieces it shares it with. */
function neighbors(meshes: Mesh[]) {
  const patches = meshes.flatMap(flatPatches).sort((a, b) => a.height - b.height);
  const found = new Map<Patch, Patch[]>();
  const add = (a: Patch, b: Patch) => found.set(a, [...(found.get(a) ?? []), b]);
  patches.forEach((patch, i) => {
    for (let k = i + 1; k < patches.length && patches[k].height - patch.height < TOUCH; k += 1) {
      if (!overlap(patch, patches[k])) continue;
      add(patch, patches[k]);
      add(patches[k], patch);
    }
  });
  return found;
}

function flatPatches(mesh: Mesh): Patch[] {
  const position = mesh.geometry.getAttribute("position");
  const { index } = mesh.geometry;
  const count = index ? index.count : position.count;
  const patches: Patch[] = [];
  let patch: Patch | undefined;
  for (let i = 0; i + 2 < count; i += 3) {
    const ids = [i, i + 1, i + 2].map((k) => (index ? index.getX(k) : k));
    const [a, b, c] = ids.map((id) => new Vector3().fromBufferAttribute(position, id).applyMatrix4(mesh.matrixWorld));
    const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    const area = normal.length() / 2;
    if (!(area > 0)) continue;
    normal.divideScalar(area * 2);
    const height = normal.dot(a);
    // The triangles of a face follow each other, so only the last piece can go on.
    const goesOn = patch && ids.some((id) => patch?.corners.has(id)) && alike(patch.normal, normal) && Math.abs(patch.height - height) < TOUCH;
    if (!patch || !goesOn) {
      patch = { mesh, normal, height, triangles: [], corners: new Set(), box: new Box3(), area: 0, steps: -1 };
      patches.push(patch);
    }
    patch.triangles.push([a, b, c]);
    patch.area += area;
    for (const id of ids) patch.corners.add(id);
    for (const corner of [a, b, c]) patch.box.expandByPoint(corner);
  }
  return patches;
}

const alike = (a: Vector3, b: Vector3) => a.dot(b) > 0.999999;

/** True when two pieces of one plane, facing the same way, cover some of the same ground. */
function overlap(a: Patch, b: Patch) {
  if (!alike(a.normal, b.normal)) return false;
  const common = a.box.clone().expandByScalar(TOUCH).intersect(b.box.clone().expandByScalar(TOUCH));
  if (common.isEmpty()) return false;
  const near = ({ triangles }: Patch) => triangles.filter((corners) => new Box3().setFromPoints(corners).intersectsBox(common));
  const others = near(b);
  return near(a).some((one) => others.some((other) => crosses(one, other, a.normal) && crosses(other, one, a.normal)));
}

/** False when one side of `one` has all of `other` on its far side. */
function crosses(one: Vector3[], other: Vector3[], normal: Vector3) {
  const outward = new Vector3();
  return one.every((corner, i) => {
    outward.subVectors(one[(i + 1) % 3], corner).cross(normal).normalize();
    const edge = outward.dot(corner);
    return other.some((point) => outward.dot(point) < edge - TOUCH);
  });
}

function moveBack({ mesh, normal, corners, steps }: Patch) {
  const position = mesh.geometry.getAttribute("position") as BufferAttribute;
  const back = normal.clone().transformDirection(mesh.matrixWorld.clone().invert()).multiplyScalar(-steps * STEP);
  for (const id of corners) position.setXYZ(id, position.getX(id) + back.x, position.getY(id) + back.y, position.getZ(id) + back.z);
}
