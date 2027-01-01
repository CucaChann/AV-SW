import { beforeEach, describe, expect, it, vi } from "vitest";
import { studioCatalog } from "../catalog";
import type { StudioTools } from "../engine/tools";
import { StudioStore } from "../model/store";
import { TEMPLATES } from "../model/templates";
import { fieldNeeds, press, release, type ShortcutTargets } from "./shortcuts";

const catalog = studioCatalog();
const room = TEMPLATES[0].build(catalog);
let store: StudioStore;
let targets: ShortcutTargets;
const nudge = vi.fn();
const setKey = vi.fn();

const key = (name: string, more: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> & { code?: string } = {}) =>
  press({ key: name, code: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more }, targets);

beforeEach(() => {
  vi.clearAllMocks();
  store = new StudioStore(room);
  targets = {
    store,
    catalog,
    engine: { rig: { setKey } } as unknown as ShortcutTargets["engine"],
    tools: { nudge } as unknown as StudioTools,
    tool: { kind: "select" },
    setTool: vi.fn(),
    panel: null,
    openPanel: vi.fn(),
    openDialog: vi.fn(),
    cameraMode: "orbit",
    setCameraMode: vi.fn(),
    saveRoom: vi.fn(),
    notify: vi.fn(),
  };
});

describe("keyboard", () => {
  it("deletes what is selected, and undoes and redoes it", () => {
    const count = room.fixtures.length;
    store.select({ kind: "fixture", id: room.fixtures[0].id });
    expect(key("Delete")).toBe(true);
    expect(store.document.fixtures).toHaveLength(count - 1);
    key("z", { ctrlKey: true });
    expect(store.document.fixtures).toHaveLength(count);
    key("Z", { ctrlKey: true, shiftKey: true });
    expect(store.document.fixtures).toHaveLength(count - 1);
  });

  it("leaves walls alone", () => {
    store.select({ kind: "surface", id: "north" });
    expect(key("Delete")).toBe(false);
    expect(store.document).toBe(room);
  });

  it("duplicates only when something is selected, without an empty undo step", () => {
    expect(key("d", { ctrlKey: true })).toBe(true);
    expect(store.getState().canUndo).toBe(false);
    store.select({ kind: "fixture", id: room.fixtures[0].id });
    key("d", { metaKey: true });
    expect(store.document.fixtures).toHaveLength(room.fixtures.length + 1);
  });

  it("nudges by an inch, or a foot with Shift", () => {
    expect(key("ArrowLeft")).toBe(false);
    store.select({ kind: "fixture", id: room.fixtures[0].id });
    key("ArrowLeft");
    key("ArrowUp", { shiftKey: true });
    expect(nudge.mock.calls).toEqual([
      [-1, 0, 0.0254],
      [0, 1, 0.3048],
    ]);
  });

  it("makes one undo step of a held arrow key", () => {
    const light = room.fixtures[0];
    store.select({ kind: "fixture", id: light.id });
    // As the tools do it: every move has the same undo key.
    nudge.mockImplementation(() => store.change((doc) => ({ ...doc, name: `${doc.name}.` }), { key: `nudge/${light.id}` }));
    const hold = (times: number) => {
      for (let i = 0; i < times; i += 1) key("ArrowLeft");
      expect(store.getState().interacting).toBe(true);
      release({ key: "ArrowLeft", code: "ArrowLeft" }, targets);
      expect(store.getState().interacting).toBe(false);
    };
    hold(60);
    hold(3);
    key("z", { ctrlKey: true });
    expect(store.document.name).toBe(room.name + ".".repeat(60));
    key("z", { ctrlKey: true });
    expect(store.document.name).toBe(room.name);
    nudge.mockReset();
  });

  it("says why light on an edge stays where it is", () => {
    store.select({ kind: "run", id: room.runs.find((item) => item.slotId)!.id });
    expect(key("ArrowLeft")).toBe(true);
    expect(key("d", { ctrlKey: true })).toBe(true);
    expect(nudge).not.toHaveBeenCalled();
    expect(store.document).toBe(room);
    expect(targets.notify).toHaveBeenCalledTimes(2);
  });

  it("moves the walker instead of the selection while walking", () => {
    targets.cameraMode = "walk";
    store.select({ kind: "fixture", id: room.fixtures[0].id });
    expect(key("ArrowUp", { code: "ArrowUp" })).toBe(true);
    expect(key("d", { code: "KeyD" })).toBe(true);
    expect(setKey).toHaveBeenCalledTimes(2);
    expect(nudge).not.toHaveBeenCalled();
  });

  it("switches scenes by number", () => {
    expect(key("2")).toBe(true);
    expect(store.document.activeSceneId).toBe(room.scenes[1].id);
    expect(key("9")).toBe(false);
  });

  it("steps back with Escape: tool, then selection, then panel", () => {
    store.select({ kind: "fixture", id: room.fixtures[0].id });
    targets.tool = { kind: "meter" };
    key("Escape");
    expect(targets.setTool).toHaveBeenCalledWith({ kind: "select" });
    targets.tool = { kind: "select" };
    key("Escape");
    expect(store.getState().selection).toBeNull();
    key("Escape");
    expect(targets.openPanel).toHaveBeenCalledWith(null);
  });

  it("opens a panel and closes it with the same key", () => {
    key("l");
    expect(targets.openPanel).toHaveBeenLastCalledWith("lights");
    targets.panel = "lights";
    key("l");
    expect(targets.openPanel).toHaveBeenLastCalledWith(null);
  });

  it("leaves browser shortcuts to the browser", () => {
    expect(key("r", { ctrlKey: true })).toBe(false);
    expect(key("ArrowLeft", { altKey: true })).toBe(false);
  });
});

describe("keys in a field", () => {
  const plain = { ctrlKey: false, metaKey: false };
  const needs = (tagName: string, type: string | undefined, key: string, more = {}) => fieldNeeds({ tagName, type }, { key, ...plain, ...more });
  const SHORTCUTS = ["Escape", "Delete", "2", "l", "?"];

  it("leaves a slider its own keys only", () => {
    for (const key of ["ArrowLeft", "ArrowUp", "Home", "End", "PageUp", "PageDown"]) expect(needs("INPUT", "range", key)).toBe(true);
    for (const key of SHORTCUTS) expect(needs("INPUT", "range", key)).toBe(false);
    expect(needs("INPUT", "range", "z", { ctrlKey: true })).toBe(false);
  });

  it("lets every shortcut through from a switch or a color", () => {
    for (const type of ["checkbox", "color"]) {
      for (const key of [...SHORTCUTS, "ArrowLeft"]) expect(needs("INPUT", type, key)).toBe(false);
      expect(needs("INPUT", type, "s", { metaKey: true })).toBe(false);
    }
  });

  it("keeps the letters that choose from a list", () => {
    for (const key of ["2", "l", "ArrowDown", "Delete"]) expect(needs("SELECT", undefined, key)).toBe(true);
    expect(needs("SELECT", undefined, "Escape")).toBe(false);
    expect(needs("SELECT", undefined, "z", { ctrlKey: true })).toBe(false);
  });

  it("keeps everything that is typed or edits text, but not Ctrl+S", () => {
    for (const [tagName, type] of [["INPUT", "text"], ["INPUT", "search"], ["INPUT", "number"], ["TEXTAREA", "textarea"], ["DIV", undefined]] as const) {
      for (const key of [...SHORTCUTS, "ArrowLeft", "Backspace"]) expect(needs(tagName, type, key)).toBe(true);
      expect(needs(tagName, type, "z", { ctrlKey: true })).toBe(true);
      expect(needs(tagName, type, "s", { ctrlKey: true })).toBe(false);
      expect(needs(tagName, type, "S", { metaKey: true })).toBe(false);
    }
  });
});
