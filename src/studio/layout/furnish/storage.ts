/** Sideboards and bookcases for whatever wall is left, with art over what is low. */
import type { Face } from "../../scene/shell";
import { dress, hangAbove } from "./dressing";
import type { Tools } from "./palette";
import { model, onFace, onWall, sizeOf } from "./pieces";
import { from } from "./shapes";

const SIDEBOARD = "sideboard-slatted-walnut";
/** Floor in front of doors and drawers. */
const IN_FRONT = 0.45;

/** Walls with room for something this wide and deep, the best first. */
function wallsFor({ site }: Tools, wide: number, depth: number, high = 2.2): Array<{ face: Face; u0: number; u1: number }> {
  return site.space.faces
    .flatMap((face) => site.stretches(face, 0.02, high, depth + IN_FRONT).map(([u0, u1]) => ({ face, u0, u1 })))
    .filter(({ u0, u1 }) => u1 - u0 >= wide)
    .sort((one, two) => two.u1 - two.u0 - one.u1 + one.u0);
}

export function addSideboard(tools: Tools, name = "Sideboard", dressed = true): boolean {
  const { width, height, depth } = sizeOf(SIDEBOARD);
  for (const { face, u0, u1 } of wallsFor(tools, width + 0.08, depth)) {
    // In the middle of the wall if it can be, else of the free part.
    for (const u of [0, (u0 + u1) / 2]) {
      if (u - width / 2 < u0 || u + width / 2 > u1) continue;
      // Not where it would close a narrow end, such as the foot of a stair.
      if (tools.site.ahead(from(onFace(face, u), 0, 0.02)) < depth + 1.05) continue;
      const item = model(SIDEBOARD, name, from(onFace(face, u), 0, depth / 2 + 0.03));
      if (!tools.site.add(item)) continue;
      hangAbove(tools, face, u, width, dressed ? 0.98 : height + 0.1);
      if (dressed) dress(tools, item, height, width, depth, "long");
      return true;
    }
  }
  return false;
}

export function addBookcase(tools: Tools, widest: number): boolean {
  const { site, palette } = tools;
  for (const { face, u0, u1 } of wallsFor(tools, 1, 0.42)) {
    const width = Math.min(u1 - u0 - 0.06, widest);
    const params = { width, height: Math.min(2.4, site.space.height - 0.25), depth: 0.32, bays: Math.max(1, Math.round(width / 1.15)), shelves: 3, base: 0.5 };
    if (site.add(onWall("bookcase", "Bookcase", face, (u0 + u1) / 2, { params, finishes: { body: palette.wood, back: palette.wood } }))) return true;
  }
  return false;
}

export function storage(tools: Tools, kinds: ReadonlyArray<"sideboard" | "bookcase">) {
  return kinds.some((kind) => (kind === "sideboard" ? addSideboard(tools) : addBookcase(tools, tools.rank === "main" ? 2.4 : 1.8)));
}
