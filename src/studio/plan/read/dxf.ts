/** Reads DXF files from CAD programs. */
import { aside } from "./aside";
import { unpackLines } from "./pack";
import { pictureOf } from "./paint";
import type { Drawing } from "./types";

/** Smaller files are read in less time than a worker takes to start. */
const QUICK = 300_000;

export async function openDxf(file: File): Promise<Drawing> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { sheet, lines } = await aside("dxf", { bytes, name: file.name }, { quick: bytes.length < QUICK, give: [bytes.buffer] });
  sheet.lines = await unpackLines(lines);
  // Not every browser can draw in a worker.
  sheet.picture ??= await pictureOf(sheet);
  const { left, right, top, bottom } = sheet.bounds;
  return {
    name: file.name,
    source: "dxf",
    pages: [{ name: file.name, aspect: (right - left) / (bottom - top), preview: null }],
    read: async () => sheet,
    close: () => {},
  };
}
