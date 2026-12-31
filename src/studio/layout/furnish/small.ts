/** Closets, studies, halls and storage. */
import { dot2, minus, roomiestPoint } from "../../plan/geometry";
import type { Face } from "../../scene/shell";
import { clamp, dress, hangAbove, hangDrapery, hangFree, plant } from "./dressing";
import type { Tools } from "./palette";
import { model, onFace, onFloor, onWall, sizeOf, type Item } from "./pieces";
import { from } from "./shapes";
import { addBookcase, addSideboard } from "./storage";

const HANGERS = 0.61;
/** Sections with garments in them. More of them take long to light and show nothing new. */
const FULL = 2;

/** Closet systems along the walls, the longest first; in a wide room something to sit on. */
export function furnishCloset(tools: Tools): boolean {
  const { site, palette } = tools;
  const { height } = site.space;
  const fill = (face: Face, depth: number, filled: boolean) => {
    const half = face.length / 2;
    let added = false;
    for (const [from0, to0] of site.stretches(face, 0.02, 2.3, depth + 0.1)) {
      const [u0, u1] = [from0 < 0.03 - half ? 0.004 - half : from0, to0 > half - 0.03 ? half - 0.004 : to0];
      for (const cut of [0, 0.3, 0.6]) {
        const width = Math.min(u1 - u0 - cut, 4.5);
        if (width < 0.8) break;
        const bays = Math.max(1, Math.round(width / 1.15));
        const full = filled ? Math.min(bays, FULL) : 0;
        const left = (u0 + u1 - width) / 2;
        const units = [[0, full], [full, bays]].filter(([first, last]) => last > first).map(([first, last]) => {
          const [from1, to1] = [first, last].map((bay) => left + (width * bay) / bays);
          const params = { width: to1 - from1 - (first > 0 ? 0.002 : 0), height: Math.min(2.45, height - 0.15), depth, bays: last - first, decor: first < full ? 1 : 0 };
          return onWall("closet", "Closet", face, to1 - params.width / 2, { params, finishes: { body: palette.cabinets, metal: palette.metal } });
        });
        // A closet that people only reach into has no floor to stand on.
        units[0].main = !added && site.ahead(from(onFace(face), 0, 0.02)) > 1.1;
        if (!site.add(...units)) continue;
        added = true;
        break;
      }
    }
    return added;
  };
  let walls = 0;
  // Two sides of a narrow room are enough: a third one closes its end.
  const most = site.space.size > 12 ? 3 : 2;
  for (const face of [...site.space.faces].sort((one, two) => two.length - one.length)) {
    const deep = Math.min(HANGERS, site.ahead(from(onFace(face), 0, 0.02)) - 0.03);
    // Garments hang across: a shallower closet would show it.
    if (deep >= 0.55 && walls < most && fill(face, deep, walls === 0)) walls += 1;
  }
  if (walls === 0) return addBookcase(tools, 1.8);
  const o = sizeOf("ottoman-leather");
  const middle = middleSpot(tools);
  if (middle && Math.min(middle.across, middle.along) > 0.9 + o.width) {
    const mat = onFloor("rug", "Rug", middle.spot, { params: { width: Math.min(2.4, middle.along - 0.6), depth: Math.min(1.7, middle.across - 0.5) }, finishes: { pile: "boucle-ivory", trim: palette.upholstery } });
    const seat = model("ottoman-leather", "Ottoman", middle.spot, 1.2);
    if (!site.add(seat, mat)) site.add(seat);
  } else if (middle && middle.along > 1.4) {
    site.add(onFloor("rug", "Runner", middle.spot, { params: { width: clamp(middle.along - 0.5, 1, 3), depth: clamp(middle.across - 0.5, 0.6, 1) }, finishes: { pile: "boucle-ivory", trim: palette.upholstery } }));
  }
  hangFree(tools, 1);
  return true;
}

/** The middle of the floor that is left between what stands along the walls, seen along the longest wall. */
function middleSpot({ site }: Tools) {
  const face = [...site.space.faces].sort((one, two) => two.length - one.length)[0];
  const spot = onFace(face);
  const taken = (from0: number, to0: number, along: boolean) => {
    // Cuts what stands at the walls off a stretch from both ends.
    let [low, high] = [from0, to0];
    const mid = (low + high) / 2;
    for (const { solids } of site.items) {
      for (const { shape, low: bottom } of solids) {
        if (bottom > 1) continue;
        const reach = shape.map((p) => dot2(minus(p, spot.at), along ? face.right : face.normal));
        const other = shape.map((p) => dot2(minus(p, spot.at), along ? face.normal : face.right));
        if (along && Math.min(...other) > depth - 0.7) continue;
        const [a, b] = [Math.min(...reach), Math.max(...reach)];
        if (b - a > (to0 - from0) * 0.6) continue;
        if (b < mid) low = Math.max(low, b);
        if (a > mid) high = Math.min(high, a);
      }
    }
    return [low, high];
  };
  const depth = site.ahead(from(spot, 0, 0.02));
  const [v0, v1] = taken(0, depth, false);
  const [u0, u1] = taken(-face.length / 2, face.length / 2, true);
  return v1 - v0 > 0.3 && u1 - u0 > 0.3 ? { spot: from(spot, (u0 + u1) / 2, (v0 + v1) / 2), along: u1 - u0, across: v1 - v0 } : null;
}

/** A desk with a view of the door, a chair behind it and books on the wall. */
export function furnishOffice(tools: Tools): boolean {
  const { site, palette } = tools;
  const chair = "dining-chair-barrel";
  const c = sizeOf(chair);
  const doors = site.doorways.filter(({ floor }) => floor.length > 0).map(({ wall, u0, u1 }) => onFace(site.face(wall), (u0 + u1) / 2).at);
  type Try = { items: () => Item[]; score: number; face: Face };
  const tries: Try[] = [];
  for (const [width, depth] of [[1.9, 0.85], [1.6, 0.75], [1.3, 0.65], [1.1, 0.6]]) {
    for (const face of site.space.faces) {
      if (face.length < width + 0.3) continue;
      const deep = site.ahead(from(onFace(face), 0, 0.02));
      for (const u of [0, -0.5, 0.5]) {
        const wall = onFace(face, u);
        const far = Math.min(9, ...doors.map((p) => Math.hypot(p[0] - wall.at[0], p[1] - wall.at[1])));
        const books = site.stretches(face, 0.02, 2.2, 0.5).some(([u0, u1]) => u0 < u - 0.7 && u1 > u + 0.7);
        const desk = (z: number, turn: number) => ({ ...onFloor("table", "Desk", from(wall, 0, z, turn), { params: { width, depth, height: 0.75 }, finishes: { top: palette.wood, base: palette.wood } }), main: true });
        // Standing free, with books behind the chair; or against the wall in a small room.
        if (deep > 2.9) {
          const back = 0.42 + 0.62;
          tries.push({ face, score: width * 2 + 2 + Math.min(1.2, far * 0.3) - Math.abs(u) * 0.4 + (books ? 1.2 : 0), items: () => [desk(back + c.depth + depth / 2, 0), model(chair, "Desk chair", from(wall, 0, back + c.depth / 2 - 0.02, 0)), onFloor("rug", "Rug", from(wall, 0, back + c.depth + 0.35), { params: { width: width + 1.1, depth: 2.3 }, finishes: { pile: palette.rug, trim: palette.upholstery } })] });
        }
        tries.push({ face, score: width * 2 + Math.min(1.2, far * 0.3) - Math.abs(u) * 0.4, items: () => [desk(depth / 2 + 0.03, 0), model(chair, "Desk chair", from(wall, 0, depth + 0.05 + c.depth / 2, 180))] });
      }
    }
  }
  tries.sort((one, two) => two.score - one.score);
  const made = tries.slice(0, 80).find(({ items }) => site.add(...items()));
  if (!made) return false;
  const [desk] = site.items;
  dress(tools, desk, 0.75, desk.element.params.width, desk.element.params.depth, "desk");
  const behind = site.stretches(made.face, 0.02, 2.2, 0.9)[0];
  if (behind && behind[1] - behind[0] > 1.2) {
    const width = Math.min(behind[1] - behind[0] - 0.04, 2.6);
    site.add(onWall("bookcase", "Bookcase", made.face, (behind[0] + behind[1]) / 2, { params: { width, height: Math.min(2.4, site.space.height - 0.25), depth: 0.32, bays: Math.max(1, Math.round(width / 1.25)), shelves: 3, base: 0.5 }, finishes: { body: palette.wood, back: palette.wood } }));
  }
  if (!site.items.some(({ element: { kind } }) => kind === "bookcase")) addBookcase(tools, 1.9);
  hangDrapery(tools);
  // Someone to talk to.
  if (site.space.size > 13) {
    const spot = desk.spot;
    const z = desk.element.params.depth / 2 + 0.75;
    const guests = [-1, 1].map((side) => model("armchair-boucle-barrel", "Armchair", from(spot, side * 0.5, z, 180 + side * 12)));
    if (!site.add(...guests)) site.add(model("armchair-boucle-barrel", "Armchair", from(spot, 0, z, 180)));
  }
  hangFree(tools, 2);
  return true;
}

/** A runner, a console where the hall is wide enough, and pictures along it. */
export function furnishHall(tools: Tools): boolean {
  const { site } = tools;
  const before = site.items.length;
  const large = site.space.size > 16 && centerTable(tools);
  if (!large) runner(tools);
  if (!(site.space.size > 14 && addSideboard(tools, "Console"))) addConsole(tools);
  if (site.space.size > 14) plant(tools);
  hangFree(tools, site.space.size > 12 ? 3 : 2);
  hangDrapery(tools, ({ u0, u1 }) => u1 - u0 > 1.2);
  return site.items.length > before;
}

/** A round table on a rug in the middle of a large entrance. */
function centerTable(tools: Tools) {
  const { site, palette } = tools;
  const id = "dining-table-marble-round";
  const { point, radius } = roomiestPoint(site.space.outline, site.space.holes);
  if (radius < 1.75) return false;
  const table = { ...model(id, "Center table", { at: point, turn: 0 }), main: true };
  const width = Math.min(3.4, radius * 2 - 1);
  const mat = onFloor("rug", "Rug", { at: point, turn: 0 }, { params: { width, depth: width }, finishes: { pile: palette.rug, trim: palette.upholstery } });
  if (!site.add(table, mat) && !site.add(table)) return false;
  dress(tools, table, sizeOf(id).height, 1.4, 1.4, "center");
  return true;
}

function addConsole(tools: Tools) {
  const { site, palette } = tools;
  for (const face of [...site.space.faces].sort((one, two) => two.length - one.length)) {
    for (const [u0, u1] of site.stretches(face, 0.02, 2, 0.5)) {
      const u = (u0 + u1) / 2;
      // Not where it would close a narrow end, such as the foot of a stair.
      if (site.ahead(from(onFace(face, u), 0, 0.02)) < 0.5 + 1.05) continue;
      for (const width of [1.5, 1.2]) {
        if (u1 - u0 < width + 0.1) continue;
        const item = onFloor("table", "Console", from(onFace(face, u), 0, 0.27), { params: { width, depth: 0.5, height: 0.8 }, finishes: { top: palette.wood, base: palette.wood } });
        if (!site.add(item)) continue;
        dress(tools, item, 0.8, width, 0.5, "long");
        hangAbove(tools, face, u, width, 1);
        return true;
      }
    }
  }
  return false;
}

/** A long rug down the middle of a hall. */
function runner({ site, palette }: Tools) {
  for (const face of [...site.space.faces].sort((one, two) => two.length - one.length)) {
    const spot = onFace(face);
    const across = site.ahead(from(spot, 0, 0.02));
    if (across > 3.4 || face.length < 1.8) continue;
    const depth = clamp(across - 0.5, 0.6, 1.2);
    for (const length of [face.length - 0.7, face.length * 0.6, face.length * 0.4]) {
      const width = Math.min(8.5, length);
      if (width < 1.3) break;
      for (const share of [0, 0.5, -0.5, 1, -1]) {
        const u = (share * (face.length - 0.5 - width)) / 2;
        if (site.add(onFloor("rug", "Runner", from(spot, u, across / 2), { params: { width, depth }, finishes: { pile: palette.rug, trim: palette.upholstery } }))) return true;
      }
    }
  }
  return false;
}

/** Open shelves for a pantry or a store room. */
export function furnishStorage(tools: Tools): boolean {
  const { site, palette } = tools;
  let added = 0;
  for (const face of [...site.space.faces].sort((one, two) => two.length - one.length)) {
    for (const [u0, u1] of site.stretches(face, 0.02, 2.3, 0.6)) {
      const width = Math.min(u1 - u0 - 0.04, 3);
      if (width < 0.9 || added >= (site.space.size > 7 ? 2 : 1)) continue;
      if (site.add({ ...onWall("bookcase", "Pantry shelves", face, (u0 + u1) / 2, { params: { width, height: Math.min(2.3, site.space.height - 0.25), depth: 0.32, bays: Math.max(1, Math.round(width / 1.1)), shelves: 5, base: 0, decor: 0 }, finishes: { body: palette.cabinets, back: palette.cabinets } }), main: added === 0 })) added += 1;
    }
  }
  return added > 0;
}
