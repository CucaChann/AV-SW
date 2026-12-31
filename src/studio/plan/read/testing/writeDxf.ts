/** Writes DXF files for tests: any entities by their codes, or a drawing of a made-up home. */
import type { Strokes } from "../../testing/draw";
import type { Point } from "../../types";

/** A type and then codes and values in turn: ["LINE", 8, "A-WALL", 10, 0, 20, 0, 11, 5, 21, 0]. */
export type Written = [type: string, ...codes: Array<string | number>];

export type DxfParts = {
  header?: Record<string, [code: number, value: string | number]>;
  layers?: Array<[name: string, ...codes: Array<string | number>]>;
  /** Names with the lengths of their dashes, minus for gaps. */
  lineTypes?: Record<string, number[]>;
  styles?: Written[];
  blocks?: Array<{ name: string; base?: Point; flags?: number; entities: Written[] }>;
  entities: Written[];
};

export function writeDxf({ header = {}, layers = [], lineTypes = {}, styles = [], blocks = [], entities }: DxfParts): string {
  const out: Array<string | number> = [];
  const add = (...pairs: Array<string | number>) => out.push(...pairs);
  const each = (list: Written[]) => list.forEach(([type, ...codes]) => add(0, type, ...codes));
  const section = (name: string, body: () => void) => {
    add(0, "SECTION", 2, name);
    body();
    add(0, "ENDSEC");
  };
  section("HEADER", () => Object.entries({ $ACADVER: [1, "AC1021"] as const, ...header }).forEach(([name, value]) => add(9, name, ...value)));
  section("TABLES", () => {
    add(0, "TABLE", 2, "LTYPE", 70, 1);
    for (const [name, lengths] of Object.entries(lineTypes)) add(0, "LTYPE", 2, name, 70, 0, 3, "", 72, 65, 73, lengths.length, 40, lengths.reduce((sum, length) => sum + Math.abs(length), 0), ...lengths.flatMap((length) => [49, length, 74, 0]));
    add(0, "ENDTAB", 0, "TABLE", 2, "LAYER", 70, layers.length);
    for (const [name, ...codes] of layers) add(0, "LAYER", 2, name, ...(codes.includes(70) ? [] : [70, 0]), ...(codes.includes(62) ? [] : [62, 7]), ...codes);
    add(0, "ENDTAB", 0, "TABLE", 2, "DIMSTYLE", 70, styles.length);
    each(styles);
    add(0, "ENDTAB");
  });
  section("BLOCKS", () => {
    for (const { name, base = [0, 0], flags = 0, entities: inside } of blocks) {
      add(0, "BLOCK", 8, "0", 2, name, 70, flags, 10, base[0], 20, base[1], 30, 0, 3, name);
      each(inside);
      add(0, "ENDBLK", 8, "0");
    }
  });
  section("ENTITIES", () => each(entities));
  add(0, "EOF");
  return `${out.join("\n")}\n`;
}

export const fileOf = (content: string | Uint8Array<ArrayBuffer>, name: string) => new File([content], name);

/** A drawing as a CAD program saves it: y up, in the units of the file, with the filled walls as hatches. */
export function strokesToDxf(strokes: Strokes, { meters = 0.0254, units = 1, at = [0, 0] as Point } = {}): string {
  const put = ([x, z]: Point) => [x / meters + at[0], -z / meters + at[1]];
  const names = [...new Set([strokes.lines, strokes.arcs, strokes.fills, strokes.texts].flat().map(({ layer }) => layer))].sort();
  return writeDxf({
    header: { $INSUNITS: [70, units] },
    layers: names.map((name) => [name]),
    entities: [
      ...strokes.lines.map(({ a, b, layer }): Written => ["LINE", 8, layer, 10, put(a)[0], 20, put(a)[1], 11, put(b)[0], 21, put(b)[1]]),
      ...strokes.arcs.map(({ center, radius, from, to, layer }): Written =>
        to - from >= 360
          ? ["CIRCLE", 8, layer, 10, put(center)[0], 20, put(center)[1], 40, radius / meters]
          : ["ARC", 8, layer, 10, put(center)[0], 20, put(center)[1], 40, radius / meters, 50, -to, 51, -from],
      ),
      ...strokes.fills.map(({ outline, layer }): Written => ["HATCH", 8, layer, 10, 0, 20, 0, 30, 0, 2, "SOLID", 70, 1, 71, 0, 91, 1, 92, 3, 72, 0, 73, 1, 93, outline.length, ...outline.flatMap((p) => [10, put(p)[0], 20, put(p)[1]]), 97, 0, 75, 1, 76, 1, 98, 0]),
      ...strokes.texts.map(({ text, at: place, height, turn, layer }): Written => ["TEXT", 8, layer, 10, put(place)[0], 20, put(place)[1], 40, height / meters, 1, text, 50, -turn, 72, 1, 11, put(place)[0], 21, put(place)[1], 73, 2]),
    ],
  });
}
