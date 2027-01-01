/** Windows. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { getFinish } from "../finishes";
import { roundCorners, roundedRectangle, turned, type MeshBuilder } from "../meshBuilder";
import { capProfile, frameProfile, runProfile, within, type Edges, type Lie, type Profile, type ProfilePoint, type Side } from "../moulding";
import { hasPlan } from "../shell";
import { choice, count, length, seededRandom, type ElementBuilder, type ElementDefinition } from "./builder";

/** Inside faces stick out this far, or single background pixels show between them and the wall. */
const LIP = 0.0015;

/** Inside faces of a hole in the wall: bottom, top, left, right. Wood grain runs around it. */
export function reveal(builder: MeshBuilder, w: number, h: number, depth: number, step: number) {
  const x = w / 2;
  const across: Vec3 = [w, 0, 0];
  const up: Vec3 = [0, h, 0];
  const inward: Vec3 = [0, 0, -depth - LIP];
  const outward: Vec3 = [0, 0, depth + LIP];
  builder.quad([-x, 0, LIP], across, inward, { step, turnGrain: true });
  builder.quad([-x, h, -depth], across, outward, { step, turnGrain: true });
  builder.quad([-x, 0, LIP], inward, up, { step });
  builder.quad([x, 0, -depth], outward, up, { step });
}

/** Everything but the bottom, where a sill or the floor is. */
const OVERHEAD: readonly Side[] = ["right", "top", "left"];
/** Small parts: too thin to throw a shadow that the light calculation could show. */
const SMALL = { cellSize: 0.3, occludes: false } as const;

/** A window, from the face of the wall outward. The lining and the sill end behind the face of the frame. */
const DEPTHS = { outside: -0.2, frame: -0.14, sash: -0.13, glass: -0.17, lined: -0.151 };
type Depths = typeof DEPTHS;

/** How deep in a wall a window ends. */
export const WINDOW_DEPTH = -DEPTHS.outside;
/** How deep daylight enters: right in front of the part that opens, so that the lining is lit up to the frame. */
export const DAYLIGHT_DEPTH = -DEPTHS.sash - 0.002;
/** How far the floor of a room goes on under a window without a sill. */
export const FLOOR_UNDER_WINDOW = -DEPTHS.lined;

/** Between two rooms, the frame ends level with the wall of the other one. */
function depthsIn(wall: number | undefined): Depths {
  const nearer = wall === undefined ? 0 : Math.max(0, -DEPTHS.outside - wall);
  return Object.fromEntries(Object.entries(DEPTHS).map(([key, z]) => [key, z + nearer])) as Depths;
}

/** Widths of a window's parts as seen from the room, metres. Windows with many small panes have slimmer ones. */
const PARTS = { gap: 0.004, body: 0.026, bar: 0.006, bead: 0.0095, play: 0.003, stile: 0.026 };
type Parts = typeof PARTS;

const partsFor = (pane: number): Parts => {
  const share = Math.min(1, (pane / 0.6) ** 0.6);
  return Object.fromEntries(Object.entries(PARTS).map(([key, value]) => [key, value * share])) as Parts;
};

/** Boards or plaster from the wall to the frame. A board shows its edge around the opening. */
function lining(b: ElementBuilder, w: number, h: number, z: Depths, random: () => number) {
  const board = getFinish(b.finish("reveal")).uses.includes("cabinet");
  // Plaster has no more than the bead that keeps its corner straight.
  const [edge, proud] = board ? [0.016, 0.003] : [0.003, 0.0008];
  // A hair into the opening, or the cut edge of the wall shows through as a row of dots.
  const inner = edge + 0.001;
  // Painted to the wall: a sharp edge this thin would only be a row of dots from across the room.
  const rise: ProfilePoint[] = board ? [[0, 0], [0.0015, 0.002], [0.004, proud]] : [[0, 0], [0.002, proud]];
  // Corners right before the frame, so that the dark behind it doesn't creep out along the lining.
  const profile: Profile = [...rise, [inner, proud], ...(z.frame < -0.08 ? [[inner, -0.06] as const] : []), [inner, z.frame + 0.004], [inner, z.lined]];
  const edges: Edges = { x0: -w / 2 - edge, x1: w / 2 + edge, y0: 0, y1: h + edge };
  frameProfile(b.part("reveal", "reveal"), edges, profile, { sides: OVERHEAD, step: 0.1, soft: 0.0012, random });
}

/** A board or slab with a rounded nose. It reaches a little past the opening on either side. */
function sill(b: ElementBuilder, w: number, z: Depths) {
  const thick = Math.min(0.024, b.element.elevation - 0.004);
  const nose = 0.034;
  const r = 0.006;
  const round = [0, 30, 60, 90].map((degrees): ProfilePoint => {
    const angle = (degrees * Math.PI) / 180;
    return [-r + r * Math.sin(angle), nose - r + r * Math.cos(angle)];
  });
  const front: ProfilePoint[] = [[-thick, 0], [-thick, nose - 0.002], [-thick + 0.002, nose], ...round];
  const past = 0.03;
  const lie: Lie = { start: [-w / 2 - past, 0.001, 0], along: [1, 0, 0], inward: [0, 1, 0], front: [0, 0, 1], length: w + past * 2 };
  const builder = b.part("sill", "sill");
  runProfile(builder, [...front, ...(z.frame < -0.08 ? [[0, -0.06] as const] : []), [0, z.frame + 0.004], [0, z.lined]], lie, { step: 0.1 });
  for (const end of ["start", "end"] as const) capProfile(builder, [...front, [0, 0]], lie, end, [-thick / 2, 0]);
}

/** The floor of the room goes on into an opening: up to the frame of a window without a sill, or to the back of a niche. `depth` is negative, out of the room. */
export function threshold(b: ElementBuilder, w: number, depth: number) {
  const { room, element } = b;
  // Boards run along the longer side of the room.
  const alongWall = (element.wall === "north" || element.wall === "south") === room.width > room.depth;
  b.part("threshold", room.finishes.floor).quad([-w / 2, 0.0005, 0.002], [w, 0, 0], [0, 0, depth - 0.002], { step: 0.1, turnGrain: alongWall });
}

/** Beads, rubber, the edge of the double glass and what of the frame is outside it. `edges` is where the frame ends. */
function glazing(b: ElementBuilder, edges: Edges, bead: number, front: number, z: Depths) {
  // How deep the edge of the glass goes shows in large panes only.
  const large = Math.min(edges.x1 - edges.x0, edges.y1 - edges.y0) > 0.6;
  const step = 0.4;
  const frame = b.part("frame", "frame");
  frameProfile(frame, edges, [[0, front], [bead, front - 0.002], [bead, z.glass + 0.01]], { step, soft: 0.0008 });
  const glass = within(edges, bead);
  frameProfile(b.part("gasket", "rubber-black", SMALL), glass, [[-0.0005, z.glass + 0.012], [bead * 0.37, z.glass + 0.0006]], { step });
  frameProfile(b.part("spacer", "glazing-spacer", SMALL), glass, [[-bead * 0.6, z.glass - 0.002], [bead * 0.9, z.glass - 0.002], ...(large ? [[bead * 0.9, z.glass - 0.017] as const] : [])], { step: 0.8 });
  frameProfile(frame, glass, [[bead * 0.2, z.glass - 0.017], [bead * 0.2, z.outside]], { step: 0.8 });
}

/** A frame of its own that opens, with a handle on the side away from its hinges. */
function sash(b: ElementBuilder, edges: Edges, { play, stile, bead }: Parts, z: Depths) {
  frameProfile(b.part("gasket", "rubber-black", SMALL), edges, [[-0.0005, z.lined], [play + 0.0005, z.lined]], { step: 0.8 });
  const own = within(edges, play);
  frameProfile(b.part("frame", "frame"), own, [[0, z.lined - 0.001], [0, z.sash], [stile, z.sash], [stile, z.sash - 0.009]], { step: 0.3, soft: 0.0012 });
  glazing(b, within(own, stile), bead, z.sash - 0.0085, z);
  const { y0, y1 } = own;
  // Within reach, unless the window is all above or below that.
  const y = Math.min(y0 + (y1 - y0) * 0.6, Math.max(y0 + (y1 - y0) * 0.35, 1.05 - b.element.elevation));
  const handle = b.part("handle", "frame", SMALL).placed({ origin: [own.x1 - stile / 2, y, z.sash], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
  handle.slab(roundedRectangle(0.02, 0.06, 0.006, 2), 0, 0.007, { bevel: 0.0012 });
  handle.tube(roundCorners([[0, 0.012, 0.007], [0, 0.012, 0.021], [0, -0.1, 0.021]], 0.007, 4), 0.0058, { segments: 8 });
}

/** The pane that opens, as column and row: the leftmost column, and of its panes the one within reach. */
function openingPane(b: ElementBuilder, columns: number, rows: number): [number, number] | null {
  const [w, h] = [b.p("width") / columns, b.p("height") / rows];
  if (b.p("opens") === 0 || w < 0.4 || w > 1.4 || h < 0.5) return null;
  const heights = Array.from({ length: rows }, (_, j) => Math.abs(b.element.elevation + h * (j + 0.5) - 1.2));
  return [b.p("opens") === 2 ? columns - 1 : 0, heights.indexOf(Math.min(...heights))];
}

const windowElement: ElementDefinition = {
  kind: "window",
  label: "Window",
  group: "Openings",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(18),
  params: [
    length("width", "Width", feet(6), 0.4, 7),
    length("height", "Height", feet(7), 0.4, 3.6),
    count("columns", "Panes across", 2, 1, 8),
    count("rows", "Panes high", 1, 1, 6),
    choice("opens", "Opening part", 1, [
      { value: 0, label: "None" },
      { value: 1, label: "Left" },
      { value: 2, label: "Right" },
    ]),
  ],
  finishes: [
    { key: "frame", label: "Frame", uses: ["metal"], default: "metal-black" },
    { key: "reveal", label: "Lining", uses: ["cabinet", "wall"], default: "lacquer-white" },
    { key: "sill", label: "Sill", uses: ["cabinet", "counter"], default: "lacquer-white" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.05 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const columns = b.p("columns");
    const rows = b.p("rows");
    const x = w / 2;
    const z = depthsIn(b.opening(-x, x, 0, h, true)?.depth);
    lining(b, w, h, z, seededRandom(b.element.id));
    if (b.element.elevation > 0.03) sill(b, w, z);
    // The floors of a floor plan are cut to run on by themselves.
    else if (!hasPlan(b.room)) threshold(b, w, DEPTHS.lined);

    const parts = partsFor(Math.min(w / columns, h / rows));
    const { gap, body, bar, bead } = parts;
    const hole: Edges = { x0: -x, x1: x, y0: 0, y1: h };
    const frame = b.part("frame", "frame", { cellSize: 0.2 });
    // A dark joint between the lining and the frame, which is wider outside.
    frameProfile(b.part("gasket", "rubber-black", SMALL), hole, [[-0.001, z.lined + 0.001], [gap + 0.001, z.lined + 0.001]], { step: 0.8 });
    frameProfile(frame, within(hole, gap), [[0, z.lined - 0.001], [0, z.frame], [body, z.frame], [body, z.lined]], { step: 0.3, soft: 0.0012 });
    frameProfile(frame, hole, [[gap + body + bead * 1.2, z.outside], [-0.002, z.outside]], { step: 1 });

    const inner = within(hole, gap + body);
    const acrossBar: Profile = [[-bar, z.lined], [-bar, z.frame - 0.001], [bar, z.frame - 0.001], [bar, z.lined]];
    const front: Vec3 = [0, 0, 1];
    const at = (i: number, many: number, size: number) => (size * i) / many;
    for (let i = 1; i < columns; i += 1) {
      const cx = -x + at(i, columns, w);
      runProfile(frame, acrossBar, { start: [cx, inner.y0 - 0.002, 0], along: [0, 1, 0], inward: [-1, 0, 0], front, length: inner.y1 - inner.y0 + 0.004 }, { step: 0.3, soft: 0.0012 });
      frame.quad([cx + bar + bead * 1.2, inner.y0, z.outside + 0.001], [-(bar + bead * 1.2) * 2, 0, 0], [0, inner.y1 - inner.y0, 0], { step: 1 });
    }
    const lower = acrossBar.map(([a, front]): ProfilePoint => [a, front - 0.001]);
    for (let j = 1; j < rows; j += 1) {
      const cy = at(j, rows, h);
      runProfile(frame, lower, { start: [inner.x0 - 0.002, cy, 0], along: [1, 0, 0], inward: [0, 1, 0], front, length: inner.x1 - inner.x0 + 0.004 }, { step: 0.3, soft: 0.0012 });
      frame.quad([inner.x1, cy - bar - bead * 1.2, z.outside + 0.002], [inner.x0 - inner.x1, 0, 0], [0, (bar + bead * 1.2) * 2, 0], { step: 1 });
    }
    const opens = openingPane(b, columns, rows);
    for (let i = 0; i < columns; i += 1) {
      for (let j = 0; j < rows; j += 1) {
        const pane: Edges = {
          x0: i === 0 ? inner.x0 : -x + at(i, columns, w) + bar,
          x1: i === columns - 1 ? inner.x1 : -x + at(i + 1, columns, w) - bar,
          y0: j === 0 ? inner.y0 : at(j, rows, h) + bar,
          y1: j === rows - 1 ? inner.y1 : at(j + 1, rows, h) - bar,
        };
        if (opens && opens[0] === i && opens[1] === j) sash(b, pane, parts, z);
        else glazing(b, pane, bead, z.frame - 0.0065, z);
      }
    }
    const glass = within(inner, bead - 0.0005);
    b.pane("glass", "window", glass.x0, glass.x1, glass.y0, glass.y1, z.glass);
  },
};

export const WINDOWS: readonly ElementDefinition[] = [windowElement];
