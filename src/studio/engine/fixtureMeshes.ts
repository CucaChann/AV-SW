/** Trims, lenses, shades and channels: what fixtures look like in the room. */
import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  type Material,
} from "three";
import { isSquare, openingOf } from "../catalog/types";
import { LAMP_HEIGHT, type PlacedFixture, type PlacedRun } from "../light/assemble";
import { GlowLineMaterial } from "./glowLine";

export type FixtureVisual = {
  group: Group;
  /** Part that glows; its color is set by the engine each frame. */
  lens: Mesh<BufferGeometry, MeshBasicMaterial> | null;
  /** Glowing area in m2, for its real brightness. */
  lensArea: number;
  /** Glows the same from every side (shades, globes) instead of following the beam. */
  diffuse: boolean;
  /** Opening to cut in the ceiling. */
  hole: { x: number; y: number; z: number; radius: number; square: boolean; turn: number } | null;
};

const FINISH_COLORS: Array<[RegExp, { color: string; metalness: number; roughness: number }]> = [
  [/black/i, { color: "#191919", metalness: 0.2, roughness: 0.55 }],
  [/bronze/i, { color: "#4b3a2b", metalness: 0.8, roughness: 0.42 }],
  [/brass|gold/i, { color: "#c8a261", metalness: 1, roughness: 0.3 }],
  [/nickel|alumin|silver|chrome|steel|satin/i, { color: "#c4c3bf", metalness: 1, roughness: 0.32 }],
];

const bodyMaterials = new Map<string, MeshStandardMaterial>();

/** Body material for a finish name; anything unrecognized is white. */
export function bodyMaterial(finish: string): MeshStandardMaterial {
  const match = FINISH_COLORS.find(([pattern]) => pattern.test(finish));
  const key = match ? match[1].color : "white";
  let material = bodyMaterials.get(key);
  if (!material) {
    material = match ? new MeshStandardMaterial(match[1]) : new MeshStandardMaterial({ color: "#efeeea", roughness: 0.55 });
    material.name = `fixture-${key}`;
    material.side = DoubleSide;
    bodyMaterials.set(key, material);
  }
  return material;
}

/** Every shared body material made so far, so the engine can give them the room's reflections. */
export function fixtureMaterials(): MeshStandardMaterial[] {
  return [...bodyMaterials.values(), ...cones.values(), ceramic];
}

const profile = (points: Array<[number, number]>) => points.map(([x, y]) => new Vector2(Math.max(x, 0), y));

/**
 * Frame whose -y axis is `down` (out of the mounting surface) and whose z axis is
 * as close as possible to `front`.
 */
function orient(group: Group, position: readonly number[], down: Vector3, front: Vector3) {
  const y = down.clone().negate().normalize();
  const z = front.clone().addScaledVector(y, -front.dot(y));
  if (z.lengthSq() < 1e-6) z.set(1, 0, 0).addScaledVector(y, -y.x);
  z.normalize();
  const x = new Vector3().crossVectors(y, z);
  group.matrixAutoUpdate = false;
  group.matrix.copy(new Matrix4().makeBasis(x, y, z)).setPosition(position[0], position[1], position[2]);
  group.matrixWorldNeedsUpdate = true;
}

const glow = () => new MeshBasicMaterial({ color: new Color(1, 1, 1), side: DoubleSide });

/** Open drum shade whose fabric is brightest around the bulb and falls off toward the rims. */
function shadeMesh(top: number, bottom: number, height: number) {
  const geometry = new CylinderGeometry(top, bottom, height, 48, 12, true);
  const { position } = geometry.attributes;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const t = position.getY(i) / height;
    colors.fill(0.62 + 0.62 * Math.exp(-((t + 0.05) ** 2) * 9), i * 3, i * 3 + 3);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const material = glow();
  material.vertexColors = true;
  return new Mesh<BufferGeometry, MeshBasicMaterial>(geometry, material);
}

function add(group: Group, geometry: BufferGeometry, material: Material, y = 0) {
  const mesh = new Mesh(geometry, material);
  mesh.position.y = y;
  group.add(mesh);
  return mesh;
}

/** Square version of a turned profile: four mitred sides. */
function squareLathe(points: Array<[number, number]>) {
  const geometry = new LatheGeometry(
    points.map(([x, y]) => new Vector2(Math.max(x, 0) * Math.SQRT2, y)),
    4,
    Math.PI / 4,
  ).toNonIndexed();
  geometry.computeVertexNormals();
  return geometry;
}

const turned = (points: Array<[number, number]>, square: boolean, segments = 40): BufferGeometry =>
  square ? squareLathe(points) : new LatheGeometry(profile(points), segments);

export function buildFixture(placed: PlacedFixture): FixtureVisual {
  const { fixture, product, axis } = placed;
  const { form } = product.option;
  const square = isSquare(product);
  const group = new Group();
  group.name = `fixture/${fixture.id}`;
  const body = bodyMaterial(fixture.product.finish);
  const normal = new Vector3(...fixture.normal).normalize();
  const front = new Vector3(...placed.front);
  const r = Math.min(0.16, Math.max(0.005, openingOf(product) / 2));

  switch (form) {
    case "downlight":
    case "adjustable":
    case "wall-washer": {
      orient(group, fixture.position, normal, front);
      const flange = 0.011;
      const depth = Math.max(0.035, r * 1.7);
      const lensRadius = r * 0.66;
      add(group, turned([[r + flange, 0.0005], [r + flange, -0.0012], [r + 0.001, -0.0022], [r - 0.0005, 0]], square), body);
      // Regressed cone, darker than the trim so the opening reads as deep.
      add(group, turned([[r, 0], [lensRadius * 1.02, depth]], square), coneMaterial(fixture.product.finish));
      const lens = new Mesh<BufferGeometry, MeshBasicMaterial>(square ? new BoxGeometry(lensRadius * 2, 0.0005, lensRadius * 2) : new CircleGeometry(lensRadius, 32), glow());
      const holder = new Group();
      holder.position.y = depth - 0.002;
      if (!square) lens.rotation.x = Math.PI / 2;
      holder.add(lens);
      // Tilted lamps lean inside the opening; washers show an angled lens.
      const lean = form === "wall-washer" ? 14 : Math.min(28, fixture.tilt);
      holder.rotation.x = -(lean * Math.PI) / 180;
      group.add(holder);
      add(group, square ? new BoxGeometry(r * 2, 0.001, r * 2) : new CircleGeometry(r, 24).rotateX(Math.PI / 2), coneMaterial(fixture.product.finish), depth + 0.004);
      return {
        group,
        lens,
        lensArea: square ? (lensRadius * 2) ** 2 : Math.PI * lensRadius ** 2,
        diffuse: false,
        hole:
          Math.abs(normal.y) > 0.7
            ? { x: fixture.position[0], y: fixture.position[1], z: fixture.position[2], radius: r + 0.003, square, turn: Math.atan2(front.x, front.z) }
            : null,
      };
    }
    case "surface": {
      orient(group, fixture.position, normal, front);
      const R = r + 0.008;
      const h = 0.13;
      add(group, turned([[0, 0], [R, 0], [R, -h], [R - 0.004, -h], [r * 0.8, -h + 0.035]], square), body);
      const lens = lensDisc(r * 0.8, square);
      // An aimed lamp leans inside the cylinder.
      const holder = new Group();
      holder.position.y = -h + 0.034;
      holder.rotation.x = -(Math.min(28, fixture.tilt) * Math.PI) / 180;
      holder.add(lens);
      group.add(holder);
      return { group, lens, lensArea: Math.PI * (r * 0.8) ** 2, diffuse: false, hole: null };
    }
    case "track": {
      orient(group, fixture.position, normal, front);
      // A stub of track so a single head reads as track lighting.
      add(group, new BoxGeometry(0.022, 0.018, 0.34), body, -0.009);
      add(group, new CylinderGeometry(0.006, 0.006, 0.05, 12), body, -0.04);
      const head = new Group();
      const down = new Vector3(...axis);
      orient(head, placed.position, down, front.clone());
      const R = r + 0.006;
      add(head, turned([[0, 0.075], [R * 0.86, 0.075], [R, 0.066], [R, -0.03], [R - 0.003, -0.03], [r * 0.85, -0.008]], false), body);
      const lens = lensDisc(r * 0.85, false);
      lens.position.y = -0.01;
      head.add(lens);
      const outer = new Group();
      outer.name = group.name;
      outer.add(group, head);
      return { group: outer, lens, lensArea: Math.PI * (r * 0.85) ** 2, diffuse: false, hole: null };
    }
    case "pendant-cone":
    case "pendant-globe": {
      const p = placed.position;
      orient(group, p, normal, new Vector3(0, 0, 1));
      const drop = Math.max(0.1, fixture.drop);
      add(group, new CylinderGeometry(0.0022, 0.0022, drop - 0.16, 8), bodyMaterial("black"), 0.16 + (drop - 0.16) / 2);
      add(group, new CylinderGeometry(0.05, 0.05, 0.02, 32), body, drop - 0.01);
      if (form === "pendant-cone") {
        add(group, new LatheGeometry(profile([[0.016, 0.19], [0.02, 0.15], [0.05, 0.11], [0.14, -0.03], [0.142, -0.036]]), 48), body);
        add(group, new LatheGeometry(profile([[0.03, 0.108], [0.048, 0.104], [0.139, -0.034]]), 48), bodyMaterial("white"));
        const lens = lensDisc(0.052, false);
        lens.position.y = 0.06;
        group.add(lens);
        return { group, lens, lensArea: Math.PI * 0.052 ** 2, diffuse: false, hole: null };
      }
      add(group, new CylinderGeometry(0.03, 0.036, 0.05, 32), body, 0.135);
      const globe = new Mesh<BufferGeometry, MeshBasicMaterial>(new SphereGeometry(0.115, 40, 28), glow());
      group.add(globe);
      return { group, lens: globe, lensArea: 4 * Math.PI * 0.115 ** 2, diffuse: true, hole: null };
    }
    case "sconce": {
      orient(group, fixture.position, new Vector3(0, -1, 0), normal);
      const plate = new Mesh(new BoxGeometry(0.06, 0.26, 0.012), body);
      plate.position.set(0, 0, 0.006);
      group.add(plate);
      const arm = new Mesh(new BoxGeometry(0.014, 0.014, 0.1), body);
      arm.position.set(0, -0.06, 0.06);
      group.add(arm);
      const shade = shadeMesh(0.062, 0.07, 0.2);
      shade.position.set(0, 0.02, 0.11);
      group.add(shade);
      return { group, lens: shade, lensArea: 2 * Math.PI * 0.066 * 0.2, diffuse: true, hole: null };
    }
    case "picture": {
      orient(group, fixture.position, new Vector3(0, -1, 0), normal);
      const bar = new Mesh(new CylinderGeometry(0.011, 0.011, 0.42, 20), body);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, 0.012, 0.17);
      group.add(bar);
      for (const x of [-0.05, 0.05]) {
        const arm = new Mesh(new BoxGeometry(0.008, 0.008, 0.17), body);
        arm.position.set(x, 0.012, 0.085);
        group.add(arm);
      }
      const lens = new Mesh<BufferGeometry, MeshBasicMaterial>(new BoxGeometry(0.4, 0.001, 0.014), glow());
      lens.position.set(0, 0, 0.17);
      group.add(lens);
      return { group, lens, lensArea: 0.4 * 0.014, diffuse: false, hole: null };
    }
    case "step": {
      orient(group, fixture.position, new Vector3(0, -1, 0), normal);
      const plate = new Mesh(new BoxGeometry(0.1, 0.055, 0.005), body);
      plate.position.z = 0.0025;
      group.add(plate);
      const lens = new Mesh<BufferGeometry, MeshBasicMaterial>(new BoxGeometry(0.078, 0.014, 0.001), glow());
      lens.position.set(0, 0.008, 0.0056);
      group.add(lens);
      return { group, lens, lensArea: 0.078 * 0.014, diffuse: false, hole: null };
    }
    case "table-lamp":
    case "floor-lamp": {
      orient(group, fixture.position, new Vector3(0, -1, 0), new Vector3(0, 0, 1));
      const bulb = LAMP_HEIGHT[form];
      const shadeRadius = form === "table-lamp" ? 0.17 : 0.2;
      const shadeHeight = form === "table-lamp" ? 0.22 : 0.26;
      if (form === "table-lamp") {
        add(group, new LatheGeometry(profile([[0, 0], [0.07, 0], [0.075, 0.012], [0.095, 0.07], [0.088, 0.15], [0.045, 0.225], [0.016, 0.255], [0.012, 0.3], [0, 0.3]]), 40), ceramic);
      } else {
        add(group, new CylinderGeometry(0.14, 0.14, 0.02, 48), body, 0.01);
        add(group, new CylinderGeometry(0.008, 0.008, bulb - 0.1, 16), body, (bulb - 0.1) / 2);
      }
      const shade = shadeMesh(shadeRadius * 0.84, shadeRadius, shadeHeight);
      shade.position.y = bulb;
      group.add(shade);
      return { group, lens: shade, lensArea: 2 * Math.PI * shadeRadius * 0.92 * shadeHeight, diffuse: true, hole: null };
    }
    case "linear":
      // Linear products are runs, not fixtures; nothing sensible to draw here.
      return { group, lens: null, lensArea: 0, diffuse: false, hole: null };
  }
}

const ceramic = new MeshStandardMaterial({ color: "#cfc4b2", roughness: 0.35, name: "fixture-ceramic" });

const cones = new Map<string, MeshStandardMaterial>();
function coneMaterial(finish: string) {
  const dark = /black|bronze/i.test(finish);
  const key = dark ? "dark" : "light";
  let material = cones.get(key);
  if (!material) {
    material = new MeshStandardMaterial({ color: dark ? "#0b0b0b" : "#8f8e8a", roughness: 0.35, metalness: dark ? 0 : 0.6, side: DoubleSide });
    material.name = `fixture-cone-${key}`;
    cones.set(key, material);
  }
  return material;
}

function lensDisc(radius: number, square: boolean) {
  const geometry = square ? new BoxGeometry(radius * 2, 0.0005, radius * 2) : new CircleGeometry(radius, 32).rotateX(Math.PI / 2);
  return new Mesh<BufferGeometry, MeshBasicMaterial>(geometry, glow());
}

export type RunVisual = { group: Group; lens: Mesh<BufferGeometry, GlowLineMaterial>; lensWidth: number };

/** Aluminium channel with a lens; the lit part glows. */
export function buildRun(placed: PlacedRun): RunVisual {
  const profile = placed.product.family.profile ?? { width: 0.016, height: 0.01 };
  // Millwork grooves are drawn for a small channel; a bigger profile would show through a thin shelf.
  const size = placed.slot ? { width: Math.min(0.024, profile.width), height: Math.min(0.014, profile.height) } : profile;
  const group = new Group();
  group.name = `run/${placed.run.id}`;
  const along = new Vector3(placed.end[0] - placed.start[0], placed.end[1] - placed.start[1], placed.end[2] - placed.start[2]);
  const length = Math.max(0.001, along.length());
  along.normalize();
  const face = new Vector3(...placed.axis).normalize();
  const side = new Vector3().crossVectors(face, along).normalize();
  const middle = (a: readonly number[], b: readonly number[]) => new Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  const basis = new Matrix4().makeBasis(along, face, side);

  const channel = new Mesh(new BoxGeometry(length, size.height, size.width), bodyMaterial(placed.run.product.finish || "aluminum"));
  channel.matrixAutoUpdate = false;
  channel.matrix.copy(basis).setPosition(middle(placed.start, placed.end).addScaledVector(face, -size.height / 2 - 0.001));
  group.add(channel);

  const lensWidth = Math.min(0.02, size.width * 0.75);
  const half = Math.max(0.001, placed.litLength / 2);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute([-half, 0, 0, half, 0, 0, half, 0, 0, -half, 0, 0], 3));
  geometry.setAttribute("across", new Float32BufferAttribute([0, 1, 2, 3].flatMap(() => [0, 0, lensWidth / 2]), 3));
  geometry.setAttribute("along", new Float32BufferAttribute([0, 1, 2, 3].flatMap(() => [1, 0, 0]), 3));
  geometry.setAttribute("side", new Float32BufferAttribute([-1, -1, 1, 1], 1));
  geometry.setIndex([0, 2, 1, 0, 3, 2]);
  const lens = new Mesh<BufferGeometry, GlowLineMaterial>(geometry, new GlowLineMaterial());
  lens.matrixAutoUpdate = false;
  lens.matrix.copy(basis).setPosition(middle(placed.litStart, placed.litEnd).addScaledVector(face, 0.0004));
  group.add(lens);
  return { group, lens, lensWidth };
}

/** Frees what belongs to one fixture; body materials are shared and stay. */
export function disposeVisual(group: Group) {
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    (object.geometry as BufferGeometry).dispose();
    if (object.material instanceof MeshBasicMaterial || object.material instanceof GlowLineMaterial) object.material.dispose();
  });
}
