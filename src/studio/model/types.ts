/**
 * Light Studio document: one room, what stands in it, and its lighting.
 *
 * Units are metres and degrees. Axes: x to the east, y up, z to the south. The
 * floor is y = 0 and the room is centred on x = z = 0. The interface shows feet
 * and inches; see units.ts.
 */

import type { FloorPlan } from "../plan/types";

export type Vec3 = [number, number, number];

/** A wall of a box-shaped room: "north", "east", "south" or "west". In a floor plan, "<room>/<wall>": the side of a wall that faces a room. */
export type WallId = string;
/** A wall, "floor" or "ceiling"; in a floor plan "floor/<room>" and "ceiling/<room>". */
export type SurfaceId = string;
/** The walls of a box-shaped room. */
export const WALLS = ["north", "east", "south", "west"] as const;

export type CeilingSpec =
  | { type: "flat" }
  /**
   * Dropped border around a raised centre, with a light trough hidden behind a
   * lip that washes the raised part. The classic residential cove.
   */
  | { type: "tray"; border: number; rise: number; trough: number; lip: number }
  /**
   * A dropped centre panel held off the walls; light in the gap grazes down the
   * walls and drapery.
   */
  | { type: "floating"; gap: number; drop: number };

export type Room = {
  /** Size of a box-shaped room; with a floor plan, of what fits all of it around x = z = 0. */
  width: number;
  depth: number;
  /** Floor to the lowest main ceiling plane. */
  height: number;
  ceiling: CeilingSpec;
  finishes: Record<SurfaceId, string>;
  baseboard: boolean;
  /** A whole floor instead of one room. Height and ceiling are then those of rooms that don't have their own. */
  plan?: FloorPlan;
};

/** Anything that isn't a light: openings, millwork, art, furniture. */
export type Element = {
  id: string;
  /** Key into the element registry (scene/elements). */
  kind: string;
  name: string;
  /** Set for elements that hang on or stand against a wall. */
  wall: WallId | null;
  /** Set for elements on the ceiling. They follow its height, so `elevation` means nothing for them. */
  ceiling?: boolean;
  /** Position along the wall, from its centre toward the right when facing it. */
  along: number;
  /** Position on the floor or the ceiling for elements that aren't on a wall. */
  x: number;
  z: number;
  /** Turn around the vertical axis, degrees; 0 faces south (+z). */
  rotation: number;
  /** Height above the floor, for elements that hang. */
  elevation: number;
  /** Dimensions and options, defined by the element's kind. */
  params: Record<string, number>;
  /** Finish ids by slot name, defined by the element's kind. */
  finishes: Record<string, string>;
  /** Furniture model id, for kind "model". */
  modelId?: string;
};

export type ProductChoice = {
  /** Catalog family, or "generic". */
  familyId: string;
  /** Catalog photometry row (beam, output, lens). */
  optionId: string;
  cctK: number;
  /** Trim or profile finish name, free text for the schedule. */
  finish: string;
  /** IES file loaded by the user; overrides the catalog beam. */
  iesId?: string;
  /** Generic products only. */
  generic?: { beamDeg: number; lumens: number; watts: number };
  /** Lamps only: the generic light that stands in for what the lamp is screwed into, and its finish. */
  holder?: { familyId: string; finish: string };
};

export type FixtureMount = "ceiling" | "wall" | "floor" | "pendant";

export type Fixture = {
  id: string;
  /** Mark on the plan and schedule: D1, D2... */
  tag: string;
  product: ProductChoice;
  mount: FixtureMount;
  /** Point on the mounting surface. */
  position: Vec3;
  /** Unit normal of the mounting surface, into the room. */
  normal: Vec3;
  /** Aim away from the surface normal, 0 = straight out. */
  tilt: number;
  /** Direction of the tilt (or of the wall, for wall washers) around the normal, degrees; 0 = north. */
  heading: number;
  /** Pendants: from the ceiling down to where the light comes from. */
  drop: number;
  /** Set into the floor itself, so a rug goes over it and not under it. */
  inFloor?: boolean;
  zoneId: string;
  notes: string;
};

export type LedPlacement = "full" | "centered" | "start" | "end";

/** One continuous piece of linear light. */
export type LinearRun = {
  id: string;
  tag: string;
  product: ProductChoice;
  /** Millwork edge the run is attached to; it follows that edge when the millwork changes. */
  slotId: string | null;
  start: Vec3;
  end: Vec3;
  /** Direction the lens faces. */
  normal: Vec3;
  /** Lean around the run's own axis, degrees. */
  roll: number;
  /** Turned end for end, so an asymmetric lens throws to the other side. */
  flip?: boolean;
  /** Where the lit part sits inside the channel when it is shorter than the channel. */
  led: LedPlacement;
  /** Lit length, metres; null = as long as the channel allows. */
  ledLength: number | null;
  zoneId: string;
  notes: string;
};

export type ControlType =
  | "phase"
  | "0-10v"
  | "dali"
  | "lutron-ecosystem"
  | "lutron-ketra"
  | "dmx"
  | "switched";

/** A control zone: everything on one dimmer. */
export type Zone = {
  id: string;
  /** In a home, only the layer of light: the room is said by `roomId`. `zoneTitle` puts both together. */
  name: string;
  control: ControlType;
  /** The room of a floor plan it belongs to. Without one it is for the whole home. */
  roomId?: string;
};

export type ZoneSetting = {
  /** Light output, 0 to 1. */
  level: number;
  /** Color temperature for tunable zones; null = the fixture's own. */
  cctK: number | null;
  /** Saturated color for full-color zones, "#rrggbb"; null = white. */
  color: string | null;
};

export type LightingScene = {
  id: string;
  name: string;
  zones: Record<string, ZoneSetting>;
  /** The scene's own time and sky; without it, the room's (`StudioView.outdoors`) stays. */
  outdoors?: Moment;
};

/** Where the building stands and how the room is turned in it, for sun and sky. */
export type Site = {
  name: string;
  /** Degrees, north of the equator positive. */
  latitude: number;
  /** Degrees, east of Greenwich positive. */
  longitude: number;
  /** IANA name, such as "America/New_York". */
  timeZone: string;
  /** Compass direction the room's north wall faces, degrees clockwise from north. */
  turn: number;
};

export type SkyType = "clear" | "partly" | "overcast";

/** A time and a sky. */
export type Moment = {
  /** Day of the year, 1 to 365. */
  day: number;
  /** Time on the clocks there, minutes after midnight. */
  time: number;
  sky: SkyType;
  /** Whether nights have a full moon. */
  moon: boolean;
};

export type StudioView = {
  outdoors: Moment;
  /** Exposure compensation in stops around automatic exposure. */
  exposure: number;
  /** Camera white balance in kelvin; null = automatic. */
  whiteBalanceK: number | null;
  units: "imperial" | "metric";
  /** Height of the work plane for lux readings, metres. */
  workPlane: number;
};

/** A camera position worth returning to, for reviews and presentations. */
export type SavedView = {
  id: string;
  name: string;
  position: Vec3;
  target: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
};

export type LoadedIes = {
  id: string;
  /** File name as loaded. */
  name: string;
  text: string;
};

export type StudioDocument = {
  version: 1;
  id: string;
  name: string;
  site: Site;
  room: Room;
  elements: Element[];
  fixtures: Fixture[];
  runs: LinearRun[];
  zones: Zone[];
  scenes: LightingScene[];
  activeSceneId: string;
  /** Part of every power supply to leave unused, percent. None when left out. */
  driverReservePct?: number;
  view: StudioView;
  ies: LoadedIes[];
  /** Saved camera positions. */
  views?: SavedView[];
};

/** What the user has selected. */
export type Selection =
  | { kind: "element"; id: string }
  | { kind: "fixture"; id: string }
  | { kind: "run"; id: string }
  | { kind: "surface"; id: SurfaceId }
  | null;
