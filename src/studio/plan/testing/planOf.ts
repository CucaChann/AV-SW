/** Plans for tests. */
import type { FloorPlan } from "../types";

export type Drawn = [x0: number, z0: number, x1: number, z1: number, thickness?: number | "open"];

/** A plan from straight walls; ends in the same place share a corner. */
export function planOf(lines: Drawn[]): FloorPlan {
  const corners = new Map<string, string>();
  const plan: FloorPlan = { corners: [], walls: [], rooms: [] };
  const corner = (x: number, z: number) => {
    const key = `${x},${z}`;
    if (!corners.has(key)) {
      corners.set(key, `c${corners.size}`);
      plan.corners.push({ id: corners.get(key)!, x, z });
    }
    return corners.get(key)!;
  };
  lines.forEach(([x0, z0, x1, z1, thickness = 0.1], i) =>
    plan.walls.push({
      id: `w${i}`,
      from: corner(x0, z0),
      to: corner(x1, z1),
      thickness: thickness === "open" ? 0 : thickness,
      ...(thickness === "open" ? { open: true } : {}),
    }),
  );
  return plan;
}
