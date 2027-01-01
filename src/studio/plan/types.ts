/**
 * A floor plan: walls between corners, the rooms they enclose, and the doors
 * and windows in them. Metres, with x to the east and z to the south like the
 * rest of the studio.
 */
import type { CeilingSpec } from "../model/types";
import type { RoomKind } from "./roomKind";

/** A place on the floor: x and z. */
export type Point = [number, number];

export type PlanCorner = { id: string; x: number; z: number };

/**
 * A straight wall, centred on the line between two corners. It may also end on
 * another wall without sharing a corner with it.
 */
export type PlanWall = {
  id: string;
  /** Corner ids. */
  from: string;
  to: string;
  thickness: number;
  /** No wall, only a line that tells two rooms apart, as between a kitchen and a living room. */
  open?: boolean;
};

export type PlanRoom = {
  id: string;
  name: string;
  /** A point well inside, where its name is written. The walls around it make the room. */
  x: number;
  z: number;
  /** Floor to ceiling, metres; the height of the whole floor when left out. */
  height?: number;
  ceiling?: CeilingSpec;
  /** A shaft or another closed space that nobody enters: it isn't built or lit. */
  shaft?: boolean;
  /** What it is for, where its name doesn't say so or says something else. */
  use?: RoomKind;
};

/** The drawing a plan was read from, to lay under its walls. */
export type PlanUnderlay = {
  /** File name. */
  name: string;
  /** The picture, as a data URL. */
  image: string;
  /** Its middle, its size in metres, and how far it is turned clockwise, degrees. */
  x: number;
  z: number;
  width: number;
  depth: number;
  turn: number;
};

export type FloorPlan = {
  corners: PlanCorner[];
  walls: PlanWall[];
  rooms: PlanRoom[];
  underlay?: PlanUnderlay;
};

export type OpeningKind = "door" | "double-door" | "sliding-door" | "garage-door" | "passage" | "window";

/** A door, a window or an open passage in a wall. */
export type PlanOpening = {
  id: string;
  wallId: string;
  kind: OpeningKind;
  /** Metres from the wall's first corner to the middle of the opening. */
  at: number;
  width: number;
  /** Bottom and top, metres above the floor. */
  sill: number;
  head: number;
  /** Doors: the end of the wall the hinges are at. */
  hinge?: "from" | "to";
  /** Doors: the side the leaf opens to, looking from the wall's first corner to its second. */
  opens?: "left" | "right";
};

/** What reading a drawing gives and what the plan editor changes. */
export type PlanDraft = { plan: FloorPlan; openings: PlanOpening[] };
