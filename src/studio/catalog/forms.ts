/** The kinds of lights, and what follows from each. A new kind has to answer all of it, the compiler sees to that. */
import type { FixtureMount } from "../model/types";
import type { FixtureForm, LightFamily, LightOption } from "./types";

export type FormFacts = {
  /** What it is mounted on. */
  mount: FixtureMount;
  /** What to click to place one. */
  place: string;
  /** Where it sits, for whoever mounts it. */
  sits: string;
  /** Used many at a time, in rows and grids. The others are placed one by one. */
  inGroups: boolean;
  /** Its lens is level with the wall, floor or ceiling around it, so nothing sticks out that could be in the way. */
  builtIn: boolean;
  /** For lights that can aim: whether every version does unless its sheet says otherwise, and what to allow when a sheet has no limit, degrees. */
  tilts?: { always: boolean; unprinted: number };
  /** Long enough for its direction to matter. */
  turns?: boolean;
  /** Built in, but so wide that it needs its own place between the walls and on one level of the ceiling. */
  wide?: boolean;
};

export const FORMS: Record<FixtureForm, FormFacts> = {
  downlight: { mount: "ceiling", place: "the ceiling", sits: "Recessed in the ceiling", inGroups: true, builtIn: true },
  adjustable: { mount: "ceiling", place: "the ceiling", sits: "Recessed in the ceiling", inGroups: true, builtIn: true, tilts: { always: true, unprinted: 30 } },
  "wall-washer": { mount: "ceiling", place: "the ceiling", sits: "Recessed in the ceiling", inGroups: true, builtIn: true },
  "ceiling-ring": { mount: "ceiling", place: "the ceiling", sits: "Recessed in the ceiling", inGroups: false, builtIn: true, wide: true },
  surface: { mount: "ceiling", place: "the ceiling", sits: "On the ceiling", inGroups: true, builtIn: false, tilts: { always: false, unprinted: 45 } },
  track: { mount: "ceiling", place: "the ceiling", sits: "On track", inGroups: true, builtIn: false, tilts: { always: true, unprinted: 90 } },
  "pendant-cone": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false },
  "pendant-globe": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false },
  "pendant-cylinder": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false, tilts: { always: false, unprinted: 30 } },
  "pendant-shade": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false },
  "pendant-ring": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false },
  "pendant-bar": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false, turns: true },
  // Glowing tubes: a ring that hangs level, one that hangs upright, and a straight one that does.
  "pendant-hoop": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false },
  "pendant-loop": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false, turns: true },
  "pendant-tube": { mount: "pendant", place: "the ceiling, or what it hangs over,", sits: "Hangs", inGroups: false, builtIn: false },
  sconce: { mount: "wall", place: "a wall", sits: "On the wall", inGroups: false, builtIn: false },
  "wall-cylinder": { mount: "wall", place: "a wall", sits: "On the wall", inGroups: false, builtIn: false, tilts: { always: false, unprinted: 30 } },
  "wall-up-down": { mount: "wall", place: "a wall", sits: "On the wall", inGroups: false, builtIn: false },
  "wall-globe": { mount: "wall", place: "a wall", sits: "On the wall", inGroups: false, builtIn: false },
  "wall-panel": { mount: "wall", place: "a wall", sits: "On the wall", inGroups: false, builtIn: false },
  picture: { mount: "wall", place: "a wall", sits: "On the wall", inGroups: false, builtIn: false },
  step: { mount: "wall", place: "a wall or the side of a stair", sits: "In the wall", inGroups: false, builtIn: true },
  "in-ground": { mount: "floor", place: "the floor", sits: "In the floor", inGroups: false, builtIn: true, tilts: { always: false, unprinted: 15 } },
  "table-lamp": { mount: "floor", place: "a table or the floor", sits: "Stands", inGroups: false, builtIn: false },
  "floor-lamp": { mount: "floor", place: "the floor", sits: "Stands", inGroups: false, builtIn: false },
  linear: { mount: "ceiling", place: "the ceiling", sits: "On the ceiling", inGroups: true, builtIn: true },
};

/** A pendant that is a glowing tube. It shines to all sides along its whole length. */
export const isTube = ({ form }: { form: FixtureForm }) => form === "pendant-hoop" || form === "pendant-loop" || form === "pendant-tube";

/** What glows evenly all over, so that its shape alone says where its light goes: a tube, or the frosted ring of a lens in the ceiling. */
export const glowsEvenly = (option: { form: FixtureForm }) => isTube(option) || option.form === "ceiling-ring";

export const isPendant = ({ form }: { form: FixtureForm }) => FORMS[form].mount === "pendant";

/** A line of light that hangs on cables, over an island or a table. It is drawn from end to end and sold by length like other lines. */
export const isHangingLine = ({ form, hangsOn }: Pick<LightOption, "form" | "hangsOn">) => form === "linear" && hangsOn !== undefined;

/** The gas burner, which is the one line of light with a fire instead of LEDs. */
export const isBurner = ({ id }: Pick<LightFamily, "id">) => id === "generic-flame";

/** A line of light can be leaned toward what it lights. That changes nothing about a tube that shines to all sides, and a fire burns upward. */
export const canLean = ({ family, option }: { family: Pick<LightFamily, "id">; option: Pick<LightOption, "distribution"> }) => option.distribution !== "omni" && !isBurner(family);
