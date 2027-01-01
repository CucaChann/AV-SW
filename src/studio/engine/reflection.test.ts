import { Mesh, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, Vector3, type Camera, type Object3D, type WebGLRenderer } from "three";
import { describe, expect, it } from "vitest";
import { PlanarReflection } from "./reflection";

/** Two floors, 4 m each, with a wall between them at x = 2. Its doorway reaches from z = 0 to 1. */
const floorFrom = (x: number) => new Mesh(new PlaneGeometry(4, 4).rotateX(-Math.PI / 2).translate(x + 2, 0, 0));
const wallFrom = (z: number, length: number) => new Mesh(new PlaneGeometry(length, 3).rotateY(Math.PI / 2).translate(2, 1.5, z + length / 2));
const floors = [floorFrom(-2), floorFrom(2)];
const walls = [wallFrom(-2, 2), wallFrom(1, 1)];

/** The first picture that the mirror draws: what of its plane is open. */
function openedBy(eye: Vector3, target: Vector3) {
  const drawn: Array<{ scene: Object3D; camera: Camera }> = [];
  const nothing = () => undefined;
  const renderer = {
    autoClear: true,
    state: { buffers: { depth: { setClear: nothing } } },
    getClearAlpha: () => 1,
    getClearColor: nothing,
    setClearColor: nothing,
    getRenderTarget: () => null,
    setRenderTarget: nothing,
    clear: nothing,
    render: (scene: Object3D, camera: Camera) => void drawn.push({ scene, camera }),
  } as unknown as WebGLRenderer;
  const camera = new PerspectiveCamera(70, 1.5, 0.05, 50);
  camera.position.copy(eye);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  new PlanarReflection(true).render(renderer, new Scene(), camera, new Vector3(), new Vector3(0, 1, 0), floors, walls);
  return drawn[0];
}

describe("the reflection in a floor", () => {
  const eye = new Vector3(-1.5, 1.5, -1);
  const { scene, camera } = openedBy(eye, new Vector3(3, 0, 0));
  scene.updateMatrixWorld(true);
  const mirrored = new Vector3().setFromMatrixPosition(camera.matrixWorld);
  /** Whether the floor is open at this point, seen from the image of the eye. */
  const isOpen = (x: number, z: number) => {
    const to = new Vector3(x, 0, z).sub(mirrored);
    const hits = new Raycaster(mirrored, to.clone().normalize(), 0, to.length() + 0.001).intersectObjects(scene.children);
    const last = hits.map(({ object }) => object).sort((a, b) => b.renderOrder - a.renderOrder)[0];
    return last ? last.renderOrder === 0 : false;
  };

  it("shows where the floor can be seen, also through a doorway", () => {
    expect(mirrored.y).toBeCloseTo(-1.5);
    expect(isOpen(1, -1)).toBe(true);
    expect(isOpen(3, 0.9)).toBe(true);
  });

  it("is empty where a wall hides the floor, so the next room's light doesn't run under it", () => {
    expect(isOpen(2.3, -1)).toBe(false);
    expect(isOpen(4, -0.5)).toBe(false);
    expect(isOpen(-3, 0)).toBe(false);
  });
});
