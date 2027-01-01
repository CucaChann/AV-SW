/** Readable names for the object list in Blender, Unity or Unreal. */
import type { FixtureForm } from "../catalog/types";
import { WALL_LABELS } from "../model/operations";
import { WALLS, type Element, type Room } from "../model/types";
import { getFinish } from "../scene/finishes";
import { getElementDefinition } from "../scene/elements";
import { surfaceName } from "../scene/surfaceNames";
import type { Pane, SceneMesh } from "../scene/types";

/** Top-level folders of an exported scene. */
export type ExportGroup = "Room" | "Millwork" | "Furniture" | "Fixtures" | "Linear";
export const EXPORT_GROUPS: ExportGroup[] = ["Room", "Millwork", "Furniture", "Fixtures", "Linear"];

const SURFACE_NAMES: Record<string, string> = {
  floor: "Floor",
  ceiling: "Ceiling",
  soffit: "Ceiling border",
  raised: "Raised ceiling",
  "cove-lip": "Cove lip",
  "cove-trough": "Cove trough",
  "cove-riser": "Cove sides",
  panel: "Ceiling panel",
  "panel-edge": "Ceiling panel edge",
  slab: "Upper ceiling",
  header: "Step in the ceiling",
};

export const FORM_NAMES: Record<FixtureForm, string> = {
  downlight: "Downlight",
  adjustable: "Adjustable accent",
  "wall-washer": "Wall washer",
  "ceiling-ring": "Ring in the ceiling",
  surface: "Surface cylinder",
  track: "Track head",
  "pendant-cone": "Pendant",
  "pendant-globe": "Globe pendant",
  "pendant-cylinder": "Pendant cylinder",
  "pendant-shade": "Pendant with shade",
  "pendant-ring": "Ring pendant",
  "pendant-bar": "Linear pendant",
  "pendant-hoop": "Glowing ring",
  "pendant-loop": "Upright glowing ring",
  "pendant-tube": "Glowing tube",
  sconce: "Sconce",
  "wall-cylinder": "Wall cylinder",
  "wall-up-down": "Up-and-down wall light",
  "wall-globe": "Globe wall light",
  "wall-panel": "Opal wall light",
  picture: "Picture light",
  step: "Step light",
  "in-ground": "In-ground light",
  "table-lamp": "Table lamp",
  "floor-lamp": "Floor lamp",
  linear: "Linear light",
};

const PANE_NAMES: Record<Pane["kind"], string> = { window: "window glass", glass: "glass", mirror: "mirror" };

/** Pieces that are carried into the room rather than built into it. */
const LOOSE_KINDS = new Set(["art", "display", "plinth"]);

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const spaced = (id: string) => id.replace(/[-_]+/g, " ").trim();

/** "boucle_ivory" -> "Boucle ivory". */
export const readable = (id: string) => sentence(spaced(id));

/** In a floor plan: what is before the room's name, and what is after it. */
const PLAN_PART = new RegExp(`^(ceiling/.+)-(${Object.keys(SURFACE_NAMES).join("|")})$`);

/** "ceiling/r2-cove-lip" -> "Bedroom, cove lip", and walls and floors by their room and side. */
function planPartName(room: Room, part: string) {
  if (part === "wall-tops") return "Wall tops";
  const [, ceiling, piece] = PLAN_PART.exec(part) ?? [];
  if (ceiling) return surfaceName(room, ceiling).replace(/ceiling$/i, SURFACE_NAMES[piece].toLowerCase());
  const [wall, board] = part.split(/(?<=.)-(?=baseboard$)/);
  return board ? `${surfaceName(room, wall)}, ${board}` : surfaceName(room, part);
}

/** "room/north-baseboard" -> "North baseboard", "e3/shelves" of a bookcase -> "Bookcase shelves". */
export function meshName(mesh: Pick<SceneMesh, "id" | "owner">, element: Pick<Element, "name"> | undefined, room: Room) {
  const part = mesh.id.slice(mesh.id.indexOf("/") + 1);
  if (mesh.owner.kind === "surface") {
    if (room.plan) return planPartName(room, part);
    const wall = WALLS.find((id) => part === id || part.startsWith(`${id}-`));
    if (wall) return part === wall ? WALL_LABELS[wall] : readable(part);
    return SURFACE_NAMES[part] ?? readable(part);
  }
  return partName(element, spaced(part.replace(/^decor-/, "")));
}

export function paneName(pane: Pick<Pane, "kind">, element: Pick<Element, "name"> | undefined) {
  return partName(element, PANE_NAMES[pane.kind]);
}

function partName(element: Pick<Element, "name"> | undefined, part: string) {
  const owner = element?.name.trim();
  if (!owner) return sentence(part);
  // "Window window glass" helps nobody.
  const [first, ...others] = part.split(" ");
  const rest = owner.toLowerCase().endsWith(first) ? others.join(" ") : part;
  return rest ? `${owner} ${rest}` : owner;
}

export function elementGroup(element: Pick<Element, "kind">): ExportGroup {
  if (LOOSE_KINDS.has(element.kind)) return "Furniture";
  switch (getElementDefinition(element.kind)?.group) {
    case "Openings":
    case "Devices":
      return "Room";
    case "Millwork":
    case "Kitchen and bath":
    case "Features":
      return "Millwork";
    default:
      return "Furniture";
  }
}

/** Menu name of a finish; parts the app decorates with share one label, so those use their id. */
export function materialName(finishId: string) {
  const finish = getFinish(finishId);
  return finish.uses.length > 0 ? finish.label : readable(finish.id);
}

/**
 * Half an emoji, left where a name was cut short, stands in JSON as \ud83d and
 * stops Blender. This writes the usual replacement character instead, which
 * takes up exactly as much room.
 */
export const soundJson = (json: string) => json.replace(/\\(?:\\|ud[0-9a-f]{3})/g, (found) => (found === "\\\\" ? found : "\\ufffd"));

/** Adds 2, 3... to names that repeat, so every object can be told apart. */
export function createNamer() {
  const used = new Set<string>();
  return (name: string) => {
    const base = name.trim() || "Object";
    let candidate = base;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${base} ${n}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };
}
