/** Opens the drawing files a floor plan can come from. */
import { openDxf } from "./dxf";
import { openPdf } from "./pdf";
import { openPicture } from "./picture";
import { DrawingError, type Drawing } from "./types";

export * from "./types";

/** Endings of the files that can be opened, for file pickers. */
export const DRAWING_FILES = ".pdf,.dxf,.png,.jpg,.jpeg,.webp";

/** Opens a drawing. Nothing leaves the computer: the file is read right here. Throws a `DrawingError` for what can't be used. */
export async function openDrawing(file: File): Promise<Drawing> {
  if (/\.pdf$/i.test(file.name)) return openPdf(file);
  if (/\.dxf$/i.test(file.name)) return openDxf(file);
  if (/\.(png|jpe?g|webp)$/i.test(file.name)) return openPicture(file);
  throw new DrawingError(`${file.name} can't be opened here. Use a PDF, a DXF file or a picture.`);
}
