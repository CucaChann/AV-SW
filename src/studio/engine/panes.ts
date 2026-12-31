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
  point: Vector3;
  normal: Vector3;
  silver: boolean;
  oneSided: boolean;
  area: number;
  hideBehind: Pane["hideBehind"];
  reflection: PlanarReflection | null;
};

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const eye = new Vector3();
const towardEye = new Vector3();
const frustum = new Frustum();
const viewProjection = new Matrix4();

export class PaneSet {
  readonly groups: Group[] = [];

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
    let area = 0;
    for (const { corners } of panes) {
      const base = positions.length / 3;
      for (const corner of corners) positions.push(...corner);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      a.fromArray(corners[0]);
      area += b.fromArray(corners[1]).sub(a).length() * c.fromArray(corners[3]).sub(a).length();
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
    return { mesh, point: new Vector3(...first.corners[0]), normal, silver, oneSided: first.kind !== "glass", area, hideBehind: first.hideBehind, reflection: null };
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
    for (const { mesh } of this.groups) mesh.material.uniforms.uLive.value = 0;
  }

  /**
   * Draws live reflections for the most prominent panes. `before` runs with the
   * mirrored eye position before each picture is drawn.
   */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, limit: number, width: number, height: number, before: (eye: Vector3) => void) {
    eye.setFromMatrixPosition(camera.matrixWorld);
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const ranked = this.groups
      .filter((group) => {
        if (!group.mesh.visible) return false;
        const side = towardEye.copy(eye).sub(group.point).dot(group.normal);
        return (!group.oneSided || side > 0.01) && frustum.intersectsObject(group.mesh);
      })
      .map((group) => {
        const distance = Math.max(0.5, group.mesh.geometry.boundingSphere!.center.distanceTo(eye));
        return { group, weight: (group.area / distance ** 2) * (group.silver ? 12 : 1) };
      })
      .sort((x, y) => y.weight - x.weight)
      .slice(0, limit);

    this.useRoomPicture();
    const live: Group[] = [];
    for (const { group } of ranked) {
      group.reflection ??= new PlanarReflection(false);
      const scale = group.silver ? 1 : 0.6;
      group.reflection.setSize(width * scale, height * scale);
      const side = towardEye.copy(eye).sub(group.point).dot(group.normal);
      const normal = side >= 0 ? group.normal : group.normal.clone().negate();
      group.mesh.visible = false;
      before(eye.clone().addScaledVector(normal, -2 * Math.abs(side)));
      const drawn = group.reflection.render(renderer, scene, camera, group.point, normal);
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
    for (const { mesh, reflection } of this.groups) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      reflection?.dispose();
    }
    this.groups.length = 0;
  }

  dispose() {
    this.clear();
  }
}

function normalOf(pane: Pane) {
  a.fromArray(pane.corners[0]);
  b.fromArray(pane.corners[1]).sub(a);
  c.fromArray(pane.corners[3]).sub(a);
  return new Vector3().crossVectors(b, c).normalize();
}
