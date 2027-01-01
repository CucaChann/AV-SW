/**
 * Keeps the open room in this browser after each edit. A kept room is only ever
 * replaced by later work on that same copy: what a file or another tab did
 * differently gets a place of its own.
 */
import { newId, pruneIes } from "../model/operations";
import { StudioStore } from "../model/store";
import type { StudioDocument } from "../model/types";
import { keepRoom, keptRoom, keptRooms, roomFile, saveFile, watchRooms } from "./files";

export type KeeperState = {
  /**
   * "unsaved": the browser can't keep the room, so it is nowhere but on this page.
   * "changed-elsewhere": another tab kept other work, and nothing was changed here since.
   */
  trouble: "unsaved" | "changed-elsewhere" | null;
  /** The open room became a second one, because the kept one is different. A new object each time. */
  split: { because: "file" | "tab" } | null;
};

const SAVE_DELAY = 900;

export class RoomKeeper {
  readonly store: StudioStore;
  /** For a host that keeps the room in its own file. */
  onChange?: (room: StudioDocument) => void;

  /** Where the room is kept. Not the document's own id once another tab's work has taken that one. */
  private id: string;
  /** The document as it was last opened or kept; null for work that is nowhere yet. */
  private kept: StudioDocument | null;
  /** When the kept copy that this tab knows was written. */
  private seen: number | undefined;
  /** The document as it was last saved to a file. */
  private filed: StudioDocument | null = null;
  /** The document as the host knows it. */
  private told: StudioDocument;
  private keeping = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private state: KeeperState;
  private listeners = new Set<() => void>();

  /** `fromFile`: the room comes from outside this browser and may be older or newer than the kept one. */
  constructor(room: StudioDocument, fromFile = false) {
    const next = arrive(room, fromFile);
    this.store = new StudioStore(next.room);
    this.id = next.room.id;
    this.kept = next.room;
    this.told = next.room;
    this.seen = next.seen;
    this.state = { trouble: null, split: next.split };
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly getState = () => this.state;

  private set(trouble: KeeperState["trouble"], split = this.state.split) {
    if (trouble === this.state.trouble && split === this.state.split) return;
    this.state = { trouble, split };
    for (const listener of this.listeners) listener();
  }

  /** Follows edits, other tabs and the page itself, until the returned function is called. */
  start() {
    const forget = this.store.subscribe(() => {
      if (this.store.document === this.kept && this.kept === this.told) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(this.save, SAVE_DELAY);
    });
    const unwatch = watchRooms(this.save);
    const closing = (event: BeforeUnloadEvent) => {
      if (!this.unsaved()) return;
      event.preventDefault();
      // Older browsers only ask when this is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", closing);
    window.addEventListener("pagehide", this.save);
    window.document.addEventListener("visibilitychange", this.save);
    return () => {
      this.save();
      forget();
      unwatch();
      window.removeEventListener("beforeunload", closing);
      window.removeEventListener("pagehide", this.save);
      window.document.removeEventListener("visibilitychange", this.save);
    };
  }

  /** Keeps the open room before anything is changed in it. A starter room can be had again, a home from a floor plan is work. */
  keepNow() {
    this.kept = null;
    this.save();
  }

  /** Keeps what changed since the last time, and notices what another tab did meanwhile. */
  readonly save = () => {
    // Keeping a room tells everyone who watches the list, this keeper too.
    if (this.keeping) return;
    clearTimeout(this.timer);
    const { document, canUndo } = this.store.getState();
    if (document !== this.told) {
      this.told = document;
      this.onChange?.(document);
    }
    const entry = listed(this.id);
    let id = this.id;
    if (entry && entry.savedAt !== this.seen) {
      const other = keptRoom(id);
      if (other && sameWork(other, document)) this.seen = entry.savedAt;
      else if (this.kept && sameWork(this.kept, document)) return this.set("changed-elsewhere");
      else id = newId("room");
    }
    // A starter room someone only looked at isn't theirs yet.
    if (document === this.kept || (this.kept && !canUndo && !entry)) return this.set(null);
    this.keeping = true;
    const done = keepRoom({ ...document, id });
    this.keeping = false;
    if (!done) return this.set(document === this.filed ? null : "unsaved");
    const split = id === this.id ? this.state.split : ({ because: "tab" } as const);
    this.id = id;
    this.kept = document;
    this.seen = listed(id)?.savedAt;
    this.set(null, split);
  };

  /** True when the open room has work that is neither kept here nor saved to a file. */
  unsaved() {
    this.save();
    return this.state.trouble === "unsaved";
  }

  /** Opens another room in place of this one, once the last edits to this one are kept. */
  open(room: StudioDocument, fromFile = false) {
    this.save();
    const next = arrive(room, fromFile);
    this.id = next.room.id;
    this.kept = next.room;
    this.seen = next.seen;
    this.filed = null;
    this.set(null, next.split);
    this.store.open(next.room);
  }

  /** Opens what another tab kept of this room; false when it can't be read. */
  catchUp() {
    const room = keptRoom(this.id);
    if (room) this.open(room);
    return room !== null;
  }

  /** Saves the room where the person chooses. Gives the file's name, or null when they cancel. */
  async toFile() {
    const { document } = this.store;
    const { name, data } = roomFile({ ...document, id: this.id });
    if (!(await saveFile(name, data))) return null;
    this.filed = document;
    if (this.state.trouble === "unsaved") this.save();
    return name;
  }

  /** Id of the kept room that shows what is open here; null when there is none, so a picture would be of the wrong room. */
  get pictureId() {
    const entry = listed(this.id);
    return entry && entry.savedAt === this.seen ? this.id : null;
  }
}

const listed = (id: string) => keptRooms().find((room) => room.id === id);

/** How a room opens: from a file it gets a new id when this browser keeps different work under the one it has. */
function arrive(room: StudioDocument, fromFile: boolean): { room: StudioDocument; seen?: number; split: KeeperState["split"] } {
  const entry = listed(room.id);
  if (!entry) return { room, split: null };
  const kept = keptRoom(room.id);
  // The list's copy may have been read just before the last edits to it were kept.
  if (!fromFile) return { room: kept ?? room, seen: entry.savedAt, split: null };
  if (kept && sameWork(kept, room)) return { room, seen: entry.savedAt, split: null };
  return { room: { ...room, id: newId("room") }, split: { because: "file" } };
}

/** Whether two copies hold the same design, whatever their ids and however they are shown. */
export const sameWork = (a: StudioDocument, b: StudioDocument) => a === b || same(design(a), design(b));

/** Of the view, only the height where light is judged is part of the design. */
const design = (room: StudioDocument) => ({ ...pruneIes(room), id: "", activeSceneId: "", view: room.view.workPlane });

/** Compares plain data. A field that is undefined counts as missing, as it would be in a file. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a, b] as Array<Record<string, unknown>>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => same(left[key], right[key]));
}
