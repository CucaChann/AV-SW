/** Opens the drawing files a floor plan can come from. */
import { kindOf, type Kind } from "./kinds";
import type { Drawing } from "./types";

export * from "./types";

/** Endings of the files that can be opened, for file pickers. */
export const DRAWING_FILES = ".pdf,.dxf,.png,.jpg,.jpeg,.webp";

/** Each reader is loaded when it is needed: the one for PDF files alone is larger than the rest of the program. */
const READERS: Record<Kind, () => Promise<(file: File) => Promise<Drawing>>> = {
  pdf: async () => (await import("./pdf")).openPdf,
  dxf: async () => (await import("./dxf")).openDxf,
  picture: async () => (await import("./picture")).openPicture,
};

/** Opens a drawing. Nothing leaves the computer: the file is read right here. Throws a `DrawingError` for what can't be used. */
export async function openDrawing(file: File): Promise<Drawing> {
  const start = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const open = await READERS[kindOf(file.name, start)]();
  return open(file);
}
