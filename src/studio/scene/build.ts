/** Turns a studio document into meshes, light slots and openings. */
import type { Room, StudioDocument } from "../model/types";
import { ElementBuilder } from "./elements/builder";
import { getElementDefinition } from "./elements";
import { elementFrame } from "./frames";
import { buildRoom } from "./room";
import type { LightSlot, ModelPlacement, SceneGeometry } from "./types";

export function buildScene(document: Pick<StudioDocument, "room" | "elements">): SceneGeometry {
  const { room, elements } = document;
  const scene: SceneGeometry = { meshes: [], slots: [], openings: [], panes: [], models: [] };

  for (const element of elements) {
    if (element.kind === "model") {
      if (element.modelId) scene.models.push(placeModel(room, element, element.modelId));
      continue;
    }
    const definition = getElementDefinition(element.kind);
    // A kind this version doesn't know: keep it in the file, leave it out of the picture.
    if (!definition) continue;
    const builder = new ElementBuilder(room, element, definition);
    definition.build(builder);
    scene.meshes.push(...builder.build());
    scene.slots.push(...builder.slots);
    scene.openings.push(...builder.openings);
    scene.panes.push(...builder.panes);
  }

  const shell = buildRoom(room, scene.openings);
  scene.meshes.unshift(...shell.meshes);
  scene.slots.unshift(...shell.slots);
  return scene;
}

function placeModel(room: Room, element: StudioDocument["elements"][number], modelId: string): ModelPlacement {
  const frame = elementFrame(room, element);
  // Models standing against a wall face the room, whatever their own rotation says.
  const facing = element.wall ? (Math.atan2(frame.z[0], frame.z[2]) * 180) / Math.PI : element.rotation;
  const offset = element.wall ? element.params.offset ?? 0 : 0;
  return {
    elementId: element.id,
    modelId,
    position: [
      frame.origin[0] + frame.z[0] * offset,
      frame.origin[1],
      frame.origin[2] + frame.z[2] * offset,
    ],
    rotation: facing + (element.wall ? element.rotation : 0),
    scale: element.params.scale > 0 ? element.params.scale : 1,
    ...(element.wall ? { hideBehind: element.wall } : {}),
  };
}

export function findSlot(slots: LightSlot[], id: string | null) {
  return id ? slots.find((slot) => slot.id === id) : undefined;
}
