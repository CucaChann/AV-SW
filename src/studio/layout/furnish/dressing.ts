/** What finishes a room: drapery, art, plants and a few small things on tables. */
import type { Face } from "../../scene/shell";
import type { Tools } from "./palette";
import { model, onFace, onTop, onWall, sizeOf, type Item } from "./pieces";
import { from, type Spot } from "./shapes";
import type { Hole, Site } from "./site";

/** Drapery covers this much of a window at each side. */
const OVER_WINDOW = 0.06;
const NARROWEST = 0.32;
const WIDEST = 0.8;
/** Middle of a picture above the floor, where eyes are. */
const EYE = 1.52;

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Windows that people sit or sleep near. Small ones and those high up stay bare. */
const wantsDrapery = ({ window, u0, u1, low, high }: Hole) => window && u1 - u0 >= 0.8 && low < 1.15 && high - low >= 0.9;

/** Panels beside every window. Two windows close together share the one between them. */
export function hangDrapery({ site, palette, rank }: Tools, wanted: (hole: Hole) => boolean = () => true) {
  const outdoors = (hole: Hole) => site.home.holes.filter(({ id }) => id === hole.id).length === 1;
  for (const face of site.space.faces) {
    const windows = site.holesOn(face.id).filter((hole) => wantsDrapery(hole) && wanted(hole) && outdoors(hole)).sort((one, two) => one.u0 - two.u0);
    const hang = (middle: number, width: number, name: string) => site.add(onWall("drapery", name, face, middle, { params: { width, height: 4.5, ...(rank === "main" ? {} : { pleat: 0.17 }) }, finishes: { fabric: palette.drapery } }));
    windows.forEach((hole, i) => {
      const wide = clamp((hole.u1 - hole.u0) * 0.22, 0.42, WIDEST);
      for (const side of [-1, 1] as const) {
        const edge = side < 0 ? hole.u0 : hole.u1;
        const next = windows[i + side];
        const pier = next ? Math.abs((side < 0 ? next.u1 : next.u0) - edge) : Infinity;
        if (pier < wide * 2) {
          // The first of the two hangs it for both.
          if (side > 0 && pier + OVER_WINDOW * 2 >= NARROWEST) hang(edge + pier / 2, pier + OVER_WINDOW * 2, "Drapery");
          continue;
        }
        const name = `Drapery, ${side < 0 ? "left" : "right"}`;
        for (const width of [wide, (wide + NARROWEST) / 2, NARROWEST]) if (hang(edge + side * (width / 2 - OVER_WINDOW), width, name)) break;
      }
    });
  }
}

/** Shapes of pictures: how high for their width. */
const PICTURES = [1.25, 0.78, 1, 1.35];

/** A picture on a wall around `u`, as large as the place takes. */
export function hangArt({ site, palette, artFor }: Tools, face: Face, u: number, wide: number, above = 0, offset = 0): Item | null {
  const lowest = above > 0 ? above + 0.16 : 0.75;
  const highest = site.space.height - 0.28;
  const ratio = above > 0.6 || wide > 1.7 ? site.pick([0.62, 0.72]) : site.pick(PICTURES);
  for (const share of [1, 0.8, 0.62]) {
    const height = Math.min(wide * share * ratio, highest - lowest, 1.9);
    const width = Math.min(wide * share, height / ratio + 0.25);
    if (height < 0.4 || width < 0.35) continue;
    const middle = clamp(EYE, lowest + height / 2, highest - height / 2);
    const item = onWall("art", "Art", face, u, { params: { width, height, ...(offset > 0 ? { offset } : {}), mounting: width < 1.25 ? 1 : 0 }, finishes: { art: "art-ink", frame: palette.frame } }, middle - height / 2);
    if (!site.add(item)) continue;
    item.element.finishes.art = artFor(item);
    return item;
  }
  return null;
}

/** Art over a piece that stands against a wall. */
export const hangAbove = (tools: Tools, face: Face, u: number, width: number, top: number) => hangArt(tools, face, u, clamp(width * 0.68, 0.5, 1.9), top);

/** Art on walls that are still empty, the largest first. */
export function hangFree(tools: Tools, most: number, widest = 1.5) {
  const { site } = tools;
  const walls = site.space.faces.flatMap((face) => site.stretches(face, 0.7, 2.2, 0.3, true).map(([u0, u1]) => ({ face, u: (u0 + u1) / 2, wide: u1 - u0 })));
  let hung = 0;
  for (const { face, u, wide } of walls.filter(({ wide }) => wide >= 1.1).sort((one, two) => two.wide - one.wide)) {
    if (hung >= most) return;
    if (hangArt(tools, face, u, clamp(wide * 0.5, 0.6, widest))) hung += 1;
  }
}

/** Corners of a room with room for a plant, the ones near windows first. */
function corners(site: Site): Array<{ spot: Spot; light: number }> {
  const glass = site.holes.filter(({ window }) => window).map((hole) => onFace(site.face(hole.wall), (hole.u0 + hole.u1) / 2).at);
  return site.space.faces.flatMap((face) => {
    const turn = face.turns[0];
    if (turn === null || turn < 60 || turn > 125) return [];
    const at = onFace(face, -face.length / 2);
    const light = Math.min(20, ...glass.map((p) => Math.hypot(p[0] - at.at[0], p[1] - at.at[1])));
    return [{ spot: at, light }];
  }).sort((one, two) => one.light - two.light);
}

/** A tree in a corner, or a small plant where it is too low or narrow for one. */
export function plant({ site, rank }: Tools) {
  const kinds = [...(rank === "main" && site.space.height > 2.3 ? (["plant-pachira-tree"] as const) : []), "plant-caladium" as const];
  for (const id of kinds) {
    const half = sizeOf(id).width / 2 + 0.03;
    const scale = id === "plant-pachira-tree" ? Math.min(1, (site.space.height - 0.15) / sizeOf(id).height) : 1;
    for (const { spot } of corners(site)) if (site.add(model(id, id === "plant-caladium" ? "Plant" : "Tree", from(spot, half, half), scale))) return true;
  }
  return false;
}

type Small = [modelId: string, name: string, /** From the middle, as a share of the way to the edge. */ x: number, z: number, turn: number];

/** Things that go together on a top. None of them hides what is behind it for long. */
const SETS: Record<"low" | "long" | "center" | "desk" | "round" | "small", Small[][]> = {
  low: [
    [["books-stack", "Books", -0.42, 0.12, 14], ["bowl-burl-walnut", "Bowl", 0.36, -0.1, 0]],
    [["books-stack", "Books", 0.38, -0.12, -10], ["vase-handle-matte", "Vase", -0.36, 0.1, 30]],
  ],
  long: [
    [["vase-bottle-white", "Vase", -0.72, 0, 0], ["bust-marble", "Bust", 0.72, 0, 0]],
    [["books-stack", "Books", -0.68, 0, 82], ["vase-tall-square", "Vase", 0.74, 0, 0], ["bowl-burl-walnut", "Bowl", 0.5, 0.05, 20]],
    [["sculpture-horse-bronze", "Bronze", -0.72, 0, 25], ["books-row", "Books", 0.7, 0, 0]],
    [["vase-handle-matte", "Vase", 0.7, 0, 25], ["books-stack", "Books", -0.68, 0, 84]],
  ],
  center: [[["vase-bottle-white", "Vase", -0.08, 0, 0], ["bowl-burl-walnut", "Bowl", 0.16, 0, 0]], [["bowl-burl-walnut", "Bowl", 0, 0, 0]]],
  desk: [[["books-stack", "Books", -0.66, 0.1, 8], ["vase-handle-matte", "Vase", 0.72, 0.2, 0]]],
  round: [[["bowl-burl-walnut", "Bowl", 0, 0, 0]], [["vase-bottle-white", "Vase", 0, 0, 0]]],
  small: [[["books-stack", "Books", 0, 0, 12]], [["plant-succulent", "Plant", 0, 0, 0]]],
};

/** Sculptures are for the rooms that guests see: they take long to light. */
const FINE = new Set(["bust-marble", "sculpture-horse-bronze"]);

/** Puts a few things on a piece whose top is `width` by `depth`. */
export function dress({ site, rank }: Tools, holder: Item, top: number, width: number, depth: number, kind: keyof typeof SETS) {
  for (const [id, name, x, z, turn] of site.pick(SETS[kind].filter((set) => rank === "main" || !set.some(([id]) => FINE.has(id))))) site.add(onTop(holder, id, name, (x * width) / 2, (z * depth) / 2, top, turn));
}
