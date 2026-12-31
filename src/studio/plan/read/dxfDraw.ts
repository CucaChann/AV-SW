/** Turns what a DXF file holds into lines, arcs, fills and texts on a sheet. */
import type { Point } from "../types";
import { areasOf } from "./areas";
import { Entity, keyOf, OBJECTS, type Block, type DxfFile } from "./dxfGroups";
import { plainLines, plainText, widthOf, wrap } from "./dxfText";
import { arcPoints, Collector } from "./ink";
import { aim, angleOf, FLIP, inOrder, isMirrored, put, SAME, sameAngle, scale, shift, sizeOf, times, turn, type Matrix } from "./matrix";
import { drawProxy } from "./proxy";
import { splinePoints } from "./spline";

/** Where something is drawn: inside which blocks, and what it takes over from them. */
type Place = {
  m: Matrix;
  /** Layer of the block, for things on layer 0. */
  layer: string | null;
  dashed: boolean;
  color: number;
  inside: readonly Block[];
};

/** How deep blocks hold blocks, and how often one insert repeats its block. */
const DEEPEST = 24;
const REPEATS = 20_000;
/** Blocks that are drawn in all; blocks full of blocks full of blocks would never end. */
const MOST_BLOCKS = 250_000;
const SOLID = 0.15;
const PATTERN = 0.6;

const at = (entity: Entity, code: number): Point => [entity.number(code), entity.number(code + 10)];
const dashedName = (name: string) => /dash|hidden|dot|cent(er|re)|phantom|border|divide|zigzag/i.test(name);

/** The matrix of an entity that is seen from another side: extrusion 0,0,-1 mirrors it. */
function sideOf(entity: Entity): Matrix {
  if (!entity.has(210)) return SAME;
  let normal = [entity.number(210), entity.number(220), entity.number(230, 1)];
  const length = Math.hypot(...normal);
  if (length === 0) return SAME;
  normal = normal.map((value) => value / length);
  const [nx, ny, nz] = normal;
  if (nz > 1 - 1e-9) return SAME;
  // The file format's own rule for the direction of x: across to the world's y or z.
  const [x, y, z] = Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64 ? [nz, 0, -nx] : [-ny, nx, 0];
  const size = Math.hypot(x, y, z);
  const [ax, ay, az] = [x / size, y / size, z / size];
  const height = entity.number(entity.has(38) ? 38 : 30);
  return [ax, ay, ny * az - nz * ay, nz * ax - nx * az, height * nx, height * ny];
}

const mod = (degrees: number) => ((degrees % 360) + 360) % 360;
/** From one angle on to another; the same angle twice is a full circle. */
const sweepOf = (from: number, to: number) => mod(to - from) || 360;

export function drawDxf(file: DxfFile): { ink: Collector; objects: number; linked: number } {
  const ink = new Collector();
  let objects = 0;
  let linked = 0;
  let inserted = 0;

  const layerOf = (entity: Entity, place: Place) => {
    const name = entity.name(8) || "0";
    return place.layer !== null && name === "0" ? place.layer : name;
  };
  const layerNumber = (name: string) => ink.layer(file.layers.get(keyOf(name))?.name ?? name);

  /** Pictures of objects name layers by their place in the file. */
  const layerList = [...file.layers.values()];
  const layerAt = (index: number) => {
    const layer = layerList[index];
    return !layer ? layerNumber("0") : layer.frozen || layer.hidden || keyOf(layer.name) === "DEFPOINTS" ? null : layerNumber(layer.name);
  };

  const isDashed = (entity: Entity, layer: string, place: Place) => {
    const own = keyOf(entity.name(6) || "BYLAYER");
    if (own === "BYBLOCK") return place.dashed;
    const name = own === "BYLAYER" ? (file.layers.get(keyOf(layer))?.lineType ?? "") : own;
    return file.lineTypes.get(keyOf(name)) ?? dashedName(name);
  };

  /** How dark a filled area is. Grays stay gray; colors are printed dark, except where the file gives them exactly. */
  const shadeOf = (entity: Entity, layer: string, place: Place) => {
    let color = entity.has(420) ? -entity.number(420) - 1 : Math.round(entity.number(62, 256));
    if (color === 256) color = file.layers.get(keyOf(layer))?.color ?? 7;
    if (color === 0) color = place.color;
    if (color < 0) {
      const rgb = -color - 1;
      return (0.299 * ((rgb >> 16) & 255) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)) / 255;
    }
    return ({ 8: 0.5, 9: 0.75, 250: 0.2, 251: 0.36, 252: 0.52, 253: 0.68, 254: 0.84, 255: 1 } as Record<number, number>)[color] ?? SOLID;
  };

  const bulged = (m: Matrix, points: Point[], bulges: number[], closed: boolean, pen: number, layer: number, dashed: boolean) => {
    const count = closed ? points.length : points.length - 1;
    for (let i = 0; i < count; i += 1) {
      const [a, b] = [points[i], points[(i + 1) % points.length]];
      const arc = bulges[i] ? arcOfBulge(a, b, bulges[i]) : null;
      if (arc) ink.arc(m, arc.center, arc.radius, arc.start, arc.sweep, pen, layer, dashed);
      else ink.line(put(m, a), put(m, b), pen, layer, dashed);
    }
  };

  const words = (m: Matrix, lines: string[], corner: Point, height: number, degrees: number, sideways: number, upright: number, layer: number, stretch = 1, spacing = 1) => {
    const frame = inOrder(m, shift(...corner), turn(degrees));
    const step = (height * 5 * spacing) / 3;
    const total = height + step * (lines.length - 1);
    lines.forEach((text, i) => {
      const width = widthOf(text) * height * stretch;
      // `sideways` and `upright` say which part of the text sits at its corner: 0 the left or the bottom, 1 the right or the top.
      const middle = put(frame, [width * (0.5 - sideways), total * (1 - upright) - height / 2 - step * i]);
      const reading = aim(frame, [1, 0]);
      const size = Math.hypot(...aim(frame, [0, 1]));
      let clockwise = angleOf(reading);
      // Text in a mirrored block is still read from left to right by people.
      if (isMirrored(frame) === isMirrored(FLIP) ? false : Math.abs(clockwise) > 90.001) clockwise += 180;
      ink.text({ text, at: middle, width: width * Math.hypot(...reading), height: height * size, turn: sameAngle(clockwise), layer });
    });
  };

  const singleText = (entity: Entity, m: Matrix, layer: number) => {
    const text = plainText(entity.text(1) ?? "");
    const height = entity.number(40);
    if (!text || !(height > 0)) return;
    const frame = times(m, sideOf(entity));
    const [across, up] = [entity.number(72), entity.number(entity.type === "TEXT" ? 73 : 74)];
    const [first, second] = [at(entity, 10), at(entity, 11)];
    const both = entity.has(11);
    if ((across === 3 || across === 5) && both) {
      // Stretched between two points, which also give its direction.
      const wide = Math.hypot(second[0] - first[0], second[1] - first[1]);
      words(frame, [text], [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2], height, (Math.atan2(second[1] - first[1], second[0] - first[0]) * 180) / Math.PI, 0.5, 0, layer, wide / (widthOf(text) * height));
      return;
    }
    const placed = both && (across !== 0 || up !== 0);
    const sideways = across === 1 || across === 4 ? 0.5 : across === 2 ? 1 : 0;
    const upright = across === 4 || up === 2 ? 0.5 : up === 3 ? 1 : 0;
    words(frame, [text], placed ? second : first, height, entity.number(50), sideways, upright, layer, entity.number(41, 1) || 1);
  };

  const draw: Record<string, (entity: Entity, m: Matrix, layer: number, dashed: boolean, place: Place, name: string) => void> = {
    LINE: (entity, m, layer, dashed) => ink.line(put(m, at(entity, 10)), put(m, at(entity, 11)), 0, layer, dashed),

    ARC: (entity, m, layer, dashed) => {
      const [start, end] = [entity.number(50), entity.number(51, 360)];
      ink.arc(times(m, sideOf(entity)), at(entity, 10), entity.number(40), start, sweepOf(start, end), 0, layer, dashed);
    },
    CIRCLE: (entity, m, layer, dashed) => ink.arc(times(m, sideOf(entity)), at(entity, 10), entity.number(40), 0, 360, 0, layer, dashed),

    ELLIPSE: (entity, m, layer, dashed) => {
      const long = at(entity, 11);
      const ratio = entity.number(40, 1);
      const back = entity.number(230, 1) < 0 ? -1 : 1;
      const [start, end] = [entity.number(41), entity.number(42, 2 * Math.PI)].map((angle) => (angle * 180) / Math.PI);
      // The ellipse is a circle of radius 1 in this frame.
      const frame: Matrix = [long[0], long[1], -long[1] * ratio * back, long[0] * ratio * back, ...at(entity, 10)];
      ink.arc(times(m, frame), [0, 0], 1, start, sweepOf(start, end), 0, layer, dashed);
    },

    LWPOLYLINE: (entity, m, layer, dashed) => {
      const points: Point[] = [];
      const bulges: number[] = [];
      let wide = entity.number(43);
      entity.codes.forEach((code, i) => {
        const value = Number.parseFloat(entity.values[i]) || 0;
        if (code === 10) {
          points.push([value, 0]);
          bulges.push(0);
        } else if (points.length === 0) return;
        else if (code === 20) points[points.length - 1][1] = value;
        else if (code === 42) bulges[bulges.length - 1] = value;
        else if (code === 40 && !entity.has(43)) wide = Math.max(wide, value);
      });
      const frame = times(m, sideOf(entity));
      bulged(frame, points, bulges, (entity.number(70) & 1) === 1, wide * sizeOf(frame), layer, dashed);
    },

    POLYLINE: (entity, m, layer, dashed) => {
      const flags = entity.number(70);
      const flat = (flags & (8 | 16 | 64)) === 0;
      const frame = flat ? times(m, sideOf(entity)) : m;
      if (flags & 64) return mesh(entity, m, layer);
      // Corners that only shape a curve lie beside it.
      const corners = entity.parts.filter((part) => (part.number(70) & 16) === 0);
      const points = corners.map((part) => at(part, 10));
      if (flags & 16) return grid(points, entity.number(71), entity.number(72), flags, m, layer);
      const wide = Math.max(entity.number(40), ...corners.map((part) => part.number(40))) * sizeOf(frame);
      bulged(frame, points, corners.map((part) => (flat ? part.number(42) : 0)), (flags & 1) === 1, wide, layer, dashed);
    },

    SPLINE: (entity, m, layer, dashed) => ink.chain(splinePoints(entity).map((p) => put(m, p)), false, 0, layer, dashed),

    MLINE: (entity, m, layer, dashed) => multiline(entity, m, layer, dashed),

    SOLID: (entity, m, layer, _dashed, place, name) => {
      const corners = [10, 11, 13, 12].filter((code) => entity.has(code)).map((code) => at(entity, code));
      const frame = times(m, sideOf(entity));
      ink.fill(corners.filter((p, i) => i === 0 || p[0] !== corners[i - 1][0] || p[1] !== corners[i - 1][1]).map((p) => put(frame, p)), shadeOf(entity, name, place), layer);
    },

    HATCH: (entity, m, layer, _dashed, place, name) => {
      const frame = times(m, sideOf(entity));
      const solid = entity.number(70) === 1;
      const shade = solid && entity.number(450) !== 1 ? shadeOf(entity, name, place) : PATTERN;
      for (const outline of areasOf(hatchLoops(entity))) ink.fill(outline.map((p) => put(frame, p)), shade, layer);
    },

    "3DFACE": (entity, m, layer) => {
      const corners = [10, 11, 12, 13].filter((code) => entity.has(code)).map((code) => put(m, at(entity, code)));
      const hidden = entity.number(70);
      corners.forEach((p, i) => (hidden >> i) & 1 || ink.line(p, corners[(i + 1) % corners.length], 0, layer));
    },

    // A white patch. Its corners count from the top left of a picture whose sides are given for one dot.
    WIPEOUT: (entity, m) => {
      const [u, v, start] = [at(entity, 11), at(entity, 12), at(entity, 10)];
      const high = entity.number(23, 1);
      const corners: Point[] = [];
      entity.codes.forEach((code, i) => {
        if (code === 14) corners.push([Number.parseFloat(entity.values[i]) || 0, 0]);
        else if (code === 24 && corners.length > 0) corners[corners.length - 1][1] = Number.parseFloat(entity.values[i]) || 0;
      });
      const [one, two] = corners;
      const all: Point[] = corners.length === 2 ? [one, [two[0], one[1]], two, [one[0], two[1]]] : corners;
      const closed = all.length > 3 && all[0][0] === all[all.length - 1][0] && all[0][1] === all[all.length - 1][1];
      ink.cover((closed ? all.slice(1) : all).map(([x, y]) => put(m, [start[0] + u[0] * (x + 0.5) + v[0] * (high - y - 0.5), start[1] + u[1] * (x + 0.5) + v[1] * (high - y - 0.5)])), 1);
    },

    TEXT: (entity, m, layer) => singleText(entity, m, layer),
    ATTRIB: (entity, m, layer) => (entity.number(70) & 1) || singleText(entity, m, layer),
    // The pattern of an attribute shows only when it is the same for every block.
    ATTDEF: (entity, m, layer) => (entity.number(70) & 3) === 2 && singleText(entity, m, layer),

    MTEXT: (entity, m, layer) => {
      const height = entity.number(40);
      if (!(height > 0)) return;
      let lines = plainLines(entity.values.filter((_, i) => entity.codes[i] === 1 || entity.codes[i] === 3).join(""));
      while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
      if (entity.number(41) > 0) lines = wrap(lines, entity.number(41) / height);
      const corner = Math.min(9, Math.max(1, entity.number(71, 1))) - 1;
      const direction = at(entity, 11);
      const turned = entity.codes.lastIndexOf(11) > entity.codes.lastIndexOf(50) && Math.hypot(...direction) > 0 ? (Math.atan2(direction[1], direction[0]) * 180) / Math.PI : entity.number(50);
      const mirroredSide = entity.number(230, 1) < 0;
      words(m, lines, at(entity, 10), height, mirroredSide && !entity.has(11) ? 180 - turned : turned, (corner % 3) / 2, 1 - Math.floor(corner / 3) / 2, layer, 1, entity.number(44, 1) || 1);
    },

    INSERT: (entity, m, _layer, dashed, place, name) => {
      const own = times(m, sideOf(entity));
      insert(file.blocks.get(keyOf(entity.name(2))), entity, own, place, name, dashed);
      for (const text of entity.parts) paint(text, { ...place, m });
    },

    DIMENSION: (entity, m, layer, dashed, place, name) => {
      const block = file.blocks.get(keyOf(entity.name(2)));
      if (block && block.entities.length > 0) {
        const moved = entity.has(12) ? times(m, times(sideOf(entity), shift(...at(entity, 12)))) : m;
        inBlock(block, moved, { ...place, dashed, layer: name });
      } else dimension(entity, m, layer);
    },
  };
  draw.TRACE = draw.SOLID;

  function inBlock(block: Block, m: Matrix, place: Place) {
    inserted += 1;
    if (place.inside.length >= DEEPEST || place.inside.includes(block) || inserted > MOST_BLOCKS) return;
    const within = { ...place, m, inside: [...place.inside, block] };
    const [start, known] = [ink.counts(), ink.covers.length];
    for (const entity of block.entities) paint(entity, within);
    // A block hides what lies outside of it: a door the wall it stands in, but not its own leaf.
    for (const cover of ink.covers.slice(known)) if (!cover.last) [cover.first, cover.last] = [start, ink.counts()];
  }

  function insert(block: Block | undefined, entity: Entity, m: Matrix, place: Place, layer: string, dashed: boolean) {
    if (!block) return;
    if (block.elsewhere && block.entities.length === 0) {
      linked += 1;
      return;
    }
    const [columns, rows] = [70, 71].map((code) => Math.max(1, Math.round(entity.number(code, 1))));
    if (columns * rows > REPEATS) return;
    const frame = inOrder(m, shift(...at(entity, 10)), turn(entity.number(50)));
    const inner = times(scale(entity.number(41, 1), entity.number(42, 1)), shift(-block.base[0], -block.base[1]));
    const color = Math.round(entity.number(62, 256));
    const inherited = { ...place, layer, dashed, color: color === 256 ? (file.layers.get(keyOf(layer))?.color ?? 7) : color === 0 ? place.color : color };
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) inBlock(block, inOrder(frame, shift(column * entity.number(44), row * entity.number(45)), inner), inherited);
    }
  }

  function mesh(entity: Entity, m: Matrix, layer: number) {
    const corners = entity.parts.filter((part) => (part.number(70) & 64) !== 0).map((part) => put(m, at(part, 10)));
    for (const face of entity.parts.filter((part) => (part.number(70) & 192) === 128)) {
      const around = [71, 72, 73, 74].map((code) => face.number(code)).filter((number) => number !== 0);
      // A minus hides the side that starts there.
      around.forEach((number, i) => {
        const [a, b] = [corners[Math.abs(number) - 1], corners[Math.abs(around[(i + 1) % around.length]) - 1]];
        if (number > 0 && a && b) ink.line(a, b, 0, layer);
      });
    }
  }

  function grid(points: Point[], rows: number, columns: number, flags: number, m: Matrix, layer: number) {
    const placed = points.map((p) => put(m, p));
    for (let i = 0; i < rows; i += 1) ink.chain(placed.slice(i * columns, (i + 1) * columns), (flags & 32) !== 0, 0, layer);
    for (let j = 0; j < columns; j += 1) ink.chain(placed.filter((_, i) => i % columns === j), (flags & 1) !== 0, 0, layer);
  }

  /** Several parallel lines in one, as walls were drawn in the nineties. Each corner says how far the lines are from it along its bisector, and where they are cut. */
  function multiline(entity: Entity, m: Matrix, layer: number, dashed: boolean) {
    type Corner = { p: Point; d: Point; across: Point; lines: number[][] };
    const corners: Corner[] = [];
    let left = 0;
    entity.codes.forEach((code, i) => {
      const value = Number.parseFloat(entity.values[i]) || 0;
      const corner = corners[corners.length - 1];
      if (code === 11) corners.push({ p: [value, 0], d: [0, 0], across: [0, 0], lines: [] });
      else if (!corner) return;
      else if (code === 21) corner.p[1] = value;
      else if (code === 12) corner.d[0] = value;
      else if (code === 22) corner.d[1] = value;
      else if (code === 13) corner.across[0] = value;
      else if (code === 23) corner.across[1] = value;
      else if (code === 74) {
        corner.lines.push([]);
        left = value;
      } else if (code === 41 && left > 0) {
        corner.lines[corner.lines.length - 1].push(value);
        left -= 1;
      }
    });
    const closed = (entity.number(71) & 2) !== 0;
    const start = ({ p, across }: Corner, line: number[] | undefined): Point => [p[0] + across[0] * (line?.[0] ?? 0), p[1] + across[1] * (line?.[0] ?? 0)];
    for (let i = 0; i < corners.length - (closed ? 0 : 1); i += 1) {
      const [corner, next] = [corners[i], corners[(i + 1) % corners.length]];
      corner.lines.forEach((line, j) => {
        const [a, b] = [start(corner, line), start(next, next.lines[j])];
        const whole = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const spot = (s: number): Point => [a[0] + corner.d[0] * s, a[1] + corner.d[1] * s];
        const cuts = line.slice(1);
        if (cuts.length <= 1) ink.line(put(m, a), put(m, b), 0, layer, dashed);
        else for (let k = 0; k < cuts.length; k += 2) ink.line(put(m, spot(cuts[k])), k + 1 < cuts.length && cuts[k + 1] < whole ? put(m, spot(cuts[k + 1])) : put(m, b), 0, layer, dashed);
      });
    }
  }

  /** A dimension that comes without its drawing: its line, the lines to what it measures, and what it says. */
  function dimension(entity: Entity, m: Matrix, layer: number) {
    const kind = Math.round(entity.number(70)) & 7;
    const [one, two, through] = [at(entity, 13), at(entity, 14), at(entity, 10)];
    const between: Point = [two[0] - one[0], two[1] - one[1]];
    const angle = kind === 0 ? (entity.number(50) * Math.PI) / 180 : Math.atan2(between[1], between[0]);
    const d: Point = [Math.cos(angle), Math.sin(angle)];
    const onLine = (p: Point): Point => {
      const s = (p[0] - through[0]) * d[0] + (p[1] - through[1]) * d[1];
      return [through[0] + d[0] * s, through[1] + d[1] * s];
    };
    let measured = entity.number(42, -1);
    let middle: Point | null = entity.has(11) ? put(sideOf(entity), at(entity, 11)) : null;
    if (kind <= 1 && entity.has(13) && entity.has(14)) {
      const [a, b] = [onLine(one), onLine(two)];
      for (const [p, q] of [[a, b], [one, a], [two, b]] as Array<[Point, Point]>) ink.line(put(m, p), put(m, q), 0, layer);
      middle ??= [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (!(measured > 0)) measured = Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const style = file.dimensionStyles.get(keyOf(entity.name(3)));
    const setting = (code: number, name: string, otherwise: number) => style?.number(code, NaN) || Number.parseFloat(file.header.get(name) ?? "") || otherwise;
    const height = setting(140, "$DIMTXT", 0.18) * setting(40, "$DIMSCALE", 1);
    const says = entity.text(1) ?? "";
    if (!middle || says === " " || !(measured > 0 || says)) return;
    const value = sayLength(measured, setting(277, "$DIMLUNIT", Number.parseFloat(file.header.get("$LUNITS") ?? "") || 2));
    const lines = plainLines(says ? says.replace("<>", value) : value).filter(Boolean);
    const readable = Math.abs(sameAngle((angle * 180) / Math.PI)) > 90.001 ? angle + Math.PI : angle;
    words(m, lines, middle, height, (readable * 180) / Math.PI, 0.5, 0.5, layer);
  }

  function paint(entity: Entity, place: Place) {
    if (entity.number(60) === 1) return;
    const name = layerOf(entity, place);
    const layer = file.layers.get(keyOf(name));
    // A block on a layer that is only off still shows what it has on other layers.
    if (layer?.frozen || (layer?.hidden && entity.type !== "INSERT") || keyOf(name) === "DEFPOINTS") return;
    const run = draw[entity.type];
    if (!run) {
      if (OBJECTS.test(entity.type) && !drawProxy(entity, ink, place.m, layerNumber(name), layerAt)) objects += 1;
      return;
    }
    run(entity, place.m, entity.type === "INSERT" ? -1 : layerNumber(name), isDashed(entity, name, place), place, name);
  }

  const paper: Entity[] = [];
  const model: Place = { m: FLIP, layer: null, dashed: false, color: 7, inside: [] };
  file.entities((entity) => {
    if (entity.number(67) !== 1) paint(entity, model);
    else if (paper.length < 200_000) paper.push(entity);
  });
  // Some programs put the whole drawing on the sheet of paper and leave the model empty.
  if (ink.lines.length + ink.arcs.length + ink.fills.length === 0) for (const entity of paper) paint(entity, model);
  return { ink, objects, linked };
}

/** The arc between two corners of a polyline: the bulge is the tangent of a quarter of its angle, positive to the left. */
export function arcOfBulge(a: Point, b: Point, bulge: number) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const chord = Math.hypot(dx, dy);
  if (chord === 0 || Math.abs(bulge) < 1e-6) return null;
  // How far the middle of the circle is beside the middle of the chord.
  const beside = (chord * (1 - bulge * bulge)) / (4 * bulge);
  const center: Point = [(a[0] + b[0]) / 2 - (dy / chord) * beside, (a[1] + b[1]) / 2 + (dx / chord) * beside];
  return { center, radius: Math.abs((chord * (1 + bulge * bulge)) / (4 * bulge)), start: angleOf([a[0] - center[0], a[1] - center[1]]), sweep: (4 * Math.atan(bulge) * 180) / Math.PI };
}

/** A length the way dimensions write it: as decimals, or in feet and inches. */
export function sayLength(value: number, units: number) {
  if (units !== 3 && units !== 4) return String(Math.round(value * 100) / 100);
  const sixteenths = Math.round(value * 16);
  const feet = Math.floor(sixteenths / 192);
  const inches = Math.floor((sixteenths % 192) / 16);
  let [top, bottom] = [sixteenths % 16, 16];
  while (top > 0 && top % 2 === 0) [top, bottom] = [top / 2, bottom / 2];
  return `${feet}'-${inches}${top > 0 ? ` ${top}/${bottom}` : ""}"`;
}

/** The outlines of a hatch: chains of corners, or lines, arcs and curves one after the other. */
function hatchLoops(entity: Entity): Point[][] {
  const { codes, values } = entity;
  const loops: Point[][] = [];
  let i = codes.indexOf(91);
  if (i < 0) return loops;
  const value = (k: number) => Number.parseFloat(values[k]) || 0;
  /** The next value with this code, which has to come before the ones that end this part. */
  const take = (code: number, otherwise = 0) => {
    if (codes[i] !== code) return otherwise;
    i += 1;
    return value(i - 1);
  };
  const count = take(91);
  for (let loop = 0; loop < count && i < codes.length; loop += 1) {
    while (i < codes.length && codes[i] !== 92) i += 1;
    const flags = take(92);
    const points: Point[] = [];
    if (flags & 2) {
      take(72);
      const closed = take(73, 1) !== 0;
      const corners: Point[] = [];
      const bulges: number[] = [];
      const many = take(93);
      for (let k = 0; k < many && codes[i] === 10; k += 1) {
        corners.push([take(10), take(20)]);
        bulges.push(take(42));
      }
      corners.forEach((a, k) => {
        const last = k === corners.length - 1;
        const arc = bulges[k] && (closed || !last) ? arcOfBulge(a, corners[(k + 1) % corners.length], bulges[k]) : null;
        points.push(...(arc ? arcPoints(arc.center, arc.radius, arc.start, arc.sweep).slice(0, -1) : [a]));
      });
    } else {
      const edges = take(93);
      for (let k = 0; k < edges && codes[i] === 72; k += 1) points.push(...edgePoints());
    }
    if (points.length > 2) loops.push(points);
  }
  return loops;

  function edgePoints(): Point[] {
    const kind = take(72);
    if (kind === 1) return [[take(10), take(20)], [take(11), take(21)]];
    if (kind === 2 || kind === 3) {
      const center: Point = [take(10), take(20)];
      const long: Point = kind === 3 ? [take(11), take(21)] : [0, 0];
      const size = take(40, 1);
      const [start, end] = [take(50), take(51, 360)];
      const left = take(73, 1) !== 0;
      const sweep = sweepOf(start, end);
      // Clockwise arcs give their angles mirrored.
      const round = left ? arcPoints([0, 0], 1, start, sweep) : arcPoints([0, 0], 1, -start, -sweep);
      const frame: Matrix = kind === 2 ? [size, 0, 0, size, ...center] : [long[0], long[1], -long[1] * size, long[0] * size, ...center];
      return round.map((p) => put(frame, p));
    }
    if (kind === 4) {
      const spline = new Entity("SPLINE");
      const known: Record<number, number> = { 94: 71, 73: 70, 74: 70, 95: 72, 96: 73, 97: 74, 42: 41 };
      while (i < codes.length && codes[i] !== 72 && codes[i] !== 92 && codes[i] !== 75) {
        // The number of source objects ends the last curve of a loop; a curve's own count is followed by its points.
        if (codes[i] === 97 && codes[i + 1] !== 11) break;
        const code = codes[i];
        spline.codes.push(code === 73 || code === 74 ? 999 : (known[code] ?? code));
        spline.values.push(values[i]);
        i += 1;
      }
      return splinePoints(spline);
    }
    i = codes.length;
    return [];
  }
}
