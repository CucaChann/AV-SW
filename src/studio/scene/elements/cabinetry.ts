/** Cabinet fronts and the pulls on them, for every kind of millwork. */
import type { MeshBuilder } from "../meshBuilder";
import type { ElementBuilder } from "./builder";

export type Front = { x0: number; x1: number; y0: number; y1: number };

/** Row of flat cabinet fronts between x0 and x1, about `target` wide each. */
export function cabinetFronts(
  builder: MeshBuilder,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z: number,
  target: number,
  /** Splits a front into this many drawers. */
  drawers: (index: number) => number = () => 1,
): Front[] {
  const total = x1 - x0;
  const columns = Math.max(1, Math.round(total / target));
  const gap = 0.0016;
  const fronts: Front[] = [];
  for (let i = 0; i < columns; i += 1) {
    const from = x0 + (total * i) / columns;
    const to = x0 + (total * (i + 1)) / columns;
    const rows = drawers(i);
    for (let j = 0; j < rows; j += 1) {
      const low = y0 + ((y1 - y0) * j) / rows;
      const high = y0 + ((y1 - y0) * (j + 1)) / rows;
      const front = { x0: from + gap, x1: to - gap, y0: low + gap, y1: high - gap };
      builder.box([front.x0, front.y0, z], [front.x1, front.y1, z + 0.02], { step: 0.07, bevel: 0.0016, grain: "y", skip: ["-z"] });
      fronts.push(front);
    }
  }
  return fronts;
}

/** Bar pulls: horizontal on drawers, vertical on doors. */
export function pulls(b: ElementBuilder, fronts: Front[], z: number, high: boolean) {
  const metal = b.part("pulls", "metal", { cellSize: 0.3, occludes: false });
  fronts.forEach((front, index) => {
    const drawer = front.y1 - front.y0 < 0.45;
    const cx = (front.x0 + front.x1) / 2;
    if (drawer) {
      const y = front.y1 - 0.045;
      metal.box([cx - 0.08, y - 0.005, z + 0.018], [cx + 0.08, y + 0.005, z + 0.03], { step: 0.2 });
      return;
    }
    // Doors open in pairs, so pulls meet in the middle.
    const x = index % 2 === 0 ? front.x1 - 0.035 : front.x0 + 0.035;
    const y0 = high ? front.y0 + 0.04 : front.y1 - 0.24;
    metal.box([x - 0.005, y0, z + 0.018], [x + 0.005, y0 + 0.2, z + 0.03], { step: 0.2 });
  });
}
