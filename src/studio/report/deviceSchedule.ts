/** Keypads, outlets, speakers, air and what else the trades put on walls and ceilings, counted from the room. */
import { WALL_LABELS } from "../model/operations";
import { elementSize } from "../model/placement";
import { WALLS, type Element, type Room, type StudioDocument } from "../model/types";
import { formatLength, type UnitSystem } from "../model/units";
import { paramValue, type ElementDefinition } from "../scene/elements/builder";
import { DEVICES } from "../scene/elements/devices";
import { getFinish } from "../scene/finishes";
import { ceilingHeightAt } from "../scene/frames";
import { capitalize, groupBy, inchesOf, oneLine, unique } from "./format";

export type DeviceScheduleRow = {
  /** Such as "Keypad". */
  device: string;
  /** What it is set to: "4 buttons in a column, 1 gang, engraved". */
  details: string;
  finish: string;
  quantity: number;
  /** From the floor to its middle, or to the ceiling it is on. */
  heightIn: number;
  /** The wall it is on, or the ceiling. */
  place: string;
  /** Names people gave them. */
  names: string[];
  /** The elements in the room this row counts. */
  ids: string[];
};

export type DeviceSchedule = { rows: DeviceScheduleRow[]; quantity: number; units: UnitSystem };

/** Where it was put, and what it shows, isn't part of what it is. */
const NO_PART = new Set(["offset", "shows", "light"]);

function detailsOf(definition: ElementDefinition, element: Element, units: UnitSystem) {
  return definition.params
    .filter(({ key }) => !NO_PART.has(key))
    .flatMap(({ key, label, kind, options }) => {
      const value = paramValue(definition, element, key);
      // One column is what everybody expects.
      if (key === "columns" && value === 1) return [];
      const name = label.toLowerCase();
      const counted = `${value} ${value === 1 ? name.replace(/s\b/, "") : name}`;
      if (options) {
        const chosen = options.find((option) => option.value === value)?.label ?? "";
        return [chosen === String(value) ? counted : chosen];
      }
      if (kind === "toggle") return value ? [name] : [];
      return [kind === "count" ? counted : `${name} ${formatLength(value, units)}`];
    })
    .join(", ");
}

function rowOf(room: Room, units: UnitSystem, definition: ElementDefinition, element: Element): DeviceScheduleRow {
  const finishes = unique(definition.finishes.map(({ key, default: usual }) => getFinish(element.finishes[key] ?? usual).label));
  const name = oneLine(element.name);
  return {
    device: definition.label,
    details: capitalize(detailsOf(definition, element, units)),
    finish: finishes.join(", "),
    quantity: 1,
    heightIn: inchesOf(element.wall ? element.elevation + elementSize(element, room).height / 2 : ceilingHeightAt(room, element.x, element.z)),
    place: element.wall ? WALL_LABELS[element.wall] : "Ceiling",
    names: name && name !== definition.label ? [name] : [],
    ids: [element.id],
  };
}

/** One row for the same thing at the same height on the same wall or ceiling, in the order of the Furnish menu and around the room. */
export function deviceSchedule({ room, elements, view }: Pick<StudioDocument, "room" | "elements" | "view">): DeviceSchedule {
  const around = [...WALLS, null];
  const rows = DEVICES.flatMap((definition) => {
    const own = elements.filter(({ kind }) => kind === definition.kind).sort((a, b) => around.indexOf(a.wall) - around.indexOf(b.wall));
    const single = own.map((element) => rowOf(room, view.units, definition, element));
    return groupBy(single, ({ details, finish, heightIn, place }) => JSON.stringify([place, details, finish, heightIn])).map((same) => ({
      ...same[0],
      quantity: same.length,
      names: unique(same.flatMap(({ names }) => names)),
      ids: same.flatMap(({ ids }) => ids),
    }));
  });
  return { rows, quantity: rows.reduce((sum, { quantity }) => sum + quantity, 0), units: view.units };
}
