/** What every panel shares: the open room, the 3D view, the active tool and messages. */
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { Catalog, Citation } from "../catalog/types";
import type { StudioEngine } from "../engine/studioEngine";
import type { StudioTools, Tool } from "../engine/tools";
import type { StudioStore } from "../model/store";
import { buildScene } from "../scene/build";
import type { ProductLine } from "./productView";

export type PanelId = "lights" | "linear" | "furnish" | "room" | "controls";
export type DialogId = "start" | "auto" | "schedule" | "export" | "photo" | "about";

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

/** Room geometry for panels that list light slots; rebuilt only when the room or its millwork changes. */
export function useGeometry() {
  const { document } = useStudioState();
  // Built from the parts it depends on, so moving a light doesn't rebuild the room.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => buildScene(document), [document.room, document.elements]);
}
