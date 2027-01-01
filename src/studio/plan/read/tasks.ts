/** The slow steps of reading a drawing. They run in a worker where there is one. */
import { joinDashes, straightChains } from "./curves";
import { fromZero, readDxf } from "./dxfRead";
import { packLines, unpackLines } from "./pack";
import { pictureOf } from "./paint";
import { traceScan, type Pixels } from "./picture";
import type { Sheet, SheetArc } from "./types";

type Packed = Float64Array<ArrayBuffer>;

export const TASKS = {
  /** A whole DXF file, with its picture when workers can draw. */
  async dxf({ bytes, name }: { bytes: Uint8Array; name: string }): Promise<{ sheet: Sheet; lines: Packed }> {
    const sheet = fromZero(readDxf(bytes, name));
    const picture = typeof OffscreenCanvas === "undefined" ? null : await pictureOf(sheet);
    return { sheet: { ...sheet, lines: [], picture }, lines: packLines(sheet.lines) };
  },
  /** Circles and dashed lines from the many small lines of a page. */
  async curves({ lines, near, dash }: { lines: Packed; near: number; dash: number }): Promise<{ lines: Packed; arcs: SheetArc[] }> {
    const found = straightChains(joinDashes(await unpackLines(lines), dash, near), near);
    return { lines: packLines(found.lines), arcs: found.arcs };
  },
  async trace({ pixels, name, paper }: { pixels: Pixels; name: string; paper: number | null }): Promise<ReturnType<typeof traceScan>> {
    return traceScan(pixels, { name, paper });
  },
};

export type Tasks = typeof TASKS;
export type TaskName = keyof Tasks;
export type TaskInput<K extends TaskName> = Parameters<Tasks[K]>[0];
export type TaskResult<K extends TaskName> = Awaited<ReturnType<Tasks[K]>>;
