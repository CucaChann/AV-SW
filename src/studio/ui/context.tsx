/** What every panel shares: the open room, the 3D view, the active tool and messages. */
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { Catalog, Citation } from "../catalog/types";
import type { StudioEngine } from "../engine/studioEngine";
import type { StudioTools, Tool } from "../engine/tools";
import type { StudioStore } from "../model/store";
import { SceneBuilder } from "../scene/build";
import { shellOf, type Space } from "../scene/shell";
import type { ProductLine } from "./productView";

export type PanelId = "lights" | "linear" | "furnish" | "room" | "controls";
export type DialogId = "start" | "furnish" | "auto" | "schedule" | "export" | "photo" | "about" | "plan";

export type Studio = {
  store: StudioStore;
  catalog: Catalog;
  lines: ProductLine[];
  /** Null until the 3D view is up. */
  engine: StudioEngine | null;
  tools: StudioTools | null;
  /** Where textures, furniture and room pictures are served from, ending in a slash. */
  base: string;
  tool: Tool;
  setTool(tool: Tool): void;
  panel: PanelId | null;
  openPanel(panel: PanelId | null): void;
  openDialog(dialog: DialogId | null): void;
  /** The room of a home the panels work on: the one the camera is in, or was in last. */
  roomId: string;
  /** The camera looks at the home from above or from outside. */
  outside: boolean;
  /** Takes the camera to a room, or with null above the whole floor. */
  goTo(roomId: string | null): void;
  /** Lets the panels work on a room. From inside another one the camera goes there too. */
  workOn(roomId: string): void;
  /** Short message at the bottom of the view, with a source when it quotes one. */
  notify(text: string, citation?: Citation): void;
};

export const StudioContext = createContext<Studio | null>(null);

export function useStudio(): Studio {
  const studio = useContext(StudioContext);
  if (!studio) throw new Error("Studio panels need a StudioContext");
  return studio;
}

export function useStudioState() {
  const { store } = useStudio();
  return useSyncExternalStore(store.subscribe, store.getState);
}

/** The room the panels work on; in a file with a single room, that one. */
export function useRoom(): Space {
  const { roomId } = useStudio();
  const { spaces } = shellOf(useStudioState().document.room);
  return spaces.find(({ id }) => id === roomId) ?? spaces.reduce((most, space) => (space.size > most.size ? space : most));
}

/** One for all panels, so that moving a chair doesn't build the whole home again. */
const builder = new SceneBuilder();

/** Room geometry for panels that list light slots; rebuilt only when the room or its millwork changes. */
export function useGeometry() {
  const { document } = useStudioState();
  // Built from the parts it depends on, so moving a light doesn't rebuild the room.
  return useMemo(() => builder.build(document), [document.room, document.elements]);
}
