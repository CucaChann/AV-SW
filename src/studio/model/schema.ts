/** Checks a studio document read from a file or from browser storage. */
import { z } from "zod";
import { getElementDefinition } from "../scene/elements";
import { shellOf } from "../scene/shell";
import type { Element, StudioDocument } from "./types";
import { upgraded } from "./upgrade";

/** Longest name or note, in characters. Text fields stop there. */
export const TEXT_LENGTH = 4000;
/** Farthest place, in metres from the middle of the room. */
const FAR = 100;

const id = z.string().min(1).max(200);
// A long text is no reason to lose the room. It is cut, but never through the middle of a character.
const label = z.string().transform((text) => (text.length > TEXT_LENGTH ? text.slice(0, TEXT_LENGTH).replace(/[\ud800-\udbff]$/, "") : text));
const number = z.number().finite();
const vec3 = z.tuple([number, number, number]);
type Point = z.infer<typeof vec3>;
// Something far away is no reason to lose the room either: it comes back.
const near = (value: number) => Math.min(FAR, Math.max(-FAR, value));
const place = number.transform(near);
// Ceiling steps are divided into small pieces for the light. A kilometre of them would fill the memory.
const step = number.max(5);
const wall = z.enum(["north", "east", "south", "west"]);

const ceiling = z.discriminatedUnion("type", [
  z.object({ type: z.literal("flat") }),
  z.object({
    type: z.literal("tray"),
    border: step.positive(),
    rise: step.positive(),
    trough: step.positive(),
    lip: step.nonnegative(),
  }),
  z.object({ type: z.literal("floating"), gap: step.positive(), drop: step.positive() }),
]);

const room = z.object({
  width: number.min(1).max(40),
  depth: number.min(1).max(40),
  height: number.min(1.8).max(12),
  ceiling,
  finishes: z.object({ floor: id, ceiling: id, north: id, east: id, south: id, west: id }),
  baseboard: z.boolean(),
});

const element = z.object({
  id,
  kind: id,
  name: label,
  wall: wall.nullable(),
  ceiling: z.boolean().optional(),
  along: place,
  x: place,
  z: place,
  rotation: number,
  elevation: place,
  params: z.record(z.string(), number),
  finishes: z.record(z.string(), z.string()),
  modelId: id.optional(),
});

const product = z.object({
  familyId: id,
  optionId: id,
  cctK: number.min(1000).max(20000),
  finish: label,
  iesId: id.optional(),
  generic: z.object({ beamDeg: number, lumens: number.nonnegative(), watts: number.nonnegative() }).optional(),
});

const fixture = z.object({
  id,
  tag: z.string().max(40),
  product,
  mount: z.enum(["ceiling", "wall", "floor", "pendant"]),
  position: z.tuple([place, place, place]),
  normal: vec3,
  tilt: number,
  heading: number,
  drop: number.nonnegative().pipe(place),
  zoneId: id,
  notes: label,
});

const run = z.object({
  id,
  tag: z.string().max(40),
  product,
  slotId: z.string().max(200).nullable(),
  start: vec3,
  end: vec3,
  normal: vec3,
  roll: number,
  flip: z.boolean().optional(),
  led: z.enum(["full", "centered", "start", "end"]),
  ledLength: number.positive().pipe(place).nullable(),
  zoneId: id,
  notes: label,
});

/** Brings a run back in one piece: it gets shorter only when it is longer than all the space there is. */
function nearRun<T extends { start: Point; end: Point }>(run: T): T {
  const [start, end]: Point[] = [[...run.start], [...run.end]];
  for (const axis of [0, 1, 2] as const) {
    const most = Math.max(start[axis], end[axis]);
    const shift = most > FAR ? FAR - most : Math.max(0, -FAR - Math.min(start[axis], end[axis]));
    for (const point of [start, end]) point[axis] = near(point[axis] + shift);
  }
  return { ...run, start, end };
}

const zoneSetting = z.object({
  level: number.min(0).max(1),
  cctK: number.nullable(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable(),
});

const moment = z.object({
  day: z.number().int().min(1).max(365),
  time: number.min(0).max(1440),
  sky: z.enum(["clear", "partly", "overcast"]),
  moon: z.boolean(),
});

const site = z.object({
  name: label,
  latitude: number.min(-90).max(90),
  longitude: number.min(-180).max(180),
  timeZone: z.string().min(1).max(80),
  turn: number,
});

/** Most of a power supply a project can ask to leave unused, percent. */
export const MAX_DRIVER_RESERVE_PCT = 80;

const documentSchema = z.object({
  version: z.literal(1),
  id,
  name: label,
  room,
  elements: z.array(element).max(2000),
  fixtures: z.array(fixture).max(5000),
  runs: z.array(run.transform(nearRun)).max(5000),
  zones: z
    .array(
      z.object({
        id,
        name: label,
        control: z.enum(["phase", "0-10v", "dali", "lutron-ecosystem", "lutron-ketra", "dmx", "switched"]),
      }),
    )
    .min(1)
    .max(500),
  scenes: z.array(z.object({ id, name: label, zones: z.record(z.string(), zoneSetting), outdoors: moment.optional() })).min(1).max(200),
  activeSceneId: id,
  site,
  driverReservePct: number.min(0).max(MAX_DRIVER_RESERVE_PCT).optional(),
  view: z.object({
    outdoors: moment,
    exposure: number,
    whiteBalanceK: number.nullable(),
    units: z.enum(["imperial", "metric"]),
    workPlane: number.nonnegative(),
  }),
  // Any length, because rooms were saved with larger IES files than can be loaded now.
  ies: z.array(z.object({ id, name: label, text: z.string() })).max(300),
  views: z.array(z.object({ id, name: label, position: vec3, target: vec3, fov: number.min(5).max(120) })).max(1000).optional(),
});

export class StudioFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudioFileError";
  }
}

/** Parses unknown data into a document, or explains why it can't. */
export function parseStudioDocument(data: unknown): StudioDocument {
  const version = typeof data === "object" && data !== null && "version" in data ? data.version : undefined;
  if (typeof version === "number" && version > 1) {
    throw new StudioFileError("This room was saved by a newer version of Light Studio. Update the app to open it.");
  }
  const result = documentSchema.safeParse(upgraded(data));
  if (!result.success) {
    const looksLikeRoom = typeof data === "object" && data !== null && "room" in data && "fixtures" in data;
    if (!looksLikeRoom) throw new StudioFileError("This isn't a Light Studio room.");
    throw new StudioFileError(`This room is damaged and can't be opened. The first problem is at "${result.error.issues[0].path.join(".")}".`);
  }
  return repair(result.data);
}

/** Mends references a hand-edited or partly damaged file may have broken. */
function repair(document: StudioDocument): StudioDocument {
  const zones = new Set(document.zones.map((zone) => zone.id));
  const fallback = document.zones[0].id;
  const inZone = <T extends { zoneId: string }>(item: T): T => (zones.has(item.zoneId) ? item : { ...item, zoneId: fallback });
  return {
    ...document,
    fixtures: document.fixtures.map(inZone),
    runs: document.runs.map(inZone),
    activeSceneId: document.scenes.some((scene) => scene.id === document.activeSceneId) ? document.activeSceneId : document.scenes[0].id,
    elements: document.elements.map((item) => mounted(item.wall && !shellOf(document.room).faces.has(item.wall) ? { ...item, wall: null } : item)),
  };
}

/** One place for each piece: on a wall, on the ceiling or on the floor. */
function mounted({ ceiling, ...element }: Element): Element {
  if (element.wall) return element;
  // Versions of the app that don't know the ceiling leave the mark out when they save.
  const above = ceiling ?? getElementDefinition(element.kind)?.mount === "ceiling";
  return above ? { ...element, ceiling: true } : element;
}
