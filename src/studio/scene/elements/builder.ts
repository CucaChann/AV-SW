/** Shared plumbing for the parametric elements (millwork, openings, features). */
import type { Element, Room, Vec3 } from "../../model/types";
import { toBuildable } from "../../model/units";
import { rowsOf, type FinishUse } from "../finishes";
import { elementFrame, faceOf, wallHeight } from "../frames";
import { directionToWorld, MeshBuilder, seededNumbers, toWorld, type Frame } from "../meshBuilder";
import { roomAround } from "../roomOf";
import { beyond, type Beyond } from "../shell";
import type { LightSlot, Opening, Pane, SceneMesh, SlotKind } from "../types";

export type ElementGroup = "Openings" | "Millwork" | "Kitchen and bath" | "Features" | "Soft goods" | "Furniture" | "Devices";

export type ParamSpec = {
  key: string;
  label: string;
  kind: "length" | "count" | "toggle" | "choice";
  min: number;
  max: number;
  default: number;
  options?: Array<{ value: number; label: string }>;
  /** Only for an opening that leads into another room, or only for one that doesn't. */
  betweenRooms?: boolean;
};

export type FinishSpec = { key: string; label: string; uses: FinishUse[]; default: string };

export type ElementSize = { width: number; height: number; depth: number };

export type ElementDefinition = {
  kind: string;
  label: string;
  group: ElementGroup;
  mount: "wall" | "floor" | "ceiling";
  params: ParamSpec[];
  finishes: FinishSpec[];
  /** Bottom of a newly placed element above the floor. */
  defaultElevation?: number;
  /** Other words people look for it with. */
  alsoCalled?: string;
  /** Lets the user raise and lower it. */
  hangs?: boolean;
  /** Whole from behind as well: it stays when a view from above leaves out the wall it is at. */
  standsAlone?: true;
  /** Only makes sense in a wall between two rooms. */
  betweenRooms?: true;
  /** Its height is given to its middle and stays there when its size changes, as for switches and outlets. */
  heightToMiddle?: boolean;
  /** A circle as wide as its width, where others take up a rectangle. */
  round?(params: Record<string, number>): boolean;
  /** `room` is the one it is in. */
  size(params: Record<string, number>, room: Room): ElementSize;
  build(builder: ElementBuilder): void;
};

export const length = (key: string, label: string, value: number, min: number, max: number): ParamSpec => ({
  key,
  label,
  kind: "length",
  min,
  max,
  default: Math.min(max, Math.max(min, toBuildable(value))),
});
export const count = (key: string, label: string, value: number, min: number, max: number): ParamSpec => ({
  key,
  label,
  kind: "count",
  min,
  max,
  default: value,
});
export const toggle = (key: string, label: string, on: boolean): ParamSpec => ({
  key,
  label,
  kind: "toggle",
  min: 0,
  max: 1,
  default: on ? 1 : 0,
});
export const choice = (key: string, label: string, value: number, options: Array<{ value: number; label: string }>): ParamSpec => ({
  key,
  label,
  kind: "choice",
  min: Math.min(...options.map((option) => option.value)),
  max: Math.max(...options.map((option) => option.value)),
  default: value,
  options,
});

/** Value of a parameter, held inside its allowed range. */
export function paramValue(definition: ElementDefinition, element: Element, key: string) {
  const spec = definition.params.find((item) => item.key === key);
  const raw = element.params[key];
  if (!spec) return Number.isFinite(raw) ? raw : 0;
  const value = Number.isFinite(raw) ? raw : spec.default;
  if (spec.options) {
    return spec.options.reduce((best, option) => (Math.abs(option.value - value) < Math.abs(best - value) ? option.value : best), spec.default);
  }
  const held = Math.min(spec.max, Math.max(spec.min, value));
  return spec.kind === "length" ? held : Math.round(held);
}

/** Lens height below the surface a strip is mounted under. */
export const LENS = 0.012;

/** Ceiling over a light this far off the wall. A floating one is open to the slab along the wall, but not farther into the room. */
export function ceilingOver(room: Room, off: number) {
  return room.ceiling.type === "floating" && off >= room.ceiling.gap ? room.height : wallHeight(room);
}

/** Edges are eased this much, as a cabinetmaker does with sandpaper. */
const EASED = 0.0012;

export class ElementBuilder {
  readonly frame: Frame;
  readonly slots: LightSlot[] = [];
  readonly openings: Opening[] = [];
  readonly panes: Pane[] = [];
  private parts = new Map<string, { builder: MeshBuilder; finish: string; options: Partial<SceneMesh> }>();

  /** The room it is in: in a home with many, its own height, ceiling and floor. */
  readonly room: Room;

  constructor(
    readonly home: Room,
    readonly element: Element,
    readonly definition: ElementDefinition,
  ) {
    this.frame = elementFrame(home, element);
    this.room = roomAround(home, element);
  }

  p(key: string) {
    return paramValue(this.definition, this.element, key);
  }

  finish(key: string) {
    return this.element.finishes[key] ?? this.definition.finishes.find((item) => item.key === key)?.default ?? key;
  }

  /** Mesh for one part. `finish` is a finish slot of this element, or a finish id. */
  part(name: string, finish: string, options: Partial<SceneMesh> = {}): MeshBuilder {
    let part = this.parts.get(name);
    if (!part) {
      const id = this.finish(finish);
      part = { builder: new MeshBuilder(this.frame, { seed: this.element.id, rows: rowsOf(id), soft: EASED }), finish: id, options };
      this.parts.set(name, part);
    }
    return part.builder;
  }

  /** Edge for a linear light, in the element's own coordinates. */
  slot(key: string, kind: SlotKind, label: string, start: Vec3, end: Vec3, normal: Vec3) {
    const length = Math.hypot(...normal);
    this.slots.push({
      id: `${this.element.id}/${key}`,
      ownerId: this.element.id,
      kind,
      label,
      start: toWorld(this.frame, start),
      end: toWorld(this.frame, end),
      normal: directionToWorld(this.frame, [normal[0] / length, normal[1] / length, normal[2] / length]),
    });
  }

  /** Cuts the wall behind the element, as for a niche; coordinates are the element's own. */
  recess(x0: number, x1: number, y0: number, y1: number) {
    this.cut(x0, x1, y0, y1, {});
  }

  /** Cuts all the way through the wall. Tells how thick it is and what is there, if that is another room. */
  opening(x0: number, x1: number, y0: number, y1: number, window: boolean): Beyond | null {
    this.cut(x0, x1, y0, y1, { window, through: true });
    return this.behind(x0, x1);
  }

  /** The room behind a stretch of the wall. */
  behind(x0: number, x1: number): Beyond | null {
    const { wall, along } = this.element;
    return wall ? beyond(this.home, faceOf(this.home, wall), along + x0, along + x1) : null;
  }

  private cut(x0: number, x1: number, y0: number, y1: number, kind: Partial<Opening>) {
    const { wall, along, elevation } = this.element;
    if (wall) this.openings.push({ wall, u0: along + x0, u1: along + x1, v0: elevation + y0, v1: elevation + y1, window: false, ...kind });
  }

  /** Glass or mirror rectangle facing the room at depth z. */
  pane(key: string, kind: Pane["kind"], x0: number, x1: number, y0: number, y1: number, z: number) {
    const corner = (x: number, y: number) => toWorld(this.frame, [x, y, z]);
    this.panes.push({
      id: `${this.element.id}/${key}`,
      ownerId: this.element.id,
      kind,
      corners: [corner(x0, y0), corner(x1, y0), corner(x1, y1), corner(x0, y1)],
      ...(this.element.wall ? { hideBehind: this.element.wall } : {}),
    });
  }

  build(): SceneMesh[] {
    const meshes: SceneMesh[] = [];
    for (const [name, { builder, finish, options }] of this.parts) {
      if (builder.empty) continue;
      meshes.push({
        ...builder.build(),
        id: `${this.element.id}/${name}`,
        owner: { kind: "element", id: this.element.id },
        finish,
        occludes: true,
        receives: true,
        cellSize: 0.12,
        ...(this.definition.standsAlone ? {} : this.element.wall ? { hideBehind: this.element.wall } : this.element.ceiling ? { hideBehind: "ceiling" as const } : {}),
        ...options,
      });
    }
    return meshes;
  }
}

/** Repeatable random numbers, so decor never changes between rebuilds. */
export const seededRandom = seededNumbers;
