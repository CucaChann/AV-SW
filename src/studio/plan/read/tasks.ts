/** The slow steps of reading a drawing. They run in a worker where there is one. */
import { joinDashes, straightChains } from "./curves";
import { readDxf } from "./dxfRead";
import { pictureOf } from "./paint";
import { traceImage, type Pixels } from "./picture";
import type { Sheet, SheetArc, SheetLine } from "./types";

export const TASKS = {
  /** A whole DXF file, with its picture when workers can draw. */
  async dxf({ bytes, name }: { bytes: Uint8Array; name: string }): Promise<Sheet> {
    const sheet = readDxf(bytes, name);
    return { ...sheet, picture: typeof OffscreenCanvas === "undefined" ? null : await pictureOf(sheet) };
  },
  /** Circles and dashed lines from the many small lines of a page. */
  async curves({ lines, near, dash }: { lines: SheetLine[]; near: number; dash: number }): Promise<{ lines: SheetLine[]; arcs: SheetArc[] }> {
    return straightChains(joinDashes(lines, dash, near), near);
  },
  async trace({ pixels, name, paper }: { pixels: Pixels; name: string; paper: number | null }): Promise<Sheet> {
    return traceImage(pixels, { name, paper });
  },
};

export type Tasks = typeof TASKS;
export type TaskName = keyof Tasks;
export type TaskInput<K extends TaskName> = Parameters<Tasks[K]>[0];
export type TaskResult<K extends TaskName> = Awaited<ReturnType<Tasks[K]>>;
