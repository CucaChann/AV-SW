import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { startFromPlan } from "../model/fromPlan";
import { TEMPLATES } from "../model/templates";
import type { StudioDocument } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { forgetRoom, keepPicture, keepRoom, keptRoom, keptRooms, readRoom } from "./files";
import { RoomKeeper, sameWork } from "./keeper";

const build = (name: string): StudioDocument => ({ ...TEMPLATES[0].build(createCatalog(GENERIC_FAMILIES)), name });
/** The room as it comes back from a file. */
const fromFile = (room: StudioDocument) => readRoom(JSON.stringify(room));

const rename = ({ store }: RoomKeeper, name: string) => store.change((room) => ({ ...room, name }));
const switchUnits = ({ store }: RoomKeeper) => store.adjust((room) => ({ ...room, view: { ...room.view, units: "metric" } }));
const shown = (keeper: RoomKeeper) => keeper.store.document.name;
const kept = () => keptRooms().map(({ name }) => name).sort();

/** Another tab runs a copy of the program of its own and shares only what the browser keeps. */
let OtherTab: typeof RoomKeeper;
beforeAll(async () => {
  vi.resetModules();
  OtherTab = (await import("./keeper")).RoomKeeper;
});

const items = new Map<string, string>();
let space = Infinity;
const stops: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers();
  items.clear();
  space = Infinity;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    removeItem: (key: string) => void items.delete(key),
    setItem: (key: string, value: string) => {
      const others = [...items].reduce((sum, [name, text]) => sum + (name === key ? 0 : text.length), 0);
      if (others + value.length > space) throw new DOMException("full", "QuotaExceededError");
      items.set(key, value);
    },
  });
  vi.stubGlobal("window", Object.assign(new EventTarget(), { document: new EventTarget() }));
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pause = () => void vi.advanceTimersByTime(1000);
function open(room: StudioDocument, { file = false, Keeper = RoomKeeper } = {}) {
  const keeper = new Keeper(room, file);
  stops.push(keeper.start());
  return keeper;
}
/** The browser tells the other tabs that the list of rooms changed. */
const tellOtherTabs = () => void window.dispatchEvent(Object.assign(new Event("storage"), { key: "avsw-studio-rooms" }));
/** Whether the browser asks before it closes the page. */
const asksBeforeClosing = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

describe("the open room", () => {
  it("is kept shortly after an edit, but not while someone only looks at a starter room", () => {
    const keeper = open(build("Den"));
    switchUnits(keeper);
    pause();
    expect(kept()).toEqual([]);
    rename(keeper, "Library");
    expect(kept()).toEqual([]);
    pause();
    expect(kept()).toEqual(["Library"]);
    expect(asksBeforeClosing()).toBe(false);
  });

  it("is kept when the page is hidden or closed right after an edit", () => {
    const keeper = open(build("Den"));
    rename(keeper, "Library");
    window.document.dispatchEvent(new Event("visibilitychange"));
    expect(kept()).toEqual(["Library"]);
    rename(keeper, "Study");
    window.dispatchEvent(new Event("pagehide"));
    expect(kept()).toEqual(["Study"]);
  });

  it("keeps the last edit when another room opens", () => {
    const keeper = open(build("Den"));
    rename(keeper, "Renamed at the last moment");
    keeper.open(build("Kitchen"));
    expect(shown(keeper)).toBe("Kitchen");
    expect(kept()).toEqual(["Renamed at the last moment"]);
    pause();
    expect(kept()).toEqual(["Renamed at the last moment"]);
  });

  it("shows the last edit when the same room is opened again from the list", () => {
    const keeper = open(build("Den"));
    rename(keeper, "Library");
    pause();
    const { id } = keeper.store.document;
    const listed = keptRoom(id)!;
    rename(keeper, "Study");
    keeper.open(listed);
    expect(shown(keeper)).toBe("Study");
  });

  it("goes to the host after each change, also when another room opens", () => {
    const keeper = open(build("Den"));
    const heard: string[] = [];
    keeper.onChange = ({ name }) => void heard.push(name);
    pause();
    rename(keeper, "Library");
    pause();
    keeper.open(build("Kitchen"));
    pause();
    pause();
    expect(heard).toEqual(["Library", "Kitchen"]);
  });
});

describe("a home from a floor plan", () => {
  /** What the program does after "Build in 3D", over the room that was open or as the first one. */
  function built(keeper?: RoomKeeper) {
    const home = startFromPlan(HOUSES.flat, { name: "Lake house", height: 2.7 });
    keeper?.open(home);
    const now = keeper ?? open(home);
    now.keepNow();
    return now;
  }
  const changeTime = ({ store }: RoomKeeper) => store.adjust((room) => ({ ...room, view: { ...room.view, outdoors: { ...room.view.outdoors, time: 1200 } } }));

  it("is kept at once: the plan is work, also when nothing is changed after it", () => {
    const keeper = built();
    expect(kept()).toEqual(["Lake house"]);
    expect(asksBeforeClosing()).toBe(false);
    changeTime(keeper);
    window.dispatchEvent(new Event("pagehide"));
    expect(keptRoom(keeper.store.document.id)?.view.outdoors?.time).toBe(1200);
    keeper.open(build("Den"));
    pause();
    expect(kept()).toEqual(["Lake house"]);
  });

  it("is kept at once in place of a room that was open", () => {
    const keeper = open(build("Den"));
    rename(keeper, "Library");
    built(keeper);
    expect(shown(keeper)).toBe("Lake house");
    expect(kept()).toEqual(["Lake house", "Library"]);
  });

  it("isn't lost without a word where the browser can't keep it", async () => {
    space = 0;
    const keeper = built();
    expect(keeper.getState().trouble).toBe("unsaved");
    changeTime(keeper);
    pause();
    expect(asksBeforeClosing()).toBe(true);
    expect(keeper.unsaved()).toBe(true);
    vi.stubGlobal("studioSaveFile", async () => true);
    expect(await keeper.toFile()).toBe("lake-house.studio.json");
    expect(keeper.unsaved()).toBe(false);
    space = Infinity;
    changeTime(keeper);
    pause();
    expect(kept()).toEqual(["Lake house"]);
  });
});

describe("a room from a file", () => {
  /** A file with the first version, and a kept room that went on from there. */
  function olderFile() {
    const first = build("Version one");
    const file = fromFile(first);
    keepRoom({ ...first, name: "Version two" });
    pause();
    return file;
  }

  it("opens as a second room when the kept one is different", () => {
    const file = olderFile();
    const keeper = open(file, { file: true });
    expect(shown(keeper)).toBe("Version one");
    expect(keeper.getState().split).toEqual({ because: "file" });
    switchUnits(keeper);
    pause();
    expect(kept()).toEqual(["Version two"]);
    rename(keeper, "Version one, edited");
    pause();
    expect(kept()).toEqual(["Version one, edited", "Version two"]);
    expect(keptRoom(file.id)?.name).toBe("Version two");
  });

  it("opens as a second room while the newer one is open, and counts edits of the last second", () => {
    const file = olderFile();
    const keeper = open(keptRoom(file.id)!);
    rename(keeper, "Version three");
    keeper.open(file, true);
    expect(keeper.getState().split).toEqual({ because: "file" });
    pause();
    switchUnits(keeper);
    pause();
    expect(shown(keeper)).toBe("Version one");
    expect(kept()).toEqual(["Version three"]);
  });

  it("stays the same room when only the way it is shown differs", () => {
    const keeper = open(build("Den"));
    rename(keeper, "Library");
    pause();
    const room = keeper.store.document;
    const file = fromFile({ ...room, activeSceneId: room.scenes[1].id, view: { ...room.view, units: "metric", exposure: 1 }, ies: [{ id: "ies-1", name: "spare.ies", text: "not used" }] });
    keeper.open(file, true);
    expect(keeper.getState().split).toBeNull();
    rename(keeper, "Study");
    pause();
    expect(kept()).toEqual(["Study"]);
  });

  it("never replaces a kept room that this version of the program can't read", () => {
    const file = olderFile();
    items.set(`avsw-studio-room:${file.id}`, `{"version":2}`);
    const keeper = open(file, { file: true });
    rename(keeper, "Edited");
    pause();
    expect(items.get(`avsw-studio-room:${file.id}`)).toBe(`{"version":2}`);
    expect(kept()).toEqual(["Edited", "Version two"]);
  });
});

describe("one room in two tabs", () => {
  /** Both tabs opened the kept room; then this one renamed it. */
  function twoTabs() {
    const room = build("Den");
    keepRoom(room);
    pause();
    const here = open(keptRoom(room.id)!);
    const there = open(keptRoom(room.id)!, { Keeper: OtherTab });
    rename(here, "Den with more lights");
    pause();
    return { here, there, id: room.id };
  }

  it("doesn't go back to old work because the other tab only switched units", () => {
    const { here, there } = twoTabs();
    switchUnits(there);
    pause();
    expect(kept()).toEqual(["Den with more lights"]);
    expect(there.getState()).toEqual({ trouble: "changed-elsewhere", split: null });
    rename(here, "Den with even more lights");
    pause();
    expect(kept()).toEqual(["Den with even more lights"]);
    expect(here.getState()).toEqual({ trouble: null, split: null });
  });

  it("becomes two rooms when both tabs change it, and each tab goes on with its own", async () => {
    const { here, there, id } = twoTabs();
    rename(there, "Den in blue");
    pause();
    expect(kept()).toEqual(["Den in blue", "Den with more lights"]);
    expect(there.getState()).toEqual({ trouble: null, split: { because: "tab" } });
    const news = there.getState().split;

    rename(there, "Den in green");
    rename(here, "Den with fewer lights");
    pause();
    expect(kept()).toEqual(["Den in green", "Den with fewer lights"]);
    there.store.undo();
    there.store.undo();
    pause();
    expect(kept()).toEqual(["Den", "Den with fewer lights"]);
    expect(there.getState().split).toBe(news);

    // Its file belongs to the second room too.
    let saved = "";
    vi.stubGlobal("studioSaveFile", async (_name: string, data: Blob) => {
      saved = await data.text();
      return true;
    });
    expect(await there.toFile()).toBe("den.studio.json");
    expect(readRoom(saved).id).not.toBe(id);
    expect(keptRoom(readRoom(saved).id)?.name).toBe("Den");
  });

  it("says so as soon as the other tab changed it, and can show that version", () => {
    const { here, there } = twoTabs();
    tellOtherTabs();
    expect(there.getState().trouble).toBe("changed-elsewhere");
    expect(there.pictureId).toBeNull();
    expect(here.getState().trouble).toBeNull();
    expect(there.catchUp()).toBe(true);
    expect(shown(there)).toBe("Den with more lights");
    expect(there.getState().trouble).toBeNull();
    rename(there, "Den for good");
    pause();
    expect(kept()).toEqual(["Den for good"]);
  });

  it("doesn't mind what the other tab only looked at", () => {
    const { here, there } = twoTabs();
    tellOtherTabs();
    there.catchUp();
    switchUnits(here);
    pause();
    tellOtherTabs();
    expect(there.getState().trouble).toBeNull();
    rename(there, "Den for good");
    pause();
    expect(kept()).toEqual(["Den for good"]);
  });
});

describe("a browser that is full", () => {
  it("says so until the room is kept again, and asks before the page closes", () => {
    const keeper = open(build("Den"));
    rename(keeper, "Library");
    pause();
    const heard = vi.fn();
    keeper.subscribe(heard);
    space = 0;
    rename(keeper, "Study");
    expect(asksBeforeClosing()).toBe(true);
    pause();
    rename(keeper, "Music room");
    pause();
    expect(keeper.getState().trouble).toBe("unsaved");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(asksBeforeClosing()).toBe(true);
    space = Infinity;
    expect(asksBeforeClosing()).toBe(false);
    expect(keeper.getState().trouble).toBeNull();
    expect(kept()).toEqual(["Music room"]);
  });

  it("is content with a file until the next edit", async () => {
    vi.stubGlobal("studioSaveFile", vi.fn(async () => true).mockResolvedValueOnce(false));
    const keeper = open(build("Den"));
    space = 0;
    rename(keeper, "Library");
    pause();
    expect(await keeper.toFile()).toBeNull();
    expect(keeper.unsaved()).toBe(true);
    expect(await keeper.toFile()).toBe("library.studio.json");
    expect(keeper.getState().trouble).toBeNull();
    expect(asksBeforeClosing()).toBe(false);
    rename(keeper, "Study");
    pause();
    expect(keeper.getState().trouble).toBe("unsaved");
  });

  it("keeps the room by itself once another one is deleted", () => {
    const big = build("Old room");
    keepRoom(big);
    const keeper = open(build("Den"));
    space = [...items.values()].join("").length + 100;
    rename(keeper, "Library");
    pause();
    expect(keeper.getState().trouble).toBe("unsaved");
    forgetRoom(big.id);
    expect(keeper.getState().trouble).toBeNull();
    expect(kept()).toEqual(["Library"]);
  });
});

describe("the picture for the start screen", () => {
  it("belongs to a room once it is kept", () => {
    const keeper = open(build("Den"));
    expect(keeper.pictureId).toBeNull();
    rename(keeper, "Library");
    pause();
    keepPicture(keeper.pictureId!, "data:picture");
    expect(keptRooms()[0]).toMatchObject({ name: "Library", picture: "data:picture" });
    rename(keeper, "Study");
    pause();
    expect(kept()).toEqual(["Study"]);
  });
});

describe("comparing two copies of a room", () => {
  const room = build("Den");

  it("looks at the design only", () => {
    expect(sameWork(room, fromFile(room))).toBe(true);
    expect(sameWork(room, { ...room, id: "other", view: { ...room.view, whiteBalanceK: 4000 } })).toBe(true);
    expect(sameWork(room, { ...room, fixtures: room.fixtures.map((item) => ({ ...item, product: { ...item.product, iesId: undefined } })) })).toBe(true);
  });

  it("sees every change to the design", () => {
    expect(sameWork(room, { ...room, name: "Library" })).toBe(false);
    expect(sameWork(room, { ...room, zones: room.zones.slice(1) })).toBe(false);
    expect(sameWork(room, { ...room, fixtures: room.fixtures.map((item, i) => (i === 3 ? { ...item, tilt: item.tilt + 1 } : item)) })).toBe(false);
  });

  it("doesn't mind how the room is shown, but the height where light is judged is part of the design", () => {
    for (const key of Object.keys(room.view)) expect(sameWork(room, { ...room, view: { ...room.view, [key]: "changed" } }), key).toBe(key !== "workPlane");
  });
});
