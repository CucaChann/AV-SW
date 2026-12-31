import { describe, expect, it } from "vitest";
import { fileInfo, paperPerPixel } from "./fileInfo";

const text = (value: string) => [...value].map((letter) => letter.charCodeAt(0));
const long = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const short = (value: number) => [value >> 8, value & 255];
const bytes = (...parts: number[][]) => Uint8Array.from([...parts.flat(), ...Array.from({ length: 40 }, () => 0)]).buffer;

const chunk = (kind: string, content: number[]) => [...long(content.length), ...text(kind), ...content, 0, 0, 0, 0];
const png = (width: number, height: number, dots: number | null, unit = 1) =>
  bytes([0x89, ...text("PNG\r\n\x1a\n")], chunk("IHDR", [...long(width), ...long(height), 8, 2, 0, 0, 0]), dots === null ? [] : chunk("pHYs", [...long(dots), ...long(dots), unit]), chunk("IDAT", [1, 2, 3]));

const segment = (kind: number, content: number[]) => [0xff, kind, ...short(content.length + 2), ...content];
const jfif = (unit: number, x: number, y = x) => segment(0xe0, [...text("JFIF\0"), 1, 1, unit, ...short(x), ...short(y), 0, 0]);
const frame = (width: number, height: number) => segment(0xc0, [8, ...short(height), ...short(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
/** Tags: turned, both resolutions, their unit, and the exposure of a camera. */
const exif = ({ turned = 1, dpi = 72, camera = false }) => {
  const entry = (tag: number, kind: number, value: number[]) => [...short(tag), ...short(kind), ...long(1), ...value];
  const main = [entry(0x112, 3, [...short(turned), 0, 0]), entry(0x11a, 5, long(100)), entry(0x11b, 5, long(100)), entry(0x128, 3, [0, 2, 0, 0]), ...(camera ? [entry(0x8769, 4, long(120))] : [])];
  const tiff = [...text("MM"), 0, 42, ...long(8), ...short(main.length), ...main.flat(), ...long(0)];
  while (tiff.length < 100) tiff.push(0);
  tiff.push(...long(dpi), ...long(1));
  while (tiff.length < 120) tiff.push(0);
  tiff.push(...short(1), ...entry(0x829a, 5, long(100)), ...long(0));
  return segment(0xe1, [...text("Exif\0\0"), ...tiff]);
};
const jpeg = (...parts: number[][]) => bytes([0xff, 0xd8], ...parts);

describe("fileInfo", () => {
  it("reads size and resolution of a PNG file", () => {
    expect(fileInfo(png(3300, 2550, 11811))).toMatchObject({ width: 3300, height: 2550, dpi: expect.closeTo(300, 1), turned: false });
    expect(fileInfo(png(800, 600, null))).toMatchObject({ width: 800, height: 600, dpi: null });
    // Unit 0 only gives the shape of the pixels.
    expect(fileInfo(png(800, 600, 11811, 0))!.dpi).toBeNull();
  });

  it("reads JPEG files with either kind of header", () => {
    expect(fileInfo(jpeg(jfif(1, 200), frame(1700, 2200)))).toMatchObject({ width: 1700, height: 2200, dpi: 200 });
    expect(fileInfo(jpeg(jfif(2, 118), frame(2480, 3508)))!.dpi).toBeCloseTo(299.7, 1);
    expect(fileInfo(jpeg(jfif(1, 200, 100), frame(1700, 2200)))!.dpi).toBeNull();
    expect(fileInfo(jpeg(exif({ turned: 6, dpi: 300 }), frame(4000, 3000)))).toMatchObject({ width: 4000, height: 3000, dpi: 300, turned: true, camera: false });
    expect(fileInfo(jpeg(exif({ dpi: 300, camera: true }), frame(4000, 3000)))!.camera).toBe(true);
  });

  it("knows a WebP file, and says when a file is none of them", () => {
    const webp = bytes(text("RIFF"), [0, 0, 0, 0], text("WEBPVP8X"), [10, 0, 0, 0], [0, 0, 0, 0, 0x37, 0x04, 0, 0xcf, 0x02, 0]);
    expect(fileInfo(webp)).toMatchObject({ width: 1080, height: 720, dpi: null });
    expect(fileInfo(bytes(text("%PDF-1.7 not a picture at all")))).toBeNull();
    expect(fileInfo(new ArrayBuffer(4))).toBeNull();
  });

  it("doesn't trip over cut files", () => {
    const whole = new Uint8Array(jpeg(exif({ turned: 6, dpi: 300, camera: true }), jfif(1, 300), frame(4000, 3000)));
    for (let length = 0; length < whole.length; length += 1) expect(() => fileInfo(whole.slice(0, length).buffer)).not.toThrow();
    const picture = new Uint8Array(png(3300, 2550, 11811));
    for (let length = 0; length < picture.length; length += 1) expect(() => fileInfo(picture.slice(0, length).buffer)).not.toThrow();
  });
});

describe("paperPerPixel", () => {
  const scan = { width: 3300, height: 2550, dpi: 300, camera: false, turned: false };
  it("believes a scanner", () => {
    expect(paperPerPixel(scan)).toBeCloseTo(0.0254 / 300, 9);
  });

  it("doesn't believe screens, cameras, and sheets of paper that can't be", () => {
    for (const dpi of [72, 96, 144, 50, 2400, null]) expect(paperPerPixel({ ...scan, dpi })).toBeNull();
    expect(paperPerPixel({ ...scan, camera: true })).toBeNull();
    expect(paperPerPixel({ ...scan, width: 900, height: 700 })).toBeNull();
    expect(paperPerPixel({ ...scan, width: 30000 })).toBeNull();
  });
});
