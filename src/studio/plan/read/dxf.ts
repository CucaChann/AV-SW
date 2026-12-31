/** Reads DXF files from CAD programs. */
import { DrawingError, type Drawing } from "./types";

export async function openDxf(file: File): Promise<Drawing> {
  throw new DrawingError(`${file.name} can't be opened yet.`);
}
