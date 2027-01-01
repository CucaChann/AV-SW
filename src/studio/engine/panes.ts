/** Window glass, glass screens and mirrors. */
import {
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  Frustum,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  ShaderMaterial,
  Vector3,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";
import type { Pane } from "../scene/types";
import type { SharedUniforms } from "./materials";
import { PlanarReflection } from "./reflection";

const VERTEX = `varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FRAGMENT = `varying vec3 vWorld;
uniform sampler2D tReflection;
uniform mat4 uMatrix;
uniform float uLive;
uniform float uSilver;
uniform float uDark;
uniform samplerCube tRoom;
uniform float uHasRoom;
uniform float uRoomLevel;
uniform vec3 uNormal;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform vec3 uProbe;
void main() {
  vec3 view = normalize(vWorld - cameraPosition);
  vec3 normal = dot(view, uNormal) > 0.0 ? -uNormal : uNormal;
  float facing = clamp(-dot(view, normal), 0.0, 1.0);
  float surface = 0.04 + 0.96 * pow(1.0 - facing, 5.0);
  // Both faces of a pane reflect.
  float strength = mix(2.0 * surface / (1.0 + surface), 0.9, uSilver);
  vec3 seen = vec3(0.0);
  if (uLive > 0.5) {
    vec4 at = uMatrix * vec4(vWorld, 1.0);
    seen = texture2D(tReflection, at.xy / at.w).rgb;
  } else if (uHasRoom > 0.5) {
    vec3 ray = reflect(view, normal);
    vec3 inside = clamp(vWorld, uBoxMin + 0.01, uBoxMax - 0.01);
    vec3 inverse = 1.0 / (ray + vec3(equal(ray, vec3(0.0))) * 1e-5);
    vec3 reach = max((uBoxMin - inside) * inverse, (uBoxMax - inside) * inverse);
    float hit = min(min(reach.x, reach.y), reach.z);
    seen = textureLod(tRoom, inside + ray * hit - uProbe, 0.0).rgb * uRoomLevel;
  }
  gl_FragColor = vec4(seen * strength * (1.0 - uDark), strength);
}`;

type Group = {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  panes: Sheet[];
  point: Vector3;
  normal: Vector3;
  silver: boolean;
  oneSided: boolean;
  hideBehind: Pane["hideBehind"];
  /** Lent to it for as long as it is among the most prominent. */
  reflection: PlanarReflection | null;
};

/** One of the panes in a plane: from a corner along two of its sides. */
type Sheet = { corner: Vector3; wide: Vector3; high: Vector3; area: number };

/** Whether nothing stands between the camera and a place. */
export type Sees = (x: number, y: number, z: number) => boolean;

/** Places on a pane that are looked for, as shares of its width and height. */
const SPOTS = [0.5, 0.08, 0.92].flatMap((s) => [0.5, 0.08, 0.92].map((t) => [s, t]));

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const eye = new Vector3();
const gaze = new Vector3();
const spot = new Vector3();
const towardEye = new Vector3();
const frustum = new Frustum();
const viewProjection = new Matrix4();

export class PaneSet {
  readonly groups: Group[] = [];
  /** A picture as large as the screen takes a lot of memory, so there are only as many as are drawn at a time. */
  private readonly pictures: PlanarReflection[] = [];

  constructor(
    private readonly scene: Scene,
    private readonly shared: SharedUniforms,
  ) {}

  /** Panes in one plane share a single reflection, like the windows along a wall. */
  set(panes: Pane[]) {
    this.clear();
    const planes = new Map<string, Pane[]>();
    for (const pane of panes) {
      a.fromArray(pane.corners[0]);
      const normal = normalOf(pane);
      const key = `${pane.kind}|${pane.hideBehind ?? ""}|${normal.toArray().map((v) => v.toFixed(2)).join(",")}|${a.dot(normal).toFixed(3)}`;
      planes.set(key, [...(planes.get(key) ?? []), pane]);
    }
    for (const group of planes.values()) this.groups.push(this.create(group));
  }

  private create(panes: Pane[]): Group {
    const [first] = panes;
    const normal = normalOf(first);
    const positions: number[] = [];
    const indices: number[] = [];
    const sheets: Sheet[] = [];
    for (const { corners } of panes) {
      const base = positions.length / 3;
      for (const corner of corners) positions.push(...corner);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      const corner = new Vector3(...corners[0]);
      const wide = new Vector3(...corners[1]).sub(corner);
      const high = new Vector3(...corners[3]).sub(corner);
      sheets.push({ corner, wide, high, area: wide.length() * high.length() });
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    const silver = first.kind === "mirror";
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        tReflection: { value: null },
        uMatrix: { value: new Matrix4() },
        uLive: { value: 0 },
        uSilver: { value: silver ? 1 : 0 },
        uDark: { value: 0 },
        tRoom: { value: null },
        uHasRoom: { value: 0 },
        uRoomLevel: this.shared.uRoomLevel,
        uNormal: { value: normal },
        uBoxMin: this.shared.uBoxMin,
        uBoxMax: this.shared.uBoxMax,
        uProbe: this.shared.uProbe,
      },
      side: DoubleSide,
      transparent: true,
      depthWrite: silver,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    const mesh = new Mesh(geometry, material);
    mesh.name = `pane/${first.id}`;
    mesh.renderOrder = 5;
    this.scene.add(mesh);
    return { mesh, panes: sheets, point: sheets[0].corner, normal, silver, oneSided: first.kind !== "glass", hideBehind: first.hideBehind, reflection: null };
  }

  setRoom(texture: Texture | null) {
    for (const { mesh } of this.groups) {
      mesh.material.uniforms.tRoom.value = texture;
      mesh.material.uniforms.uHasRoom.value = texture ? 1 : 0;
    }
  }

  setVisible(visible: (group: Group) => boolean) {
    for (const group of this.groups) group.mesh.visible = visible(group);
  }

  /** Falls back to the room picture, for passes seen from somewhere other than the camera. */
  useRoomPicture() {
    for (const { mesh } of this.groups) {
      mesh.material.uniforms.uLive.value = 0;
      // Its picture can be another pane's next, and nothing may show a picture while that is drawn.
      mesh.material.uniforms.tReflection.value = null;
    }
  }

  /** How much glass of a plane is in view, for its distance: 0 for what is behind the camera or behind a wall. */
  private prominence({ mesh, panes, point, normal, oneSided, silver }: Group, camera: PerspectiveCamera, sees: Sees) {
    if (!mesh.visible) return 0;
    const side = towardEye.copy(eye).sub(point).dot(normal);
    if (oneSided && side <= 0.01) return 0;
    // How far ahead the plane is in the middle of the picture.
    const ahead = -side / gaze.dot(normal);
    let seen = 0;
    for (const pane of panes) {
      const isSeen = SPOTS.some(([s, t]) => shows(placeOn(pane, s, t), sees)) || (ahead > 0 && ahead < camera.far && shows(nearestToMiddle(pane, ahead), sees));
      if (isSeen) seen += pane.area / Math.max(0.25, placeOn(pane, 0.5, 0.5).distanceToSquared(eye));
    }
    return seen * (silver ? 12 : 1);
  }

  /** Gives these planes a picture each. One that had a picture keeps it, and the others get one of the right size if there is any. */
  private lend(planes: Group[], sizeOf: (group: Group) => [number, number]) {
    for (const group of this.groups) if (!planes.includes(group)) group.reflection = null;
    const free = this.pictures.filter((picture) => planes.every(({ reflection }) => reflection !== picture));
    for (const group of planes) {
      const [width, height] = sizeOf(group);
      if (!group.reflection) {
        const fitting = free.findIndex(({ target }) => target.width === width && target.height === height);
        [group.reflection] = free.splice(Math.max(0, fitting), 1);
        if (!group.reflection) this.pictures.push((group.reflection = new PlanarReflection(false)));
      }
      group.reflection.setSize(width, height);
    }
  }

  /**
   * Draws live reflections for the most prominent panes. `before` runs with the
   * mirrored eye position before each picture is drawn.
   */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, limit: number, width: number, height: number, before: (eye: Vector3) => void, sees: Sees = () => true) {
    eye.setFromMatrixPosition(camera.matrixWorld);
    gaze.set(0, 0, -1).transformDirection(camera.matrixWorld);
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const ranked = this.groups
      .map((group) => ({ group, weight: this.prominence(group, camera, sees) }))
      .filter(({ weight }) => weight > 0)
      .sort((x, y) => y.weight - x.weight)
      .slice(0, limit)
      .map(({ group }) => group);
    this.lend(ranked, ({ silver }) => [width, height].map((size) => Math.floor(size * (silver ? 1 : 0.6))) as [number, number]);

    this.useRoomPicture();
    const live: Group[] = [];
    for (const group of ranked) {
      const side = towardEye.copy(eye).sub(group.point).dot(group.normal);
      const normal = side >= 0 ? group.normal : group.normal.clone().negate();
      group.mesh.visible = false;
      before(eye.clone().addScaledVector(normal, -2 * Math.abs(side)));
      const drawn = group.reflection!.render(renderer, scene, camera, group.point, normal);
      group.mesh.visible = true;
      if (drawn) live.push(group);
    }
    for (const group of live) {
      const { uniforms } = group.mesh.material;
      uniforms.tReflection.value = group.reflection!.target.texture;
      (uniforms.uMatrix.value as Matrix4).copy(group.reflection!.matrix);
      uniforms.uLive.value = 1;
    }
  }

  private clear() {
    for (const { mesh } of this.groups) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.groups.length = 0;
  }

  dispose() {
    this.clear();
    for (const picture of this.pictures) picture.dispose();
  }
}

const placeOn = ({ corner, wide, high }: Sheet, s: number, t: number) => spot.copy(corner).addScaledVector(wide, s).addScaledVector(high, t);

/** The place on a pane nearest to the middle of the picture. From close by, it can be the only one in view. */
function nearestToMiddle(pane: Sheet, ahead: number) {
  const middle = spot.copy(eye).addScaledVector(gaze, ahead).sub(pane.corner);
  const [s, t] = [pane.wide, pane.high].map((along) => Math.min(1, Math.max(0, middle.dot(along) / along.lengthSq())));
  return placeOn(pane, s, t);
}

function shows(place: Vector3, sees: Sees) {
  if (!frustum.containsPoint(place)) return false;
  // A hair in front of it, as a mirror lies against what carries it.
  const { x, y, z } = place.lerp(eye, 0.004);
  return sees(x, y, z);
}

function normalOf(pane: Pane) {
  a.fromArray(pane.corners[0]);
  b.fromArray(pane.corners[1]).sub(a);
  c.fromArray(pane.corners[3]).sub(a);
  return new Vector3().crossVectors(b, c).normalize();
}
