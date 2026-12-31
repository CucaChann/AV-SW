/** Mirror images for polished floors and mirrors: the room drawn again from behind the surface. */
import {
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  PerspectiveCamera,
  Plane,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Scene,
  type WebGLRenderer,
} from "three";

const forward = new Vector3();
const position = new Vector3();
const target = new Vector3();
const turn = new Matrix4();
const plane = new Plane();
const clip = new Vector4();
const corner = new Vector4();

export class PlanarReflection {
  readonly target: WebGLRenderTarget;
  /** World position to place in the mirror picture. */
  readonly matrix = new Matrix4();
  private camera = new PerspectiveCamera();

  /** `blurred` keeps smaller copies of the picture for less polished surfaces. */
  constructor(private readonly blurred: boolean) {
    this.target = new WebGLRenderTarget(2, 2, {
      type: HalfFloatType,
      // Edges in a mirror are as smooth as those in the room itself.
      samples: blurred ? 0 : 4,
      generateMipmaps: blurred,
      minFilter: blurred ? LinearMipmapLinearFilter : LinearFilter,
      magFilter: LinearFilter,
    });
  }

  get levels() {
    return this.blurred ? Math.log2(Math.max(this.target.width, this.target.height)) : 0;
  }

  setSize(width: number, height: number) {
    this.target.setSize(Math.max(2, Math.floor(width)), Math.max(2, Math.floor(height)));
  }

  /** Draws the reflection in the plane through `point` facing `normal`. False when the camera is behind it. */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, point: Vector3, normal: Vector3): boolean {
    position.setFromMatrixPosition(camera.matrixWorld);
    if (position.clone().sub(point).dot(normal) <= 0.001) return false;
    const mirrored = this.camera;
    const reflect = (v: Vector3) => v.addScaledVector(normal, -2 * (v.dot(normal) - point.dot(normal)));

    turn.extractRotation(camera.matrixWorld);
    target.copy(position).add(forward.set(0, 0, -1).applyMatrix4(turn));
    mirrored.up.set(0, 1, 0).applyMatrix4(turn).reflect(normal);
    mirrored.position.copy(reflect(position));
    mirrored.lookAt(reflect(target));
    mirrored.near = camera.near;
    mirrored.far = camera.far;
    mirrored.updateMatrixWorld();
    mirrored.projectionMatrix.copy(camera.projectionMatrix);
    const e = mirrored.projectionMatrix.elements;
    e[8] *= -1;
    e[12] *= -1;

    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(mirrored.projectionMatrix).multiply(mirrored.matrixWorldInverse);

    // Cut away everything behind the mirror by leaning the near plane onto it
    // (Lengyel, "Oblique View Frustum Depth Projection and Clipping").
    plane.setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(mirrored.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    corner.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(corner));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1 - 0.0005;
    e[14] = clip.w;
    mirrored.projectionMatrixInverse.copy(mirrored.projectionMatrix).invert();

    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, mirrored);
    renderer.setRenderTarget(previous);
    return true;
  }

  /** Where the mirrored camera stood, for lights whose brightness depends on the view. */
  get eye() {
    return this.camera.position;
  }

  dispose() {
    this.target.dispose();
  }
}
