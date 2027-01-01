/** Reads pictures of plans: scans, photos, screenshots. */
import { boundsOf } from "../geometry";
import { canvasWith, type Canvas } from "./paint";
import { traceAside } from "./trace/client";
import { fileInfo, paperPerPixel } from "./trace/fileInfo";
import type { Pixels } from "./trace/ink";
import { traceSquare, type Found } from "./trace/square";
import { DrawingError, type Drawing, type Sheet, type SheetPicture } from "./types";

export type { Pixels } from "./trace/ink";

/** Larger pictures are made smaller: walls are still many pixels thick, and lines stay visible. */
const LONGEST = 3000;
/** Browsers give up on pictures with more pixels than this. */
const MOST_PIXELS = 268_000_000;
/** Walls can't be told from lines in anything smaller. */
const SMALLEST = 200;
const PREVIEW = 320;
/** A file up to this size is shown as it is, bytes. */
const LIGHT_FILE = 1_500_000;

type Source = { name: string; paper: number | null };

/** The sheet counts in the pixels of the picture, or of the one that was made square. */
const sheetOf = ({ traced: { lines, arcs, fills }, square }: Found, pixels: Pixels, { name, paper }: Source, picture: SheetPicture | null): Sheet => ({
  name,
  source: "picture",
  bounds: boundsOf([[0, 0], [(square ?? pixels).width, (square ?? pixels).height]]),
  lines,
  arcs,
  fills,
  // Letters aren't read, and their place alone is of no use.
  texts: [],
  layers: [""],
  unit: null,
  paper,
  picture,
});

/** Finds the lines and dark areas in a picture, also for scanned pages of a PDF. One that was taken at an angle comes back made square. */
export function traceScan(pixels: Pixels, source: Source): { sheet: Sheet; square: Pixels | null } {
  const found = traceSquare(pixels);
  return { sheet: sheetOf(found, pixels, source, null), square: found.square };
}

/** The same without the picture. */
export const traceImage = (pixels: Pixels, source: Source): Sheet => traceScan(pixels, source).sheet;

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

/** Draws a picture smaller. Never by more than half at once, or thin lines would fall through the gaps. */
function drawnAt(image: ImageBitmap | HTMLCanvasElement, scale: number) {
  let from: { image: CanvasImageSource; width: number; height: number } = { image, width: image.width, height: image.height };
  const [width, height] = [Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))];
  for (;;) {
    const last = from.width <= width * 2 && from.height <= height * 2;
    const [w, h] = last ? [width, height] : [Math.max(width, Math.ceil(from.width / 2)), Math.max(height, Math.ceil(from.height / 2))];
    const { canvas, context } = canvasOf(w, h);
    context.drawImage(from.image, 0, 0, from.width, from.height, 0, 0, w, h);
    if (last) return { canvas, context };
    from = { image: canvas, width: w, height: h };
  }
}

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The picture can't be read."));
    reader.readAsDataURL(blob);
  });

/** A picture as a JPEG file on white paper. The browser packs it on the side, so the page doesn't wait. */
async function packed(canvas: Canvas, quality: number) {
  const { canvas: paper, context } = canvasOf(canvas.width, canvas.height);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, paper.width, paper.height);
  context.drawImage(canvas, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => paper.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("The picture can't be packed.");
  return asDataUrl(blob);
}

export async function openPicture(file: File): Promise<Drawing> {
  const { name } = file;
  const info = fileInfo(await file.arrayBuffer());
  if (!info) throw new DrawingError(`${name} isn't a PNG, JPEG or WebP picture. Save it as one of those and try again.`);
  if (info.width * info.height > MOST_PIXELS) throw new DrawingError(`${name} is too large, at ${info.width} by ${info.height} pixels. Save it at half the size and try again.`);
  if (Math.max(info.width, info.height) < SMALLEST) throw new DrawingError(`${name} is too small to find walls in. Use a picture at least 600 pixels wide.`);

  let bitmap: ImageBitmap;
  try {
    // Photos are stored as the camera was held; this turns them upright.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new DrawingError(`${name} can't be read. It may be damaged: save it again as a PNG or JPEG picture.`);
  }
  const { width, height } = bitmap;
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  let drawn: ReturnType<typeof drawnAt>;
  let preview: string;
  try {
    drawn = drawnAt(bitmap, scale);
    // From the small one: going through every pixel of a large scan again would hold the page.
    preview = await packed(drawnAt(drawn.canvas, Math.min(1, PREVIEW / Math.max(drawn.canvas.width, drawn.canvas.height))).canvas, 0.8);
  } catch {
    throw new DrawingError(`${name} is too large for this browser. Save it at half the size and try again.`);
  } finally {
    bitmap.close();
  }
  const paper = paperPerPixel(info);
  let sheet: Promise<Sheet> | null = null;
  const read = async () => {
    const { canvas, context } = drawn;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    // On a background thread: a large picture takes seconds.
    const found = await traceAside(pixels);
    const shown = (found.square && canvasWith(found.square)) ?? canvas;
    const asIs = !found.square && scale === 1 && !info.turned && file.size <= LIGHT_FILE;
    const picture = { image: await (asIs ? asDataUrl(file) : packed(shown, 0.86)), width: shown.width, height: shown.height };
    return sheetOf(found, pixels, { name, paper: paper === null ? null : paper / scale }, picture);
  };
  // Kept for the next time, unless it failed.
  const again = () => {
    sheet = null;
    throw new DrawingError(`The lines in ${name} can't be found. Close other tabs and try again, or save the picture smaller.`);
  };
  return {
    name,
    source: "picture",
    pages: [{ name: "Picture", aspect: width / height, preview }],
    read: () => (sheet ??= read().catch(again)),
    close: () => {
      sheet = null;
    },
  };
}
