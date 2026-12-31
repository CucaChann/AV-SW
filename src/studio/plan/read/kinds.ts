/** Tells what a file is from its first bytes: the ending of its name can be missing or wrong. */
import { DrawingError } from "./types";

export type Kind = "pdf" | "dxf" | "picture";

const latin = (bytes: Uint8Array, from = 0, to = bytes.length) => String.fromCharCode(...bytes.subarray(from, Math.min(to, from + 2048)));

/** What each file starts with, and at which byte. */
const PICTURES: Array<[start: string, at: number]> = [["\x89PNG", 0], ["\xff\xd8\xff", 0], ["WEBP", 8], ["GIF8", 0], ["BM", 0], ["ftypavif", 4]];

/** Files people try to open that no browser can read, and what to do with them. */
const OTHERS: Array<[start: string | RegExp, at: number, advice: string]> = [
  [/^AC(1\.|10|2\.)/, 0, "Light Studio can't read DWG files. In your CAD program, save the drawing as DXF or PDF and open that."],
  ["AutoCAD Binary DXF", 0, "This is a binary DXF file, which Light Studio can't read. In your CAD program, save it again as an ASCII DXF or as a PDF and open that."],
  [/S\0?k\0?e\0?t\0?c\0?h\0?U\0?p/, 0, "Light Studio can't read SketchUp files. In SketchUp, export the plan as a PDF or a DXF file and open that."],
  ["\xd0\xcf\x11\xe0", 0, "Light Studio can't read this file. If it is a Revit model or an Office document, export the floor plan as a PDF or a DXF file and open that."],
  ["II*\0", 0, "Light Studio can't read TIFF pictures. Save it as a PNG or JPEG picture or as a PDF and open that."],
  ["MM\0*", 0, "Light Studio can't read TIFF pictures. Save it as a PNG or JPEG picture or as a PDF and open that."],
  [/^....ftyp(hei|hev|mif|msf)/s, 0, "Light Studio can't read HEIC photos. Save it as a JPEG picture and open that, or take a screenshot of it."],
  ["PK\x03\x04", 0, "This is a ZIP archive or a document. Unpack it and open the PDF, the DXF file or the picture of the plan."],
  [/^\s*<(\?xml|svg|!doctype svg)/i, 0, "Light Studio can't read SVG or XML files. If it shows the plan in your browser, print it to a PDF there and open that."],
  ["ISO-10303-21", 0, "Light Studio can't read IFC or STEP models. Export the floor plan as a PDF or a DXF file and open that."],
];

/** The kind of a drawing; throws with advice for files that can't be used. */
export function kindOf(name: string, bytes: Uint8Array): Kind {
  if (bytes.length === 0) throw new DrawingError(`${name} is empty. Save the drawing again and open the new file.`);
  const start = latin(bytes, 0, 2048);
  const other = OTHERS.find(([mark, at]) => (typeof mark === "string" ? start.startsWith(mark, at) : mark.test(start.slice(0, 64))));
  if (other) throw new DrawingError(other[2]);
  // Some programs put a few bytes in front of a PDF.
  if (start.slice(0, 1032).includes("%PDF-")) return "pdf";
  if (PICTURES.some(([mark, at]) => start.startsWith(mark, at))) return "picture";
  // DXF is plain text: a number on one line and what it says on the next. Comments (999) can come first.
  if (/^(\xef\xbb\xbf|\xff\xfe|\xfe\xff)?[\s\0]*(0[\s\0]*S\0?E\0?C\0?T\0?I\0?O\0?N|999\s)/.test(start)) return "dxf";
  if (/\.dxf$/i.test(name)) return "dxf";
  if (/\.pdf$/i.test(name)) throw new DrawingError(`${name} isn't a PDF, or it is damaged. Save the drawing again and open the new file.`);
  throw new DrawingError(`${name} can't be opened here. Use a PDF, a DXF file or a picture.`);
}
