/**
 * Pieces that don't fit the room they are in, and lamps with nothing under them.
 * Another room size or a wider bookcase can do that, and from inside the room it
 * doesn't show: the walls hide what sticks out, while the light on it is still ordered.
 */
import { elementSize } from "../model/placement";
import { holderFinder } from "../model/standing";
import type { Element, Room } from "../model/types";
import { formatLength, inches } from "../model/units";
import { getElementDefinition } from "../scene/elements";
import { ceilingHeightAt, wallHeight, wallLength } from "../scene/frames";
import { getFurniture } from "../scene/furniture";
import { findingFor, lightNames, them, type Finding, type LightFacts } from "./findings";
import { groupBy, oneLine, tagList } from "./format";
import type { ReportInput } from "./input";

/** An inch over is still scribed to the wall on site. */
const SLACK = inches(1);
/** Lamps up to this height stand on the floor or a rug. */
const OFF_FLOOR = 0.05;

/** What a piece reaches past, and by how much. */
function overshoots(room: Room, { wall, along, x, z, rotation }: Element, { width, depth }: { width: number; depth: number }) {
  if (wall) {
    const half = (width - wallLength(room, wall)) / 2;
    return [
      { past: `the left corner of the ${wall} wall`, by: half - along },
      { past: `the right corner of the ${wall} wall`, by: half + along },
    ].filter(({ by }) => by > SLACK);
  }
  // A turned piece may be round, so its corners prove nothing: this is half the oval that fits its footprint.
  const angle = (rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const eastWest = (Math.hypot(width * c, depth * s) - room.width) / 2;
  const northSouth = (Math.hypot(width * s, depth * c) - room.depth) / 2;
  return [
    { past: "the west wall", by: eastWest - x },
    { past: "the east wall", by: eastWest + x },
    { past: "the north wall", by: northSouth - z },
    { past: "the south wall", by: northSouth + z },
  ].filter(({ by }) => by > SLACK);
}

function misfits({ document: { room, elements, runs, view } }: ReportInput): Finding[] {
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
    const over = overshoots(room, element, size);
    if (wall && size.width > wallLength(room, wall) + SLACK) {
      const lights = runs.filter((run) => run.slotId?.startsWith(`${element.id}/`)).map((run) => run.tag);
      found.push(
        problem(
          "too-wide",
          "Wider than its wall",
          `${length(size.width)} wide, on a wall of ${length(wallLength(room, wall))}. Make it narrower.` +
            (lights.length > 0 ? ` The linear light on it (${tagList(lights)}) is measured at this width too.` : ""),
        ),
      );
    } else if (over.length > 0) {
      found.push(problem("past-wall", "Reaches past the wall", `${over.map(({ past, by }) => `${length(by)} past ${past}`).join(", ")}. Move it into the room, or make it smaller.`));
    }

    const top = elevation + size.height;
    const ceiling = wall ? wallHeight(room) : ceilingHeightAt(room, element.x, element.z);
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
