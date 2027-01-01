/**
 * Pieces that don't fit the room they are in, and lamps with nothing under them.
 * Another room size or a wider bookcase can do that, and from inside the room it
 * doesn't show: the walls hide what sticks out, while the light on it is still ordered.
 */
import { elementSize } from "../model/placement";
import { holderFinder } from "../model/standing";
import type { Element, Room, WallId } from "../model/types";
import { formatLength, inches } from "../model/units";
import { depthInside, distanceToSegment } from "../plan/geometry";
import type { Point } from "../plan/types";
import { getElementDefinition } from "../scene/elements";
import { paramValue } from "../scene/elements/builder";
import { ceilingHeightAt, elementFrame, floorFrame, wallHeight, wallLength } from "../scene/frames";
import { getFurniture } from "../scene/furniture";
import { toWorld } from "../scene/meshBuilder";
import { openSpace, spaceNear, type Face } from "../scene/shell";
import { theSurface } from "../scene/surfaceNames";
import type { SceneGeometry } from "../scene/types";
import { findingFor, lightNames, them, type Finding, type LightFacts } from "./findings";
import { groupBy, oneLine, tagList } from "./format";
import type { ReportInput } from "./input";

/** An inch over is still scribed to the wall on site. */
const SLACK = inches(1);
/** Lamps up to this height stand on the floor or a rug. */
const OFF_FLOOR = 0.05;

/** What a piece takes up from its middle to each side, metres; seen from its front, `left` and `right` as in `along`. */
type Footprint = { left: number; right: number; back: number; front: number };

const evenly = (width: number, depth: number): Footprint => ({ left: width / 2, right: width / 2, back: depth / 2, front: depth / 2 });

/**
 * As it is built, which can be less than its size says: a tub has its filler on
 * one side only. The casing of a door or a window doesn't count, it is cut
 * narrower where the next wall is in its way.
 */
function footprintOf(room: Room, scene: SceneGeometry, element: Element, { width, depth }: { width: number; depth: number }): Footprint {
  const definition = getElementDefinition(element.kind);
  if (definition?.group === "Openings") return evenly(paramValue(definition, element, "width"), depth);
  const { origin, x: right, z: front } = elementFrame(room, element);
  const own: Footprint = { left: -Infinity, right: -Infinity, back: -Infinity, front: -Infinity };
  for (const { owner, positions } of scene.meshes) {
    if (owner.kind !== "element" || owner.id !== element.id) continue;
    for (let i = 0; i < positions.length; i += 3) {
      const [dx, dz] = [positions[i] - origin[0], positions[i + 2] - origin[2]];
      const [across, out] = [dx * right[0] + dz * right[2], dx * front[0] + dz * front[2]];
      own.left = Math.max(own.left, -across);
      own.right = Math.max(own.right, across);
      own.back = Math.max(own.back, -out);
      own.front = Math.max(own.front, out);
    }
  }
  // Furniture models aren't among the meshes.
  return own.left === -Infinity ? evenly(width, depth) : own;
}

/** What a piece reaches past, and by how much. */
function overshoots(room: Room, { wall, along, x, z, rotation }: Element, { left, right, back, front }: Footprint) {
  if (wall) {
    const end = wallLength(room, wall) / 2;
    return [
      { past: `the left corner of ${theSurface(room, wall)}`, by: left - along - end },
      { past: `the right corner of ${theSurface(room, wall)}`, by: right + along - end },
    ].filter(({ by }) => by > SLACK);
  }
  // A turned piece may be round, so its corners prove nothing: this goes by the oval that fits its footprint.
  const frame = floorFrame(x, 0, z, rotation);
  const [halfWidth, halfDepth] = [(left + right) / 2, (back + front) / 2];
  const spaces = openSpace(room, spaceNear(room, x, z));
  const faces = spaces.flatMap((space) => space.faces);
  const past = new Map<WallId, number>();
  for (const { normal } of faces) {
    const across = (frame.x[0] * normal[0] + frame.x[2] * normal[1]) * halfWidth;
    const deep = (frame.z[0] * normal[0] + frame.z[2] * normal[1]) * halfDepth;
    const reach = Math.hypot(across, deep);
    if (reach === 0) continue;
    /** The point of the oval that is farthest toward this wall, or past it. */
    const [px, , pz] = toWorld(frame, [(right - left) / 2 - (across / reach) * halfWidth, 0, (front - back) / 2 - (deep / reach) * halfDepth]);
    const farthest: Point = [px, pz];
    // Behind the plane of a wall can still be in the room when that has more than four corners.
    if (spaces.some(({ outline }) => depthInside(outline, [], farthest) > -SLACK)) continue;
    // Other walls can face the same way. The nearest is the one it goes through.
    const away = ({ a, b }: Face) => distanceToSegment(a, b, farthest);
    const nearest = faces.reduce((best, face) => (away(face) < away(best) ? face : best));
    past.set(nearest.id, Math.max(past.get(nearest.id) ?? 0, away(nearest)));
  }
  return [...past].map(([id, by]) => ({ past: theSurface(room, id), by }));
}

function misfits({ document: { room, elements, runs, view }, scene }: ReportInput): Finding[] {
  const length = (meters: number) => formatLength(meters, view.units);
  return elements.flatMap((element) => {
    const label = getElementDefinition(element.kind)?.label ?? getFurniture(element.modelId)?.name;
    // Nobody knows the size of a piece that this version doesn't have.
    if (label === undefined) return [];
    const { wall, elevation } = element;
    const size = elementSize(element, room);
    const problem = (topic: string, title: string, detail: string): Finding => ({
      id: `${topic}:${element.id}`,
      severity: "problem",
      title,
      detail: `${oneLine(element.name) || label}: ${detail}`,
      target: { kind: "element", id: element.id },
      tags: [],
      citations: [],
      unverified: false,
    });

    const found: Finding[] = [];
    const wider = ({ left, right }: Footprint) => wall !== null && left + right > wallLength(room, wall) + SLACK;
    // Most pieces fit by their size. The meshes of the others say whether they really don't.
    let own = evenly(size.width, size.depth);
    if (wider(own) || overshoots(room, element, own).length > 0) own = footprintOf(room, scene, element, size);
    const over = overshoots(room, element, own);
    if (wall && wider(own)) {
      const lights = runs.filter((run) => run.slotId?.startsWith(`${element.id}/`)).map((run) => run.tag);
      found.push(
        problem(
          "too-wide",
          "Wider than its wall",
          `${length(own.left + own.right)} wide, on a wall of ${length(wallLength(room, wall))}. Make it narrower.` +
            (lights.length > 0 ? ` The linear light on it (${tagList(lights)}) is measured at this width too.` : ""),
        ),
      );
    } else if (over.length > 0) {
      found.push(problem("past-wall", "Reaches past the wall", `${over.map(({ past, by }) => `${length(by)} past ${past}`).join(", ")}. Move it into the room, or make it smaller.`));
    }

    const top = elevation + size.height;
    const ceiling = wall ? wallHeight(room, wall) : ceilingHeightAt(room, element.x, element.z);
    // A stair is meant to go on through the ceiling.
    if (element.kind !== "stair" && top > ceiling + SLACK) {
      found.push(problem("too-tall", "Higher than the ceiling", `its top is at ${length(top)}, and the ceiling at ${length(ceiling)}. Make it lower.`));
    }
    return found;
  });
}

/** Lamps left behind by the piece they stood on. */
function floatingLamps({ document, fixtures }: ReportInput): Finding[] {
  // One of the pieces this version doesn't have could be under it.
  if (document.elements.some(({ kind, modelId }) => !getElementDefinition(kind) && !getFurniture(modelId))) return [];
  const holderOf = holderFinder(document);
  const lamps = fixtures
    .filter(({ fixture }) => fixture.mount === "floor" && fixture.position[1] > OFF_FLOOR && holderOf(fixture) === null)
    .map((facts): LightFacts => ({ ...facts, kind: "fixture" }));
  const heightOf = (light: LightFacts) => (light.kind === "fixture" ? formatLength(light.fixture.position[1], document.view.units) : "");
  return groupBy(lamps, heightOf).map((group) =>
    findingFor(group, {
      topic: "in-the-air",
      severity: "check",
      title: "Lamp with nothing under it",
      detail: `${lightNames(group)}: ${heightOf(group[0])} above the floor, and not on a piece. Move ${them(group)} onto a piece or down to the floor.`,
    }),
  );
}

export const pieceFindings = (input: ReportInput): Finding[] => [...misfits(input), ...floatingLamps(input)];
