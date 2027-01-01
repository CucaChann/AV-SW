/** Floors, walls and ceilings, each built again only when something about it changed. */
import type { LightSlot, SceneMesh } from "./types";

/** The parts of one room or home, and what each was made from. */
export type Parts = Map<string, { from: string; meshes: SceneMesh[]; slots: LightSlot[] }>;

/**
 * Collects the parts of a room. What `from` says has to hold everything that a
 * part depends on besides the room. A part made from the same as last time is
 * the same objects as then, so a window can be dragged along without building
 * and lighting every other wall of the home with it.
 */
export function collect(last: Parts) {
  const meshes: SceneMesh[] = [];
  const slots: LightSlot[] = [];
  const part = (name: string, from: unknown, make: () => void) => {
    const key = JSON.stringify(from);
    const known = last.get(name);
    if (known?.from === key) {
      meshes.push(...known.meshes);
      slots.push(...known.slots);
      return;
    }
    const [mesh, slot] = [meshes.length, slots.length];
    make();
    last.set(name, { from: key, meshes: meshes.slice(mesh), slots: slots.slice(slot) });
  };
  return { meshes, slots, part };
}
