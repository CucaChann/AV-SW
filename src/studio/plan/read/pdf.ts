/** Reads PDF files, page by page. */
import { DrawingError, type Drawing } from "./types";

export async function openPdf(file: File): Promise<Drawing> {
  throw new DrawingError(`${file.name} can't be opened yet.`);
}
