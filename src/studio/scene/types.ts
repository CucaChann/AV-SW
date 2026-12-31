/** What the scene builder produces: meshes to draw and light, and places to mount linear light. */
import type { SurfaceId, Vec3, WallId } from "../model/types";
import type { MeshData } from "./meshBuilder";

export type MeshOwner = { kind: "surface"; id: SurfaceId } | { kind: "element"; id: string };

export type SceneMesh = MeshData & {
  /** Stable name, unique in the scene: "room/floor", "el3/shelves". */
  id: string;
  owner: MeshOwner;
  finish: string;
  occludes: boolean;
  receives: boolean;
  /** Lit from either side: drapery, leaves. */
  twoSided?: boolean;
  /** Size of bounce-light cells; larger for big plain surfaces. */
  cellSize?: number;
  /** Shown in one even tone whatever the light: walls cut through for the view from above. */
  plain?: true;
  /** Hidden while the camera is behind this surface, so the room can be seen from outside. */
  hideBehind?: WallId | "ceiling";
};

export type SlotKind =
  | "cove"
  | "perimeter"
  | "shelf"
  | "niche"
  | "under-cabinet"
  | "toe-kick"
  | "counter"
  | "mirror"
  | "headboard"
  | "panel"
  | "stair"
  | "drapery"
  | "closet";

/** An edge made to hold a linear light, with the direction its lens should face. */
export type LightSlot = {
  /** "<owner>/<key>"; runs refer to it and follow it when the millwork changes. */
  id: string;
  ownerId: string;
  kind: SlotKind;
  label: string;
  start: Vec3;
  end: Vec3;
  normal: Vec3;
};

/** A hole in a wall, in metres: `u` from the wall's centre to the right, `v` up from the floor. */
export type Opening = {
  wall: WallId;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** Daylight comes through. */
  window: boolean;
  /** Goes all the way through the wall. A niche doesn't. */
  through?: boolean;
  /** Thickness of the wall, where the opening leads into another room. */
  depth?: number;
};

export type ModelPlacement = {
  elementId: string;
  modelId: string;
  position: Vec3;
  /** Degrees around the vertical axis. */
  rotation: number;
  scale: number;
  /** Set for models standing against or hanging on a wall. */
  hideBehind?: WallId;
};

/** Glass panes, drawn with reflections but ignored by the light solver. */
export type Pane = {
  id: string;
  ownerId: string;
  /** Four corners, counter-clockwise seen from inside the room. */
  corners: [Vec3, Vec3, Vec3, Vec3];
  kind: "window" | "glass" | "mirror";
  hideBehind?: WallId;
};

export type SceneGeometry = {
  meshes: SceneMesh[];
  slots: LightSlot[];
  openings: Opening[];
  panes: Pane[];
  models: ModelPlacement[];
};
