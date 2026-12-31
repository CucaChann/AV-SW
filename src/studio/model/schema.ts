/** Checks a studio document read from a file or from browser storage. */
import { z } from "zod";
import { upgraded } from "./upgrade";
import { WALLS, type StudioDocument } from "./types";

const id = z.string().min(1).max(80);
const label = z.string().max(400);
const number = z.number().finite();
const vec3 = z.tuple([number, number, number]);
const wall = z.enum(["north", "east", "south", "west"]);

const ceiling = z.discriminatedUnion("type", [
  z.object({ type: z.literal("flat") }),
  z.object({
    type: z.literal("tray"),
    border: number.positive(),
    rise: number.positive(),
    trough: number.positive(),
    lip: number.nonnegative(),
  }),
  z.object({ type: z.literal("floating"), gap: number.positive(), drop: number.positive() }),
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
  along: number,
  x: number,
  z: number,
  rotation: number,
  elevation: number,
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
  position: vec3,
  normal: vec3,
  tilt: number,
  heading: number,
  drop: number.nonnegative(),
  zoneId: id,
  notes: z.string().max(4000),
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
  ledLength: number.positive().nullable(),
  zoneId: id,
  notes: z.string().max(4000),
});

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

const documentSchema = z.object({
  version: z.literal(1),
  id,
  name: label,
  room,
  elements: z.array(element).max(2000),
  fixtures: z.array(fixture).max(5000),
  runs: z.array(run).max(5000),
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
  view: z.object({
    outdoors: moment,
    exposure: number,
    whiteBalanceK: number.nullable(),
    units: z.enum(["imperial", "metric"]),
    workPlane: number.nonnegative(),
  }),
  ies: z.array(z.object({ id, name: label, text: z.string().max(2_000_000) })).max(300),
  views: z.array(z.object({ id, name: label, position: vec3, target: vec3, fov: number.min(5).max(120) })).max(100).optional(),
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
    elements: document.elements.map((item) => (item.wall && !WALLS.includes(item.wall) ? { ...item, wall: null } : item)),
  };
}
