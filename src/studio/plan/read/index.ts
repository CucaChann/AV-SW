/** Opens the drawing files a floor plan can come from. */
import { DrawingError, type Drawing } from "./types";

export * from "./types";

/** Endings of the files that can be opened, for file pickers. */
export const DRAWING_FILES = ".pdf,.dxf,.png,.jpg,.jpeg,.webp";

/** Opens a drawing. Nothing leaves the computer: the file is read right here. Throws a `DrawingError` for what can't be used. */
export async function openDrawing(file: File): Promise<Drawing> {
  throw new DrawingError(`${file.name} can't be opened yet.`);
}
