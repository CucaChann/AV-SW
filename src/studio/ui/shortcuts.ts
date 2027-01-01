/** Keys for people who don't want to reach for the mouse. */
import { useEffect } from "react";
import type { Catalog } from "../catalog/types";
import type { CameraMode } from "../engine/cameraRig";
import type { StudioEngine } from "../engine/studioEngine";
import type { StudioTools, Tool } from "../engine/tools";
import { duplicateSelection, removeSelection } from "../model/operations";
import type { StudioStore } from "../model/store";
import type { DialogId, PanelId } from "./context";

export type ShortcutTargets = {
  store: StudioStore;
  catalog: Catalog;
  engine: StudioEngine | null;
  tools: StudioTools | null;
  tool: Tool;
  setTool(tool: Tool): void;
  panel: PanelId | null;
  openPanel(panel: PanelId | null): void;
  openDialog(dialog: DialogId | null): void;
  cameraMode: CameraMode;
  setCameraMode(mode: CameraMode): void;
  saveRoom(): void;
  notify(text: string): void;
};

const PANEL_KEYS: Record<string, PanelId> = { l: "lights", k: "linear", f: "furnish", r: "room", z: "controls" };
const WALK_CODES = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"]);
const FOOT = 0.3048;
const INCH = 0.0254;

/** Light on an edge moves with that edge only. Whether that is what is selected; if so, says why nothing happens. */
function followsEdge({ store, notify }: ShortcutTargets): boolean {
  const { selection, document } = store.getState();
  const run = selection?.kind === "run" ? document.runs.find((item) => item.id === selection.id) : undefined;
  if (!run?.slotId) return false;
  notify(`${run.tag} follows the edge it is on, so it can't be moved or copied by itself`);
  return true;
}

/** Handles one key press; false when the key means nothing here. */
export function press(event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">, targets: ShortcutTargets): boolean {
  const { store, catalog, engine, tools, tool, setTool, panel, openPanel, openDialog, cameraMode, setCameraMode, saveRoom } = targets;
  const key = event.key.toLowerCase();
  const { selection } = store.getState();

  if (event.ctrlKey || event.metaKey) {
    if (key === "z") {
      if (event.shiftKey) store.redo();
      else store.undo();
    } else if (key === "y") store.redo();
    else if (key === "s") saveRoom();
    else if (key === "d") {
      if (followsEdge(targets)) return true;
      const next = duplicateSelection(store.document, selection, catalog);
      store.change(() => next.document, { selection: next.selection });
    } else return false;
    return true;
  }
  if (event.altKey) return false;

  if (cameraMode === "walk" && WALK_CODES.has(event.code)) {
    engine?.rig.setKey(event.code, true);
    return true;
  }
  if (key === "escape") {
    if (tool.kind !== "select") setTool({ kind: "select" });
    else if (selection) store.select(null);
    else openPanel(null);
    return true;
  }
  if (key === "delete" || key === "backspace") {
    if (!selection || selection.kind === "surface") return false;
    store.change((doc) => removeSelection(doc, selection));
    return true;
  }
  const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] }[key];
  if (arrow) {
    if (!selection) return false;
    if (!followsEdge(targets)) tools?.nudge(arrow[0], arrow[1], event.shiftKey ? FOOT : INCH);
    return true;
  }
  if (/^[1-9]$/.test(key)) {
    const scene = store.document.scenes[Number(key) - 1];
    if (!scene) return false;
    store.adjust((doc) => ({ ...doc, activeSceneId: scene.id }));
    return true;
  }
  if (PANEL_KEYS[key]) {
    openPanel(panel === PANEL_KEYS[key] ? null : PANEL_KEYS[key]);
    return true;
  }
  switch (key) {
    case "v":
      setTool({ kind: "select" });
      return true;
    case "m":
      setTool({ kind: tool.kind === "meter" ? "select" : "meter" });
      return true;
    case "p":
      setCameraMode(cameraMode === "plan" ? "orbit" : "plan");
      return true;
    case "o":
      setCameraMode("orbit");
      return true;
    case "w":
      setCameraMode("walk");
      return true;
    case "?":
      openDialog("about");
      return true;
    default:
      return false;
  }
}

/** Keys that end a move when they are let go. macOS doesn't report an arrow that is let go while Command is down. */
const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Meta"]);

/** Handles a key that is let go. */
export function release(event: Pick<KeyboardEvent, "key" | "code">, { store, engine }: ShortcutTargets) {
  if (WALK_CODES.has(event.code)) engine?.rig.setKey(event.code, false);
  // However long an arrow is held, the move is one step to undo.
  if (MOVE_KEYS.has(event.key)) store.settle();
}

const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
/** Inputs that take no text. */
const PRESSED_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "reset", "submit"]);

/** Whether the field with the focus needs a key itself. A slider or switch keeps the focus after it is used, and shortcuts go on working from there. */
export function fieldNeeds({ tagName, type = "" }: { tagName: string; type?: string }, event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey">): boolean {
  const command = event.ctrlKey || event.metaKey;
  if (tagName === "SELECT") return !command && event.key !== "Escape";
  if (tagName === "INPUT" && type === "range") return SLIDER_KEYS.has(event.key);
  if (tagName === "INPUT" && PRESSED_INPUTS.has(type)) return false;
  // Everything belongs to the text, except saving: the browser would offer to save its own page.
  return !(command && event.key.toLowerCase() === "s");
}

export function useShortcuts(targets: ShortcutTargets, enabled: boolean) {
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (!enabled || event.defaultPrevented) return;
      const field = event.target instanceof HTMLElement ? event.target.closest<HTMLInputElement>("input, select, textarea, [contenteditable]") : null;
      if (field && fieldNeeds(field, event)) return;
      if (press(event, targets)) event.preventDefault();
    };
    const up = (event: KeyboardEvent) => release(event, targets);
    const stopWalking = () => targets.engine?.rig.releaseKeys();
    const leave = () => {
      stopWalking();
      targets.store.settle();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", leave);
      stopWalking();
    };
  });
}
