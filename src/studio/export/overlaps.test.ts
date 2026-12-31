import { BoxGeometry, Group, Mesh, PlaneGeometry, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { separateFaces, sharedFaces } from "./overlaps";

/** A horizontal sheet facing up, `width` x `depth`, around x, y, z. */
function sheet(name: string, width: number, depth: number, x = 0, y = 0, z = 0) {
  const mesh = new Mesh(new PlaneGeometry(width, depth, 4, 4).rotateX(-Math.PI / 2), undefined);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** Heights of a mesh's corners above the floor, in millimetres. */
function heights(mesh: Mesh) {
  const position = mesh.geometry.getAttribute("position");
  const all = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).y * 1000);
  return [...new Set(all.map((value) => Number(value.toFixed(3)) || 0))].sort((a, b) => a - b);
}

describe("faces that share a place", () => {
  it("moves the smaller one just behind the larger one", () => {
    const large = sheet("Large", 2, 2);
    const small = sheet("Small", 0.1, 1.5, 0.3);
    expect(sharedFaces([small, large])).toContainEqual(["Small", "Large"]);
    separateFaces([small, large]);
    expect(heights(large)).toEqual([0]);
    expect(heights(small)).toEqual([-0.2]);
    expect(sharedFaces([small, large])).toEqual([]);
  });

  it("gives every face of a pile its own place", () => {
    const pile = [sheet("A", 1, 1), sheet("B", 3, 3), sheet("C", 2, 2)];
    separateFaces(pile);
    expect(pile.map(heights)).toEqual([[-0.4], [0], [-0.2]]);
  });

  it("leaves faces alone that only meet at an edge or lie in different planes", () => {
    const row = [sheet("Left", 1, 1, -0.5), sheet("Right", 1, 1, 0.5), sheet("Above", 1, 1, 0, 0.001)];
    separateFaces(row);
    expect(row.map(heights)).toEqual([[0], [0], [1]]);
  });

  it("leaves a box alone that stands on the floor", () => {
    const box = new Mesh(new BoxGeometry(0.4, 0.4, 0.4));
    box.position.y = 0.2;
    box.updateMatrixWorld(true);
    separateFaces([sheet("Floor", 3, 3), box]);
    expect(heights(box)).toEqual([0, 400]);
  });

  it("moves only the face in question, also inside a turned folder", () => {
    const folder = new Group();
    folder.position.set(1, 0.7, -2);
    folder.rotation.set(0.4, 1.1, 0.2);
    const [plate, block] = [new Mesh(new BoxGeometry(1, 0.1, 1)), new Mesh(new BoxGeometry(0.2, 0.3, 0.2))];
    // Both tops are at the same height.
    plate.position.y = -0.05;
    block.position.y = -0.15;
    folder.add(plate, block);
    folder.updateMatrixWorld(true);
    separateFaces([plate, block]);
    const position = block.geometry.getAttribute("position");
    const own = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
    expect(own.filter(({ y }) => y > 0).map(({ y }) => Number(y.toFixed(5))).sort()).toEqual([...Array<number>(4).fill(0.1498), ...Array<number>(8).fill(0.15)]);
    expect(own.every(({ x, z }) => Math.abs(Math.abs(x) - 0.1) < 1e-6 && Math.abs(Math.abs(z) - 0.1) < 1e-6)).toBe(true);
    expect(plate.geometry.getAttribute("position").array).toEqual(new BoxGeometry(1, 0.1, 1).getAttribute("position").array);
  });
});
