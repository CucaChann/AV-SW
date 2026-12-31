/**
 * A drawing as it was read from a file, before anyone knows which lines are
 * walls. Everything is in the drawing's own units, with x to the right and y
 * down, whichever way the file counts.
 */
import type { Bounds } from "../geometry";
import type { Point } from "../types";

export type SheetLine = {
  a: Point;
  b: Point;
  /** Width of the pen in drawing units; 0 when the file doesn't say. */
  pen: number;
  /** Place of its layer in `Sheet.layers`. */
  layer: number;
  /** Dashed or dotted, as one line from end to end: usually something overhead or hidden, and no wall. */
  dashed?: boolean;
};

/** Part of a circle: door swings, round walls, basins. Degrees run clockwise from the right, with `from` below `to`. */
export type SheetArc = { center: Point; radius: number; from: number; to: number; pen: number; layer: number; /** As for lines; some offices draw door swings this way. */ dashed?: boolean };

/** An area filled with a color or a pattern. */
export type SheetFill = { outline: Point[]; /** 0 is black, 1 is white. */ shade: number; layer: number };

export type SheetText = {
  text: string;
  /** Its middle. */
  at: Point;
  width: number;
  /** Height of the letters. */
  height: number;
  /** Degrees clockwise from reading left to right. */
  turn: number;
  layer: number;
};

/** What the drawing looks like, to lay under the walls. Covers `bounds` of its sheet. */
export type SheetPicture = {
  /** Data URL. */
  image: string;
  /** Pixels. */
  width: number;
  height: number;
};

export type Sheet = {
  /** File name, and the page when the file has several. */
  name: string;
  source: "dxf" | "pdf" | "picture";
  bounds: Bounds;
  lines: SheetLine[];
  arcs: SheetArc[];
  fills: SheetFill[];
  texts: SheetText[];
  /** Names of the layers; a file without layers has one without a name. */
  layers: string[];
  /** How many metres one unit is in the building, when the file itself says so, and where it says it. */
  unit: { meters: number; because: string } | null;
  /**
   * How many metres one unit is on paper, for pages that are printed: a point of
   * a PDF, a pixel of a scan with a known resolution. With a note such as
   * 1/4" = 1'-0" it gives the size of the building.
   */
  paper: number | null;
  /** Null where there is nothing to draw on, as in tests. */
  picture: SheetPicture | null;
};

/** One page of a PDF, or the only one of any other file. */
export type SheetPage = {
  /** "Page 3", or the label the file gives it. */
  name: string;
  /** Width against height. */
  aspect: number;
  /** Small picture to choose from, as a data URL; null when it can't be drawn. */
  preview: string | null;
};

/** An opened file. */
export type Drawing = {
  name: string;
  source: Sheet["source"];
  pages: SheetPage[];
  /** Draws the small picture of a page that has none yet, when someone is about to see it. */
  preview?(page: number): Promise<string | null>;
  read(page: number): Promise<Sheet>;
  close(): void;
};

/** A file that can't be used, with a message that tells the user why and what to do instead. */
export class DrawingError extends Error {
  override name = "DrawingError";
}
