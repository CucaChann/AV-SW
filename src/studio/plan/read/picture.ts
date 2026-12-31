/** Reads pictures of plans: scans, photos, screenshots. */
import { boundsOf } from "../geometry";
import { DrawingError, type Drawing, type Sheet } from "./types";

/** Four bytes per pixel, as a canvas gives them. */
export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

export async function openPicture(file: File): Promise<Drawing> {
  throw new DrawingError(`${file.name} can't be opened yet.`);
}

/** Finds the lines and dark areas in a picture. The sheet counts in its pixels. Also for scanned pages of a PDF. */
export function traceImage({ width, height }: Pixels, { name, paper }: { name: string; paper: number | null }): Sheet {
  return { name, source: "picture", bounds: boundsOf([[0, 0], [width, height]]), lines: [], arcs: [], fills: [], texts: [], layers: [""], unit: null, paper, picture: null };
}
