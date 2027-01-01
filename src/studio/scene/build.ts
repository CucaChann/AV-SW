/** Turns a studio document into meshes, light slots and openings. */
import type { Element, Room, StudioDocument } from "../model/types";
import { ElementBuilder } from "./elements/builder";
import { getElementDefinition } from "./elements";
import { elementFrame, faceOf } from "./frames";
import type { Parts } from "./parts";
import { buildRoom } from "./room";
import { beyond } from "./shell";
import type { LightSlot, ModelPlacement, Opening, SceneGeometry } from "./types";

type Built = Omit<SceneGeometry, "models"> & { room: Room; model: ModelPlacement | null };

function buildElement(room: Room, element: Element): Built {
  const built: Built = { room, meshes: [], slots: [], openings: [], panes: [], model: null };
  if (element.kind === "model") {
    built.model = element.modelId ? placeModel(room, element, element.modelId) : null;
    return built;
  }
  const definition = getElementDefinition(element.kind);
  // A kind this version doesn't know: keep it in the file, leave it out of the picture.
  if (!definition) return built;
  const builder = new ElementBuilder(room, element, definition);
  definition.build(builder);
  return { ...built, meshes: builder.build(), slots: builder.slots, openings: builder.openings, panes: builder.panes };
}

/** Doors and windows between two rooms are holes in the walls of both. */
function throughBoth(room: Room, openings: Opening[]): Opening[] {
  return openings.flatMap((opening) => {
    const other = opening.through ? beyond(room, faceOf(room, opening.wall), opening.u0, opening.u1) : null;
    if (!other) return [opening];
    // No daylight from the next room.
    const inside = { ...opening, window: false, depth: other.depth };
    return [inside, ...other.walls.map(({ face, u0, u1 }) => ({ ...inside, wall: face.id, u0, u1, v1: Math.min(inside.v1, face.height) }))];
  });
}

/**
 * Builds scenes and keeps the parts that didn't change, so moving one chair
 * doesn't rebuild the kitchen. Unchanged parts are the same objects as before.
 */
export class SceneBuilder {
  private parts = new WeakMap<Element, Built>();
  private shell: { room: Room; openings: string; parts: Parts; built: ReturnType<typeof buildRoom> } | null = null;

  build({ room, elements }: Pick<StudioDocument, "room" | "elements">): SceneGeometry {
    const scene: SceneGeometry = { meshes: [], slots: [], openings: [], panes: [], models: [] };
    for (const element of elements) {
      let part = this.parts.get(element);
      if (!part || part.room !== room) {
        part = buildElement(room, element);
        this.parts.set(element, part);
      }
      scene.meshes.push(...part.meshes);
      scene.slots.push(...part.slots);
      scene.openings.push(...part.openings);
      scene.panes.push(...part.panes);
      if (part.model) scene.models.push(part.model);
    }
    scene.openings = throughBoth(room, scene.openings);
    const openings = JSON.stringify(scene.openings);
    if (!this.shell || this.shell.room !== room || this.shell.openings !== openings) {
      const parts: Parts = this.shell?.room === room ? this.shell.parts : new Map();
      this.shell = { room, openings, parts, built: buildRoom(room, scene.openings, parts) };
    }
    scene.meshes.unshift(...this.shell.built.meshes);
    scene.slots.unshift(...this.shell.built.slots);
    return scene;
  }
}

export function buildScene(document: Pick<StudioDocument, "room" | "elements">): SceneGeometry {
  return new SceneBuilder().build(document);
}

function placeModel(room: Room, element: Element, modelId: string): ModelPlacement {
  const frame = elementFrame(room, element);
  // Models standing against a wall face the room, whatever their own rotation says.
  const facing = element.wall ? (Math.atan2(frame.z[0], frame.z[2]) * 180) / Math.PI : element.rotation;
  return {
    elementId: element.id,
    modelId,
    position: frame.origin,
    rotation: facing + (element.wall ? element.rotation : 0),
    scale: element.params.scale > 0 ? element.params.scale : 1,
    ...(element.wall ? { hideBehind: element.wall } : {}),
  };
}

export function findSlot(slots: LightSlot[], id: string | null) {
  return id ? slots.find((slot) => slot.id === id) : undefined;
}
