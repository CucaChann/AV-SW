/** Taking the furniture out of rooms, to start over. */
import { getElementDefinition } from "../scene/elements";
import { roomOf } from "../scene/roomOf";
import { isOpening } from "./fromPlan";
import { holderFinder } from "./standing";
import type { Element, Fixture, LinearRun, StudioDocument } from "./types";

/** What a room is furnished with. Doors and windows belong to the building, devices to its systems. */
export const isFurniture = (element: Element) => !isOpening(element) && getElementDefinition(element.kind)?.group !== "Devices";

/** Takes the furniture out of rooms, together with the lights that are built into it or stand on it. */
export function emptyRooms(document: StudioDocument, ids: ReadonlySet<string>): StudioDocument {
  const { room, elements, fixtures, runs } = document;
  const gone = new Set(elements.filter((element) => isFurniture(element) && ids.has(roomOf(room, element).id)));
  if (gone.size === 0) return document;
  const builtIn = new Set([...gone].map(({ id }) => id));
  const holderOf = holderFinder(document);
  const isOn = (item: Fixture | LinearRun) => {
    const holder = holderOf(item, gone);
    return holder !== null && gone.has(holder);
  };
  return {
    ...document,
    elements: elements.filter((element) => !gone.has(element)),
    fixtures: fixtures.filter((fixture) => !isOn(fixture)),
    runs: runs.filter((run) => (run.slotId ? !builtIn.has(run.slotId.split("/")[0]) : !isOn(run))),
  };
}
