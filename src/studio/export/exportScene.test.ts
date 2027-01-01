import {
  Box3,
  BoxGeometry,
  type BufferGeometry,
  DirectionalLight,
  Group,
  Light,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PointLight,
  Raycaster,
  SpotLight,
  Vector3,
  type Material,
} from "three";
import { describe, expect, it } from "vitest";
import { HANGING_BAR, HANGING_TUBE } from "../catalog/testing/lines";
import { HOOP } from "../catalog/testing/tubes";
import { createCatalog } from "../catalog/types";
import { activeScene, addFixtures, addRun, defaultChoice } from "../model/operations";
import type { Vec3 } from "../model/types";
import type { Rgb } from "../photometry/color";
import { getFinish, TEXTURE_DATA } from "../scene/finishes";
import { shellOf } from "../scene/shell";
import { buildExportScene, spotCone } from "./exportScene";
import { runLumens, sceneLighting } from "./lighting";
import { buildLightsFile } from "./lightsFile";
import { sharedFaces } from "./overlaps";
import { bareRoom, catalog, choice, home, kitInput, NIGHT, template, withFixture } from "./testRoom";

const all = (root: Object3D) => {
  const objects: Object3D[] = [];
  root.traverse((object) => objects.push(object));
  return objects;
};
const meshesOf = (root: Object3D) => all(root).filter((object): object is Mesh => object instanceof Mesh);
const kindOf = (object: Object3D) => object.userData.studio_kind as string | undefined;

/** A stool: two meshes in a folder that is itself moved, like real furniture files. */
function stool() {
  const seat = new Mesh(new BoxGeometry(0.4, 0.05, 0.4), new MeshStandardMaterial({ name: "boucle_ivory" }));
  seat.position.y = 0.45;
  const leg = new Mesh(new BoxGeometry(0.05, 0.45, 0.05), new MeshBasicMaterial({ name: "leg", color: "#202020" }));
  leg.position.y = 0.225;
  const folder = new Group();
  folder.scale.setScalar(2);
  folder.add(seat, leg);
  const root = new Group();
  root.add(folder);
  return root;
}

describe("room for other programs", () => {
  it("has the five folders, plus the sun by day", async () => {
    const document = template("great-room");
    const night = await buildExportScene(kitInput({ ...document, view: { ...document.view, outdoors: NIGHT } }));
    expect(night.scene.children.map(({ name }) => name)).toEqual(["Room", "Millwork", "Furniture", "Fixtures", "Linear"]);
    // The great room's windows face southwest. The scenes with a time of their own have a sun, too, but not in this file.
    const sunny = await buildExportScene(kitInput({ ...document, view: { ...document.view, outdoors: { ...NIGHT, time: 15 * 60 } } }));
    expect(sunny.scene.children).toHaveLength(6);
    const sun = sunny.scene.children[5];
    expect(sun).toBeInstanceOf(DirectionalLight);
    expect(sun.name).toBe("Sun");
  });

  it("uses only standard materials without shader patches", async () => {
    for (const id of ["great-room", "bath", "gallery"]) {
      const { scene } = await buildExportScene(kitInput(template(id)));
      const materials = new Set(meshesOf(scene).flatMap((mesh) => mesh.material as Material | Material[]));
      expect(materials.size).toBeGreaterThan(5);
      for (const material of materials) {
        expect(material).toBeInstanceOf(MeshStandardMaterial);
        expect(Object.keys(material), material.name).not.toContain("onBeforeCompile");
        expect(material.name).not.toBe("");
        const { color, emissive } = material as MeshStandardMaterial;
        for (const value of [...color.toArray(), ...emissive.toArray()]) expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it("gives every object its own readable name", async () => {
    const document = template("great-room");
    const { scene } = await buildExportScene(kitInput(document));
    const names = all(scene).slice(1).filter((object) => object.visible).map(({ name }) => name);
    const bookcase = document.elements.find(({ kind }) => kind === "bookcase");
    expect(names).toEqual(expect.arrayContaining(["North wall", "Floor", bookcase?.name]));
    // Its parts, such as "Bookcase, left fronts".
    expect(names.filter((name) => name.startsWith(`${bookcase?.name} `)).length).toBeGreaterThan(1);
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
    expect(names.every((name) => /^[A-Z]/.test(name))).toBe(true);
  });

  it("opens the ceiling over a downlight, in a room and in a home", async () => {
    const house = home();
    const bedroom = shellOf(house.room).spaces.find(({ name }) => name === "Bedroom 1")!;
    for (const [document, ceiling, [x, z]] of [[bareRoom(), "Ceiling", [0.6, 0.4]], [house, "Bedroom 1, ceiling", bedroom.middle]] as const) {
      const { scene } = await buildExportScene(kitInput(withFixture(document, "generic-downlight", {}, { position: [x, 2.7, z] })));
      const mesh = meshesOf(scene).find(({ name }) => name === ceiling)!;
      const hits = (dx: number) => new Raycaster(new Vector3(x + dx, 1, z), new Vector3(0, 1, 0)).intersectObject(mesh).length;
      expect([hits(0), hits(0.3)]).toEqual([0, 1]);
    }
  });

  it("tells the cut through the walls of a home from what light falls on", async () => {
    const { scene } = await buildExportScene(kitInput(home()));
    expect(meshesOf(scene).filter((mesh) => kindOf(mesh) === "cut").map(({ name }) => name)).toEqual(["Wall tops"]);
  });

  it("names lights by their mark", async () => {
    const lit = withFixture(bareRoom(), "generic-downlight");
    const { document } = addRun(lit, { product: choice("generic-linear"), start: [-1, 1, 0], end: [1, 1, 0], normal: [0, -1, 0] });
    const { scene } = await buildExportScene(kitInput(document));
    const inside = (folder: string) => all(scene.getObjectByName(folder) as Object3D).slice(1).filter((object) => object.visible).map(({ name }) => name);
    expect(inside("Fixtures")).toEqual(["D1 Downlight", "D1 body", "D1 reflector", "D1 lens", "D1 light"]);
    expect(inside("Linear")).toEqual(["L1 Linear light", "L1 channel", "L1 lens"]);
  });

  it("leaves every surface where the app has it", async () => {
    const input = kitInput(template("kitchen"));
    const { scene } = await buildExportScene(input);
    scene.updateMatrixWorld(true);
    const surfaces = meshesOf(scene).filter((mesh) => kindOf(mesh) === "surface");
    expect(surfaces).toHaveLength(input.geometry.meshes.length);
    const boxes = surfaces.map((mesh) => new Box3().setFromObject(mesh, true));
    for (const { positions, id } of input.geometry.meshes) {
      const wanted = new Box3().setFromArray(positions);
      const found = boxes.some((box) => box.min.distanceTo(wanted.min) < 1e-4 && box.max.distanceTo(wanted.max) < 1e-4);
      expect(found, id).toBe(true);
    }
  });

  it("leaves no two faces in one place, which Blender would paint black", async () => {
    const line = { product: choice("generic-linear"), normal: [0, -1, 0] as Vec3 };
    const straight = addRun(template("great-room"), { ...line, start: [-1, 2.4, 0], end: [1, 2.4, 0] }).document;
    const { document } = addRun(straight, { ...line, start: [1, 2.4, 0], end: [1, 2.4, 1] });
    expect(document.room.ceiling.type).toBe("tray");
    const { scene } = await buildExportScene(kitInput(document));
    const solid = meshesOf(scene).filter((mesh) => ["surface", "body"].includes(kindOf(mesh) ?? ""));
    expect(sharedFaces(solid)).toEqual([]);
    // The underside of the lip around a cove sits just behind the ceiling border, not in it.
    const under = (name: string) => new Box3().setFromObject(scene.getObjectByName(name) as Object3D, true).min.y;
    const lip = scene.getObjectByName("Cove lip") as Mesh;
    const { position, normal } = lip.geometry.attributes;
    const undersides = Array.from({ length: position.count }, (_, i) => i).filter((i) => normal.getY(i) < -0.9).map((i) => position.getY(i));
    expect(undersides.length).toBeGreaterThan(0);
    for (const y of undersides) expect((y - under("Ceiling border")) * 1000).toBeCloseTo(0.2, 2);
  });

  it("repeats textures by their real size", async () => {
    const input = kitInput(bareRoom());
    const { scene } = await buildExportScene(input);
    const floor = meshesOf(scene).find(({ name }) => name === "Floor");
    const source = input.geometry.meshes.find(({ id }) => id === "room/floor");
    if (!floor || !source) throw new Error("There is no floor");
    const { texture } = getFinish(source.finish);
    if (!texture) throw new Error("The floor has no texture");
    const { tileMeters } = TEXTURE_DATA[texture];
    const uv = floor.geometry.getAttribute("uv");
    expect(uv.count * 2).toBe(source.uvs.length);
    for (let i = 0; i < uv.count; i += 1) {
      expect(uv.getX(i) * tileMeters).toBeCloseTo(source.uvs[i * 2], 4);
      expect(uv.getY(i) * tileMeters).toBeCloseTo(source.uvs[i * 2 + 1], 4);
    }
  });

  it("cuts the ceiling open where fixtures are recessed", async () => {
    const triangles = async (document = bareRoom()) => {
      const { scene } = await buildExportScene(kitInput(document));
      const ceiling = meshesOf(scene).find(({ name }) => name === "Ceiling");
      return ceiling?.geometry.index?.count ?? 0;
    };
    expect(await triangles(withFixture(bareRoom(), "generic-downlight"))).toBeGreaterThan(await triangles());
  });
});

describe("lights in the 3D file", () => {
  it("puts a spot light at every beam, aimed and as bright as in the app", async () => {
    const document = withFixture(bareRoom(0.4), "generic-adjustable", { lumens: 800, beamDeg: 24 }, { position: [1, 2.7, 0.5], tilt: 30, heading: 60 });
    const input = kitInput(document);
    const [placed] = input.plan.fixtures;
    const { scene } = await buildExportScene(input);
    scene.updateMatrixWorld(true);
    const [light] = all(scene).filter((object): object is SpotLight => object instanceof SpotLight);
    const position = light.getWorldPosition(new Vector3());
    const aim = light.target.getWorldPosition(new Vector3()).sub(position).normalize();
    placed.position.forEach((value, i) => expect(position.getComponent(i)).toBeCloseTo(value, 5));
    placed.axis.forEach((value, i) => expect(aim.getComponent(i)).toBeCloseTo(value, 5));
    // glTF reads the direction from the light itself, along -z.
    const own = new Vector3(0, 0, -1).applyQuaternion(light.getWorldQuaternion(light.quaternion.clone()));
    expect(own.distanceTo(aim)).toBeLessThan(1e-5);
    const { color } = sceneLighting(document, input.plan, activeScene(document)).layer(placed.layer);
    const candela = light.intensity * (0.2126 * light.color.r + 0.7152 * light.color.g + 0.0722 * light.color.b);
    expect(candela).toBeCloseTo(placed.product.table.peak * 800 * 0.4, 0);
    expect(light.color.r * light.intensity).toBeCloseTo(candela * color[0], 0);
    expect(light.userData).toMatchObject({ studio_tag: "D1", studio_lumens: 800, studio_level: 0.4 });
  });

  it("has the tint of the picture on screen, the same as in the light list", async () => {
    const input = kitInput(withFixture(bareRoom(1), "generic-downlight"));
    const averages = new Map(input.plan.layers.map(({ index }): [number, Rgb] => [index, [90, 70, 45]]));
    const tint = async (given?: Map<number, Rgb>) => {
      const { scene } = await buildExportScene({ ...input, averages: given });
      const [{ color }] = all(scene).filter((object): object is SpotLight => object instanceof SpotLight);
      return color.r / color.b;
    };
    const [{ color }] = buildLightsFile({ ...input, averages }).fixtures;
    expect((await tint(averages)) / (color[0] / color[2])).toBeCloseTo(1, 3);
    // Light that has bounced off warm walls makes the camera lean toward them, and the lamp look whiter.
    expect(await tint(averages)).toBeLessThan((await tint()) * 0.95);
  });

  it("points a wall washer's spot where the wash is brightest", async () => {
    const { scene } = await buildExportScene(kitInput(withFixture(bareRoom(), "generic-wall-washer", {}, { position: [0, 2.7, -1.2], heading: 0 })));
    scene.updateMatrixWorld(true);
    const [light] = all(scene).filter((object): object is SpotLight => object instanceof SpotLight);
    const aim = light.target.getWorldPosition(new Vector3()).sub(light.getWorldPosition(new Vector3())).normalize();
    // Down and toward the north wall.
    expect(aim.y).toBeLessThan(-0.7);
    expect(aim.z).toBeLessThan(-0.1);
    expect(aim.x).toBeCloseTo(0, 5);
  });

  it("uses a point light for lamps that shine everywhere", async () => {
    const { scene } = await buildExportScene(kitInput(withFixture(bareRoom(1), "generic-pendant-globe", { lumens: 600 }, { mount: "pendant" })));
    const [light] = all(scene).filter((object): object is Light => object instanceof Light);
    expect(light).toBeInstanceOf(PointLight);
    const candela = light.intensity * (0.2126 * light.color.r + 0.7152 * light.color.g + 0.0722 * light.color.b);
    expect(candela * 4 * Math.PI).toBeCloseTo(600, 0);
  });

  it("gives a light that shines up and down a cone each way, with half of the lumens in each", async () => {
    const document = withFixture(bareRoom(1), "generic-wall-up-down", { lumens: 600, beamDeg: 24 }, { mount: "wall", position: [0, 1.6, -2], normal: [0, 0, 1] });
    const { scene } = await buildExportScene(kitInput(document));
    scene.updateMatrixWorld(true);
    const lights = all(scene).filter((object): object is SpotLight => object instanceof SpotLight);
    expect(lights.map((light) => Math.round(light.target.getWorldPosition(new Vector3()).sub(light.getWorldPosition(new Vector3())).normalize().y))).toEqual([-1, 1]);
    for (const light of lights) {
      const candela = light.intensity * (0.2126 * light.color.r + 0.7152 * light.color.g + 0.0722 * light.color.b);
      const [inner, outer] = [light.angle * (1 - light.penumbra), light.angle];
      expect(2 * Math.PI * candela * (1 - Math.cos(inner) + (Math.cos(inner) - Math.cos(outer)) / 3)).toBeCloseTo(300, 0);
      expect(light.userData.studio_lumens).toBe(300);
    }
  });

  it("lights a long bar with a row of cones that share its lumens", async () => {
    const document = withFixture(bareRoom(1), "generic-pendant-bar", { lumens: 2400 }, { mount: "pendant", heading: 90 });
    const { scene } = await buildExportScene(kitInput(document));
    scene.updateMatrixWorld(true);
    const lights = all(scene).filter((object): object is SpotLight => object instanceof SpotLight);
    const places = lights.map((light) => light.getWorldPosition(new Vector3()));
    expect(lights.length).toBeGreaterThan(2);
    expect(lights.reduce((sum, light) => sum + Number(light.userData.studio_lumens), 0)).toBeCloseTo(2400, 0);
    // Along the bar, which runs east here, and evenly to both sides of its middle.
    for (const { z } of places) expect(z).toBeCloseTo(0, 5);
    expect(places.reduce((sum, { x }) => sum + x, 0)).toBeCloseTo(0, 5);
    expect(places[places.length - 1].x - places[0].x).toBeGreaterThan(0.6);
  });

  it("lights a ring from all around it, and a flat one that shines both ways with a cone each way", async () => {
    const products = createCatalog([HOOP, catalog.get("generic-pendant-ring")!]);
    for (const [family, kinds] of [[HOOP, 1], [products.get("generic-pendant-ring")!, 2]] as const) {
      const document = addFixtures(bareRoom(1), [{ product: defaultChoice(family), mount: "pendant", position: [0.3, 2.7, 0], normal: [0, -1, 0], drop: 1 }]).document;
      const { scene } = await buildExportScene(kitInput(document, products));
      scene.updateMatrixWorld(true);
      const lights = all(scene).filter((object): object is Light => object instanceof Light);
      expect(lights.every((light) => (kinds === 1 ? light instanceof PointLight : light instanceof SpotLight)), family.id).toBe(true);
      const places = lights.map((light) => light.getWorldPosition(new Vector3()));
      const around = new Set(places.map(({ x, z }) => `${x.toFixed(4)} ${z.toFixed(4)}`));
      expect(around.size, family.id).toBeGreaterThanOrEqual(6);
      expect(lights.length, family.id).toBe(around.size * kinds);
      for (const { x, y, z } of places) {
        expect(y).toBeCloseTo(1.7, 4);
        expect(Math.hypot(x - 0.3, z)).toBeGreaterThan(0.35);
      }
      const total = lights.reduce((sum, light) => sum + Number(light.userData.studio_lumens), 0);
      expect(total / family.options[0].lumens!, family.id).toBeCloseTo(1, 2);
      expect(new Set(lights.map(({ name }) => name)).size).toBe(lights.length);
    }
  });

  it("makes cones that hold exactly the lumens of the beam", () => {
    for (const candelaPerLumen of [20, 3, 0.8, 0.4]) {
      const { inner, outer } = spotCone(candelaPerLumen);
      expect(inner).toBeLessThan(outer);
      expect(outer).toBeLessThanOrEqual(Math.PI / 2);
      const lumens = 2 * Math.PI * candelaPerLumen * (1 - Math.cos(inner) + (Math.cos(inner) - Math.cos(outer)) / 3);
      expect(lumens).toBeCloseTo(1, 6);
    }
  });

  it("names what a line hangs on, and lets a tube glow with all of its light", async () => {
    const products = createCatalog([HANGING_BAR, HANGING_TUBE]);
    const line = { start: [-0.8, 1.6, 0] as Vec3, end: [0.8, 1.6, 0] as Vec3, normal: [0, -1, 0] as Vec3 };
    const { document } = [HANGING_BAR, HANGING_TUBE].reduce((room, family) => addRun(room.document, { product: defaultChoice(family), ...line }), { document: bareRoom(1), id: "" });
    const input = kitInput(document, products);
    const { scene } = await buildExportScene(input);
    const parts = all(scene.getObjectByName("Linear") as Object3D).slice(1).map(({ name }) => name);
    expect(parts).toEqual(["L1 Linear light", "L1 mounts", "L1 cable", "L1 channel", "L1 lens", "L2 Linear light", "L2 mounts", "L2 cable", "L2 lens"]);

    const lens = scene.getObjectByName("L2 lens") as Mesh<BufferGeometry, MeshStandardMaterial>;
    const { emissive, emissiveIntensity } = lens.material;
    const luminance = emissiveIntensity * (0.2126 * emissive.r + 0.7152 * emissive.g + 0.0722 * emissive.b);
    const { position } = lens.geometry.attributes;
    const index = lens.geometry.index!;
    const corner = (i: number) => new Vector3().fromBufferAttribute(position, index.getX(i));
    let area = 0;
    for (let i = 0; i < index.count; i += 3) area += corner(i + 1).sub(corner(i)).cross(corner(i + 2).sub(corner(i))).length() / 2;
    const placed = input.plan.runs[1];
    // A little is under the collars at its cables, and it is dimmer close to its ends.
    const given = (luminance * Math.PI * area) / (runLumens(placed) * sceneLighting(document, input.plan, activeScene(document)).layer(placed.layer).level);
    expect(given).toBeGreaterThan(1);
    expect(given).toBeLessThan(1.04);
    const [bar, tube] = buildLightsFile(input).runs;
    expect(bar.luminance).toBeUndefined();
    expect(tube.luminance! / luminance).toBeCloseTo(1, 2);
  });

  it("lets linear light glow with its real luminance", async () => {
    const document = template("great-room");
    const input = kitInput(document);
    const { scene } = await buildExportScene(input);
    const [placed] = input.plan.runs;
    const { level } = sceneLighting(document, input.plan, activeScene(document)).layer(placed.layer);
    const lens = meshesOf(scene).find((mesh) => mesh.userData.studio_id === `run/${placed.run.id}` && kindOf(mesh) === "lens");
    if (!lens) throw new Error("The run has no lens");
    const { emissive, emissiveIntensity } = lens.material as MeshStandardMaterial;
    const luminance = emissiveIntensity * (0.2126 * emissive.r + 0.7152 * emissive.g + 0.0722 * emissive.b);
    const size = new Box3().setFromObject(lens, true).getSize(new Vector3()).toArray().sort((a, b) => b - a);
    expect(size[0]).toBeCloseTo(placed.litLength, 4);
    expect((luminance * Math.PI * size[0] * size[1]) / (runLumens(placed) * level)).toBeCloseTo(1, 2);
  });
});

describe("furniture", () => {
  it("copies models into place without changing them", async () => {
    const input = kitInput(template("kitchen"));
    const source = stool();
    source.updateMatrixWorld(true);
    const before = JSON.stringify(source.toJSON());
    const { scene, missing } = await buildExportScene({ ...input, models: () => Promise.resolve(source) });
    expect(missing).toEqual([]);
    expect(JSON.stringify(source.toJSON())).toBe(before);
    scene.updateMatrixWorld(true);
    const [placement] = input.geometry.models;
    const name = input.document.elements.find(({ id }) => id === placement.elementId)?.name ?? "";
    const parts = meshesOf(scene).filter((mesh) => mesh.name.startsWith(`${name} part`));
    expect(parts).toHaveLength(2);
    const seat = new Matrix4()
      .makeRotationY((placement.rotation * Math.PI) / 180)
      .scale(new Vector3().setScalar(placement.scale))
      .setPosition(...placement.position);
    const wanted = new Vector3(0, 0.9, 0).applyMatrix4(seat);
    expect(parts[0].getWorldPosition(new Vector3()).distanceTo(wanted)).toBeLessThan(1e-5);
    // Plain materials become standard ones that keep their color.
    expect(parts[1].material).toBeInstanceOf(MeshStandardMaterial);
    expect((parts[0].material as Material).name).toBe("Boucle ivory");
  });

  it("goes on without models that aren't there, and names them", async () => {
    const input = kitInput(template("kitchen"));
    const { scene, missing } = await buildExportScene({ ...input, models: (id) => (id.includes("stool") ? Promise.reject(new Error("404")) : Promise.resolve(null)) });
    const names = input.geometry.models.map(({ elementId }) => input.document.elements.find(({ id }) => id === elementId)?.name);
    expect(new Set(missing)).toEqual(new Set(names));
    expect(meshesOf(scene).some((mesh) => kindOf(mesh) === "model")).toBe(false);
  });

  it("lets go of everything it made, and of nothing else", async () => {
    const source = stool();
    const disposed: string[] = [];
    for (const mesh of meshesOf(source)) mesh.geometry.addEventListener("dispose", () => disposed.push("source"));
    const { scene, dispose } = await buildExportScene({ ...kitInput(template("kitchen")), models: () => Promise.resolve(source) });
    const geometries = new Set(meshesOf(scene).map(({ geometry }) => geometry));
    for (const geometry of geometries) geometry.addEventListener("dispose", () => disposed.push("copy"));
    dispose();
    expect(disposed).toHaveLength(geometries.size);
    expect(disposed).not.toContain("source");
  });
});
