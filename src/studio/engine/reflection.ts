/** Mirror images for polished floors and mirrors: the room drawn again from behind the surface. */
import {
  AlwaysDepth,
  Color,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Plane,
  Scene,
  ShaderMaterial,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";

const forward = new Vector3();
const position = new Vector3();
const target = new Vector3();
const turn = new Matrix4();
const plane = new Plane();
const clip = new Vector4();
const corner = new Vector4();
const behind = new Color();

/** Writes nothing but one depth, the nearest or the farthest. */
const depthOnly = (depth: "w" | "-w") =>
  new ShaderMaterial({
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = ${depth === "w" ? "" : "-"}gl_Position.w; }`,
    fragmentShader: "void main() { gl_FragColor = vec4(0.0); }",
    side: DoubleSide,
    colorWrite: false,
    depthFunc: AlwaysDepth,
  });
/** Opens a picture whose depth is closed: what is drawn later shows only here. */
const OPENING = depthOnly("w");
const CLOSED = depthOnly("-w");

const mirrorImage = (point: Vector3, n: Vector3) => {
  const away = 2 * point.dot(n);
  return new Matrix4().set(
    1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, away * n.x,
    -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z, away * n.y,
    -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z, away * n.z,
    0, 0, 0, 1,
  );
};

export class PlanarReflection {
  readonly target: WebGLRenderTarget;
  /** World position to place in the mirror picture. */
  readonly matrix = new Matrix4();
  private camera = new PerspectiveCamera();
  private openings = new Scene();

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

  /**
   * Draws the reflection in the plane through `point` facing `normal`. False when the camera is behind it.
   *
   * With `through`, the meshes of the mirror itself, everything beside them stays empty, with an alpha of 0, and so
   * does what `walls` hide of them. Seen in the plane of a floor, the daylight outside and the light of the next room
   * lie right behind the foot of each wall, and in a blurred copy they would run into the room.
   */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, point: Vector3, normal: Vector3, through?: readonly Mesh[], walls: readonly Mesh[] = []): boolean {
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
    if (through) this.open(renderer, through, walls, mirrorImage(point, normal));
    else renderer.clear();
    const { autoClear } = renderer;
    renderer.autoClear = !through;
    renderer.render(scene, mirrored);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previous);
    return true;
  }

  /** Empties the picture and closes it for everything but what lies behind these meshes, as far as no wall hides them. */
  private open(renderer: WebGLRenderer, through: readonly Mesh[], walls: readonly Mesh[], image: Matrix4) {
    const { depth } = renderer.state.buffers;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(behind);
    renderer.setClearColor(0x000000, 0);
    depth.setClear(0);
    renderer.clear();
    depth.setClear(1);
    renderer.setClearColor(behind, alpha);

    const { openings, target } = this;
    const known = openings.children as Mesh[];
    const wanted = [...through, ...walls];
    if (known.length !== wanted.length || known.some(({ geometry }, i) => geometry !== wanted[i].geometry)) {
      openings.clear();
      wanted.forEach(({ geometry }, i) => {
        const isWall = i >= through.length;
        const part = new Mesh(geometry, isWall ? CLOSED : OPENING);
        part.frustumCulled = false;
        part.renderOrder = isWall ? 1 : 0;
        // The image of a wall stands between the image of the eye and what the wall hides.
        if (isWall) part.applyMatrix4(image);
        openings.add(part);
      });
    }
    const { autoClear } = renderer;
    const { generateMipmaps } = target.texture;
    renderer.autoClear = false;
    target.texture.generateMipmaps = false;
    renderer.render(openings, this.camera);
    target.texture.generateMipmaps = generateMipmaps;
    renderer.autoClear = autoClear;
  }

  /** Where the mirrored camera stood, for lights whose brightness depends on the view. */
  get eye() {
    return this.camera.position;
  }

  dispose() {
    this.target.dispose();
  }
}
