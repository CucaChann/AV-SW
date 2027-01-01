import { PerspectiveCamera, Scene, Vector3, type BufferGeometry, type Mesh, type ShaderMaterial, type Texture, type WebGLRenderer, type WebGLRenderTarget } from "three";
import { describe, expect, it } from "vitest";
import { buildBvh, isBlocked } from "../light/bvh";
import { studioCatalog } from "../catalog";
import { startFromPlan } from "../model/fromPlan";
import { TEMPLATES } from "../model/templates";
import type { Vec3 } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { lookInto } from "../scene/roomView";
import { shellOf } from "../scene/shell";
import type { Pane, SceneGeometry } from "../scene/types";
import type { SharedUniforms } from "./materials";
import { PaneSet } from "./panes";

const [WIDTH, HEIGHT] = [1600, 1000];

/** Stands in for the graphics card, which leaves out what shows the very picture it draws. */
function makeRenderer() {
  let target: WebGLRenderTarget | null = null;
  const render = (scene: Scene) => {
    for (const { visible, material } of scene.children as Array<Mesh<BufferGeometry, ShaderMaterial>>) {
      if (visible && target) expect(material.uniforms.tReflection.value).not.toBe(target.texture);
    }
  };
  return { getRenderTarget: () => target, setRenderTarget: (next: WebGLRenderTarget | null) => (target = next), clear: () => {}, render, autoClear: true } as unknown as WebGLRenderer;
}

const uniform = () => ({ value: null });
const shared = () => ({ uRoomLevel: uniform(), uBoxMin: uniform(), uBoxMax: uniform(), uProbe: uniform() }) as unknown as SharedUniforms;

/** Panes that are drawn by `limit` reflections at most. */
function show(panes: Pane[], limit = 2) {
  const scene = new Scene();
  const set = new PaneSet(scene, shared());
  set.set(panes);
  const camera = new PerspectiveCamera(60, WIDTH / HEIGHT, 0.05, 200);
  const renderer = makeRenderer();
  /** The panes that get a live reflection from there, and its picture. */
  const look = (from: Vec3, to: Vec3, sees?: (x: number, y: number, z: number) => boolean) => {
    camera.position.set(...from);
    camera.lookAt(new Vector3(...to));
    camera.updateMatrixWorld(true);
    set.render(renderer, scene, camera, limit, WIDTH, HEIGHT, () => {}, sees);
    return set.groups
      .filter(({ mesh }) => mesh.material.uniforms.uLive.value === 1)
      .map(({ mesh }) => ({ id: (mesh as Mesh).name, picture: mesh.material.uniforms.tReflection.value as Texture }));
  };
  return { set, look };
}

/** Upright glass facing south, `wide` and 2 m high. */
const glass = (id: string, x: number, z: number, wide: number): Pane => ({
  id,
  ownerId: id,
  kind: "window",
  corners: [[x - wide / 2, 0.5, z], [x + wide / 2, 0.5, z], [x + wide / 2, 2.5, z], [x - wide / 2, 2.5, z]],
});

describe("live reflections in glass", () => {
  const document = startFromPlan(HOUSES.flat, { name: "Flat", height: 2.7 });
  const geometry = buildScene(document);

  it("need no more pictures than are drawn at a time, however far one walks", () => {
    const { look } = show(geometry.panes);
    const pictures = new Set<Texture>();
    for (const space of shellOf(document.room).spaces) {
      const { position } = lookInto(document, space);
      for (let turn = 0; turn < 8; turn += 1) {
        const angle = (turn / 4) * Math.PI;
        for (const { picture } of look(position, [position[0] + Math.sin(angle), position[1], position[2] + Math.cos(angle)])) pictures.add(picture);
      }
    }
    expect(pictures.size).toBe(2);
  });

  it("go to glass that can be seen, not to larger glass behind a wall", () => {
    const { look } = show([glass("large", -1, -6, 4), glass("small", 1.2, -4, 0.8)], 1);
    const wall = (_x: number, _y: number, z: number) => z > -5;
    expect(look([0, 1.5, 0], [0, 1.5, -5]).map(({ id }) => id)).toEqual(["pane/large"]);
    expect(look([0, 1.5, 0], [0, 1.5, -5], wall).map(({ id }) => id)).toEqual(["pane/small"]);
    expect(look([0, 1.5, 0], [0, 1.5, -5], () => false)).toEqual([]);
  });

  it("count only the part of a wall of windows that can be seen", () => {
    // One plane: a small window here and large ones in the rooms beside.
    const row = [glass("row", 2, -4, 0.5), glass("row-2", 9, -4, 4), glass("row-3", -9, -4, 4)];
    const { look } = show([...row, glass("other", -1, -3.9, 1.5)], 1);
    expect(look([0, 1.5, 0], [0, 1.5, -5], (x) => Math.abs(x) < 5).map(({ id }) => id)).toEqual(["pane/other"]);
  });

  it("stay on large glass from close by, whichever part of it fills the view", () => {
    const { look } = show([glass("wall", 0, -4, 8)]);
    for (const x of [-3.3, -2, -0.9, 0.4, 1.7, 3.6]) {
      expect(look([x, 1.9, -3.7], [x + 0.05, 1.9, -4], () => true).map(({ id }) => id), `in front of ${x}`).toEqual(["pane/wall"]);
      expect(look([x, 1.9, -3.7], [x, 1.9, 0], () => true), `away from ${x}`).toEqual([]);
    }
  });

  it("are never spent on glass behind walls or closed doors", () => {
    const sees = open(geometry);
    const { look, set } = show(geometry.panes, 20);
    let drawn = 0;
    for (const space of shellOf(document.room).spaces) {
      const { position } = lookInto(document, space);
      for (let turn = 0; turn < 8; turn += 1) {
        const angle = (turn / 4) * Math.PI;
        const live = look(position, [position[0] + Math.sin(angle), position[1], position[2] + Math.cos(angle)], sees(position)).map(({ id }) => id);
        drawn += live.length;
        for (const { mesh } of set.groups.filter(({ mesh }) => live.includes(mesh.name))) {
          expect(placesOn(mesh).some((place) => sees(position)(...place)), `${mesh.name} from ${space.name}`).toBe(true);
        }
      }
    }
    expect(drawn).toBeGreaterThan(20);
  });

  it("show in a mirror although it lies against a wall", () => {
    const bath = TEMPLATES.find(({ id }) => id === "bath")!.build(studioCatalog());
    const scene = buildScene(bath);
    const { look, set } = show(scene.panes, 20);
    const mirrors = set.groups.filter(({ silver }) => silver);
    expect(mirrors.length).toBeGreaterThan(0);
    for (const { mesh, normal } of mirrors) {
      const [middle] = placesOn(mesh);
      const eye = middle.map((value, k) => value + normal.getComponent(k) * 0.6) as Vec3;
      expect(look(eye, middle, open(scene)(eye)).map(({ id }) => id)).toContain(mesh.name);
    }
  });
});

/** What can be seen past the walls and the furniture of a room, from a place. */
function open({ meshes }: SceneGeometry) {
  const solid = meshes.filter(({ occludes }) => occludes);
  const positions = new Float32Array(solid.reduce((sum, mesh) => sum + mesh.positions.length, 0));
  const indices = new Uint32Array(solid.reduce((sum, mesh) => sum + mesh.indices.length, 0));
  let [corner, at] = [0, 0];
  for (const mesh of solid) {
    positions.set(mesh.positions, corner * 3);
    for (const index of mesh.indices) indices[at++] = index + corner;
    corner += mesh.positions.length / 3;
  }
  const bvh = buildBvh(positions, indices);
  return (from: Vec3) => (x: number, y: number, z: number) => !isBlocked(bvh, ...from, x, y, z);
}

/** Many places spread over the panes of a plane, first the middle of one. */
function placesOn({ geometry }: Mesh): Vec3[] {
  const { array, count } = geometry.attributes.position;
  const steps = [0.5, ...Array.from({ length: 13 }, (_, i) => 0.02 + i * 0.08)];
  return Array.from({ length: count / 4 }, (_, pane) => {
    const corner = (i: number, k: number) => array[(pane * 4 + i) * 3 + k];
    return steps.flatMap((s) => steps.map((t) => [0, 1, 2].map((k) => corner(0, k) + (corner(1, k) - corner(0, k)) * s + (corner(3, k) - corner(0, k)) * t) as Vec3));
  }).flat();
}
