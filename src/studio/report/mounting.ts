/**
 * Lights that aren't on the surface they are meant to be on. Moving walls or
 * changing the ceiling can leave them behind, and a saved file can hold anything.
 */
import { ceilingReach, reachOf } from "../catalog/bodies";
import { dropOf } from "../light/assemble";
import { dot } from "../light/lights";
import { cableLength, hangRange } from "../model/hanging";
import { dropRange, gapToDevice } from "../model/placement";
import type { Room, Vec3 } from "../model/types";
import { formatLength } from "../model/units";
import { depthInside } from "../plan/geometry";
import { getElementDefinition } from "../scene/elements";
import { ceilingHeightAt, elementFrame, roomTop, wallBehind, wallFrame, wallHeight } from "../scene/frames";
import { kindOfSurface, openSpace, spaceNear } from "../scene/shell";
import { theSurface } from "../scene/surfaceNames";
import type { SceneGeometry, SceneMesh } from "../scene/types";
import { findingFor, lightNames, them, type Finding, type LightFacts } from "./findings";
import { groupBy, oneLine } from "./format";
import { closestStem, hangingLength, lineEdge, lowerEdge } from "./heights";
import type { FixtureFacts, ReportInput, RunFacts } from "./input";
import { productName } from "./product";

/** Metres a light may sit off its surface before it is worth mentioning. */
const SLACK = 0.02;
/** Lights this close to a piece of millwork count as mounted on it. */
const REACH = 0.03;
/** Fixtures closer than this are on the same spot. */
const SAME_SPOT = 0.05;

type Box = { min: Vec3; max: Vec3 };

function boundsOf({ positions }: SceneMesh): Box {
  const box: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  positions.forEach((value, index) => {
    const axis = index % 3;
    box.min[axis] = Math.min(box.min[axis], value);
    box.max[axis] = Math.max(box.max[axis], value);
  });
  return box;
}

/** Height of the lowest level face of a mesh over a floor position; Infinity where it has none. */
function lowestFace({ positions: p, indices }: SceneMesh, x: number, z: number) {
  let lowest = Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    const level = Math.abs(p[b + 1] - p[a + 1]) < 1e-4 && Math.abs(p[c + 1] - p[a + 1]) < 1e-4;
    if (!level) continue;
    // In plan, a point inside a triangle is on the same side of all three edges.
    const side = (from: number, to: number) => (p[to] - p[from]) * (z - p[from + 2]) - (p[to + 2] - p[from + 2]) * (x - p[from]);
    const sides = [side(a, b), side(b, c), side(c, a)];
    if (sides.every((value) => value >= -1e-6) || sides.every((value) => value <= 1e-6)) lowest = Math.min(lowest, p[a + 1]);
  }
  return lowest;
}

/** Answers "is there something at this point to mount a light on"; reads the meshes only when asked. */
function surfaces(scene: SceneGeometry) {
  let boxes: Box[] | null = null;
  return {
    /** Judged by the box around each part, so this says yes too often rather than too rarely. */
    onElement(point: Vec3) {
      boxes ??= scene.meshes.filter((mesh) => mesh.owner.kind === "element").map(boundsOf);
      return boxes.some(({ min, max }) => point.every((value, axis) => value >= min[axis] - REACH && value <= max[axis] + REACH));
    },
    /** The ceiling as seen from below: a floating panel hides the slab above it. */
    ceilingOver: (x: number, z: number) =>
      Math.min(
        ...scene.meshes.filter(({ owner }) => owner.kind === "surface" && kindOfSurface(owner.id) === "ceiling").map((mesh) => lowestFace(mesh, x, z)),
      ),
  };
}

type Surfaces = ReturnType<typeof surfaces>;

/** Points of a light that have to be inside the room, and the height it ends at for them. */
function anchors(light: LightFacts, room: Room): { points: Vec3[]; top: number } {
  if (light.kind === "run") {
    // A run on a millwork edge follows that edge, which can be inside a wall niche.
    return { points: light.run.slotId !== null && !light.detached ? [] : [light.start, light.end], top: roomTop(room) };
  }
  const { mount, position } = light.fixture;
  // For ceiling lights the distance to the ceiling says more than "outside", see offSurface.
  if (mount === "ceiling" || mount === "pendant") return { points: [position], top: Infinity };
  return { points: [position], top: mount === "wall" ? wallHeight(room, wallBehind(room, position, light.fixture.normal)) : roomTop(room) };
}

function outsideRoom(room: Room, [x, y, z]: Vec3, top: number) {
  return depthInside(spaceNear(room, x, z).outline, [], [x, z]) < -SLACK || y < -SLACK || y > top + SLACK;
}

type OffSurface = { surface: "ceiling" | "wall"; hidden: boolean; where: string };

/** How far a fixture is from its surface; null when it is where it should be or nobody can tell. */
function offSurface({ document: { room, view }, scene }: ReportInput, { fixture }: FixtureFacts, found: Surfaces): OffSurface | null {
  const { position, normal, mount } = fixture;
  if (mount === "ceiling" || mount === "pendant") {
    const [x, y, z] = position;
    const planned = ceilingHeightAt(room, x, z);
    if (Math.abs(planned - y) <= SLACK || found.onElement(position)) return null;
    const built = found.ceilingOver(x, z);
    const gap = (Number.isFinite(built) ? built : planned) - y;
    if (Math.abs(gap) <= SLACK) return null;
    // Above the ceiling none of its light gets into the room.
    return { surface: "ceiling", hidden: gap < 0, where: `${formatLength(Math.abs(gap), view.units)} ${gap < 0 ? "above" : "below"} the ceiling` };
  }
  if (mount === "wall") {
    const wall = wallBehind(room, position, normal);
    if (!wall) return null;
    const { origin, x: right, z: inward } = wallFrame(room, wall);
    const from: Vec3 = [position[0] - origin[0], position[1] - origin[1], position[2] - origin[2]];
    const [u, gap] = [dot(from, right), dot(from, inward)];
    // In a window or a door there is no wall to be on.
    if (Math.abs(gap) <= SLACK && scene.openings.some((hole) => hole.wall === wall && u > hole.u0 && u < hole.u1 && from[1] > hole.v0 && from[1] < hole.v1)) {
      return { surface: "wall", hidden: false, where: `over an opening in ${theSurface(room, wall)}` };
    }
    if (Math.abs(gap) <= SLACK || found.onElement(position)) return null;
    return { surface: "wall", hidden: false, where: `${formatLength(Math.abs(gap), view.units)} in front of ${theSurface(room, wall)}` };
  }
  // Lamps stand on furniture whose size isn't known here.
  return null;
}

/** Fixtures that share a spot, directly or through one between them. */
function sharedSpots(fixtures: FixtureFacts[]) {
  let spots: FixtureFacts[][] = [];
  for (const facts of fixtures) {
    const [x, y, z] = facts.fixture.position;
    const near = spots.filter((spot) =>
      spot.some(({ fixture: { position: p } }) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) <= SAME_SPOT + 1e-6),
    );
    spots = [...spots.filter((spot) => !near.includes(spot)), [...near.flat(), facts]];
  }
  return spots.filter((spot) => spot.length > 1);
}

const asLight = (facts: FixtureFacts): LightFacts => ({ ...facts, kind: "fixture" });
const asLine = (facts: RunFacts): LightFacts => ({ ...facts, kind: "run" });

/** Lights that share their place on the ceiling with a speaker, a detector or an air slot, each with the name of that. */
function onDevices({ document: { room, elements }, fixtures }: ReportInput) {
  const overhead = fixtures.filter(({ fixture }) => fixture.normal[1] < -0.7);
  // The piece of track under a head only stands for the track, which is laid out later.
  const reach = ({ product }: FixtureFacts) => (product.option.form === "track" ? reachOf(product) : ceilingReach(product));
  return elements
    .filter(({ ceiling }) => ceiling)
    .flatMap((device) => {
      const level = elementFrame(room, device).origin[1];
      const name = oneLine(device.name) || getElementDefinition(device.kind)?.label || "a device";
      return overhead
        .filter((facts) => {
          const [x, y, z] = facts.fixture.position;
          return Math.abs(y - level) <= SLACK && gapToDevice(room, device, [x, z]) < reach(facts) - SLACK / 4;
        })
        .map((facts) => ({ light: asLight(facts), name }));
    });
}

export function mountingFindings(input: ReportInput, lights: LightFacts[]): Finding[] {
  const { room } = input.document;
  const found = surfaces(input.scene);
  const findings: Finding[] = [];

  const outside = lights.filter((light) => {
    const { points, top } = anchors(light, room);
    return points.some((point) => outsideRoom(room, point, top) && !found.onElement(point));
  });
  if (outside.length > 0) {
    findings.push(
      findingFor(outside, {
        topic: "outside",
        severity: "problem",
        title: "Outside the room",
        detail: `${lightNames(outside)}: past the walls, the floor or the ceiling. Move ${them(outside)} back into the room.`,
      }),
    );
  }

  const loose = input.fixtures.flatMap((facts) => {
    const reported = outside.some((light) => light.kind === "fixture" && light.fixture === facts.fixture);
    const off = reported ? null : offSurface(input, facts, found);
    return off ? [{ light: asLight(facts), off }] : [];
  });
  for (const group of groupBy(loose, ({ off }) => off.where)) {
    const members = group.map(({ light }) => light);
    const { surface, hidden, where } = group[0].off;
    findings.push(
      findingFor(members, {
        topic: "surface",
        severity: hidden ? "problem" : "check",
        title: `Not on the ${surface}`,
        detail: `${lightNames(members)}: ${where}. Move ${them(members)} back onto the ${surface}.`,
      }),
    );
  }

  const hanging = input.fixtures.filter(({ fixture }) => fixture.mount === "pendant");
  const lines = input.runs.filter(({ cables }) => cables.length > 0);
  const sunken = hanging.filter((facts) => lowerEdge(facts) < -SLACK).map(asLight);
  if (sunken.length > 0) {
    findings.push(
      findingFor(sunken, {
        topic: "drop",
        severity: "problem",
        title: "Pendant hangs into the floor",
        detail: `${lightNames(sunken)}: the drop is longer than the ceiling is high. Shorten it.`,
      }),
    );
  }

  const inFurniture = [
    ...hanging
      .filter((facts) => lowerEdge(facts) >= -SLACK && dropOf(facts.fixture, facts.product) > dropRange(input.document, facts.fixture.position, facts.product, facts.fixture.heading)[1] + 0.05)
      .map(asLight),
    ...lines.filter((facts) => lineEdge(facts) >= -SLACK && facts.start[1] < hangRange(input.document, facts, facts.product)[0] - 0.05).map(asLine),
  ];
  if (inFurniture.length > 0) {
    findings.push(
      findingFor(inFurniture, {
        topic: "drop",
        severity: "check",
        title: "Pendant hangs into furniture",
        detail: `${lightNames(inFurniture)}: lower than the top of what is below. Hang ${them(inFurniture)} higher.`,
      }),
    );
  }

  // One line of pendants can come on a cable and on a stem.
  const suspension = ({ product: { family, option } }: Pick<LightFacts, "product">) => `${family.id} ${option.hangsOn}`;
  const tooLong = ({ option }: LightFacts["product"], length: number) => length > (option.longestDrop?.length ?? Infinity) + SLACK / 10;
  const tooLow = hanging.filter((facts) => tooLong(facts.product, hangingLength(facts)));
  for (const members of groupBy([...tooLow.map(asLight), ...lines.filter(({ product, cables }) => tooLong(product, cableLength(cables))).map(asLine)], suspension)) {
    const [{ product }] = members;
    const longest = product.option.longestDrop!;
    findings.push(
      findingFor(members, {
        topic: "cable",
        severity: "check",
        title: "Hangs lower than the maker's longest cable",
        detail: `${lightNames(members)}: ${productName(product)} is listed with up to ${formatLength(longest.length, input.document.view.units)} of ${product.option.hangsOn ?? "cable"}. Hang ${them(members)} higher, or ask for a longer one.`,
        citations: [longest.citation],
        unverified: product.unverified,
      }),
    );
  }

  const offTheList = hanging.filter((facts) => !tooLow.includes(facts) && closestStem(facts) !== null);
  for (const group of groupBy(offTheList, suspension)) {
    const [{ product }] = group;
    const { stems } = product.option;
    const members = group.map(asLight);
    findings.push(
      findingFor(members, {
        topic: "stem",
        severity: "check",
        title: "Stem length isn't on the maker's list",
        detail: `${lightNames(members)}: ${productName(product)} comes with stems of ${stems!.text}. Hang ${them(members)} on one of these, or ask for another length.`,
        citations: [stems!.citation],
        unverified: product.unverified,
      }),
    );
  }

  for (const group of groupBy(onDevices(input), ({ name }) => name)) {
    const members = group.map(({ light }) => light);
    findings.push(
      findingFor(members, {
        topic: `device ${group[0].name}`,
        severity: "problem",
        title: "Light on a ceiling device",
        detail: `${lightNames(members)}: in the same place as ${group[0].name}. Move ${them(members)} to one side.`,
      }),
    );
  }

  for (const spot of sharedSpots(input.fixtures)) {
    const members = spot.map(asLight);
    findings.push(
      findingFor(members, {
        topic: "spot",
        severity: "check",
        title: "Fixtures on the same spot",
        detail: `${lightNames(members)}: on top of each other. Keep one, or move them apart.`,
      }),
    );
  }
  return findings;
}
