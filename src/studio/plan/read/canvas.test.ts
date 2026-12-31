/** Pictures of drawings, and pages that are pictures. They need a canvas, which comes with pdf.js on most computers; elsewhere these tests are left out. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { drawPlan, PLAIN } from "../testing/draw";
import { FLAT } from "../testing/houses";
import type { Point } from "../types";
import { openDrawing, type Sheet } from "./index";
import { fileOf, strokesToDxf } from "./testing/writeDxf";
import { strokesToPdf, writePdf } from "./testing/writePdf";

type Drawn = HTMLCanvasElement & { toBuffer(type: "image/png"): Uint8Array<ArrayBuffer> };
type Tools = { createCanvas(width: number, height: number): Drawn; loadImage(source: string): Promise<CanvasImageSource & { width: number; height: number }> };
const place = "@napi-rs/canvas";
const tools = (await import(/* @vite-ignore */ place).catch(() => null)) as Tools | null;

describe.skipIf(!tools)("with a canvas", () => {
  const { createCanvas, loadImage } = tools ?? ({} as Tools);

  beforeAll(() => {
    // What a worker or a page has and Node doesn't.
    vi.stubGlobal("OffscreenCanvas", function OffscreenCanvas(width: number, height: number) {
      const canvas = createCanvas(width, height);
      return Object.assign(canvas, { convertToBlob: async () => new Blob([canvas.toBuffer("image/png")]) });
    });
    vi.stubGlobal("FileReader", class {
      result = "";
      onload = () => {};
      async readAsDataURL(blob: Blob) {
        this.result = `data:image/png;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
        this.onload();
      }
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  /** How dark the picture is at places of the sheet: 0 black, 1 white. */
  async function darkness({ picture, bounds }: Sheet) {
    const image = await loadImage(picture!.image);
    expect([image.width, image.height]).toEqual([picture!.width, picture!.height]);
    expect(Math.max(image.width, image.height)).toBe(2600);
    expect(image.width / image.height).toBeCloseTo((bounds.right - bounds.left) / (bounds.bottom - bounds.top), 2);
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = image.width / (bounds.right - bounds.left);
    return ([x, y]: Point) => {
      const { data } = context.getImageData(Math.round((x - bounds.left) * pixels) - 1, Math.round((y - bounds.top) * pixels) - 1, 3, 3);
      return Math.min(...Array.from({ length: 9 }, (_, i) => data[i * 4])) / 255;
    };
  }

  const strokes = drawPlan(FLAT, PLAIN);

  it.each([
    ["DXF", () => fileOf(strokesToDxf(strokes), "flat.dxf")],
    ["PDF", () => fileOf(strokesToPdf(strokes), "flat.pdf")],
  ])("draws the picture of a %s exactly under its lines", async (_, file) => {
    const drawing = await openDrawing(file());
    const sheet = await drawing.read(0);
    drawing.close();
    const at = await darkness(sheet);
    const middles = sheet.lines.map(({ a, b }): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    expect(middles.filter((p) => at(p) > 0.75)).toEqual([]);
    for (const { center, radius, from, to } of sheet.arcs) {
      const angle = ((from + to) * Math.PI) / 360;
      expect(at([center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius])).toBeLessThan(0.75);
    }
    // White beside the plan.
    expect(at([sheet.bounds.left + (sheet.bounds.right - sheet.bounds.left) * 0.004, sheet.bounds.top + (sheet.bounds.bottom - sheet.bounds.top) * 0.004])).toBe(1);
  });

  it("hands a scanned page over as a picture, with the texts behind it in their places", async () => {
    // Four gray pixels as large as the page, and a text that isn't shown.
    const page = { size: [600, 400] as [number, number], content: "q 600 0 0 400 0 0 cm /X0 Do Q BT 3 Tr /F 20 Tf 100 100 Td (BATH) Tj ET", objects: [{ entries: "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode", content: "FF00FF80>" }] };
    const drawing = await openDrawing(fileOf(writePdf([page]), "scan.pdf"));
    const sheet = await drawing.read(0);
    drawing.close();
    const dots = 200 / 72;
    expect(sheet).toMatchObject({ source: "picture", unit: null, paper: expect.closeTo(0.0254 / 200, 9), bounds: { left: 0, top: 0, right: Math.round(600 * dots), bottom: Math.round(400 * dots) } });
    expect(sheet.texts).toEqual([expect.objectContaining({ text: "BATH", height: expect.closeTo(20 * 0.72 * dots, 1) })]);
    expect(sheet.texts[0].at[1]).toBeCloseTo((400 - 100 - 7.2) * dots, 0);
    const image = await loadImage(sheet.picture!.image);
    expect(image.width / image.height).toBeCloseTo(1.5, 2);
  });

  it("looks at the picture of a plan in a brochure, but not at one beside a plan of lines", async () => {
    const objects = [{ entries: "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode", content: "FF00FF80>" }];
    const source = async (lines: number) => {
      const content = `q 150 0 0 150 20 20 cm /X0 Do Q ${Array.from({ length: lines }, (_, i) => `300 ${10 + i * 5} m 500 ${10 + i * 5} l S`).join(" ")}`;
      const drawing = await openDrawing(fileOf(writePdf([{ size: [600, 400], content, objects }]), "brochure.pdf"));
      return (await drawing.read(0).finally(() => drawing.close())).source;
    };
    expect([await source(3), await source(70)]).toEqual(["picture", "pdf"]);
  });
});
