/** Opening, saving and remembering rooms: native dialogs in the desktop app, downloads in the browser. */
import { isTauri } from "@tauri-apps/api/core";
import { pruneIes } from "../model/operations";
import { parseStudioDocument } from "../model/schema";
import type { StudioDocument } from "../model/types";
import { IesError, parseIes } from "../photometry/ies";

export type SaveFile = (name: string, data: Blob) => Promise<boolean>;

/** A page that embeds the studio can take over saving, for example where downloads are blocked. */
type Host = { studioSaveFile?: SaveFile };

/** Saves a file where the user chooses; false when they cancel. */
export const saveFile: SaveFile = async (name, data) => {
  const custom = (globalThis as Host).studioSaveFile;
  if (custom) return custom(name, data);

  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const extension = name.split(".").pop() ?? "";
    const path = await save({ defaultPath: name, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
    if (!path) return false;
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    await writeFile(path, new Uint8Array(await data.arrayBuffer()));
    return true;
  }

  const url = URL.createObjectURL(data);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
};

export type TextFile = { name: string; text: string };

/** Asks for one or more text files; empty when the user cancels. */
export function pickTextFiles(accept: string, multiple = false): Promise<TextFile[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener("cancel", () => resolve([]));
    input.addEventListener("change", () => resolve(readTextFiles([...(input.files ?? [])])));
    input.click();
  });
}

export const readTextFiles = (files: File[]): Promise<TextFile[]> =>
  Promise.all(files.map(async (file) => ({ name: file.name, text: await file.text() })));

/** Longest IES file, in characters. The browser keeps about five million for all rooms together. */
const IES_LENGTH = 2_000_000;

/** Why an IES file can't be used, in words; empty when it can. */
export function iesProblem(file: TextFile): string {
  if (file.text.length > IES_LENGTH) return `${file.name} is too large. IES files can be up to 2 MB.`;
  try {
    parseIes(file.text);
    return "";
  } catch (error) {
    return error instanceof IesError ? `${file.name}: ${error.message}` : `${file.name} isn't an IES file`;
  }
}

export const ROOM_EXTENSION = ".studio.json";

/** "Great room" -> "great-room". */
export const slug = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "room";

export const roomFile = (room: StudioDocument) => ({
  name: `${slug(room.name)}${ROOM_EXTENSION}`,
  data: new Blob([`${JSON.stringify(pruneIes(room), null, 1)}\n`], { type: "application/json" }),
});

/** Throws StudioFileError with a readable message when the file isn't a room. */
export function readRoom(text: string): StudioDocument {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return parseStudioDocument(data);
}

/** What the start screen lists for a room kept in this browser. */
export type KeptRoom = { id: string; name: string; savedAt: number; /** Small picture as a data address. */ picture?: string };

const LIST_KEY = "avsw-studio-rooms";
const roomKey = (id: string) => `avsw-studio-room:${id}`;

const watchers = new Set<() => void>();

/** Calls `listener` when the kept rooms or their pictures change, here or in another tab; returns a function that stops it. */
export function watchRooms(listener: () => void) {
  // The browser sends this event to the other tabs only; without a key, everything was cleared.
  const elsewhere = ({ key }: StorageEvent) => {
    if (key === LIST_KEY || key === null) listener();
  };
  watchers.add(listener);
  globalThis.window?.addEventListener("storage", elsewhere);
  return () => {
    watchers.delete(listener);
    globalThis.window?.removeEventListener("storage", elsewhere);
  };
}

function writeList(list: KeptRoom[]) {
  localStorage.setItem(LIST_KEY, JSON.stringify(list));
  for (const listener of watchers) listener();
}

/** Rooms kept in this browser, latest first. */
export function keptRooms(): KeptRoom[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(LIST_KEY) ?? "[]");
    if (!Array.isArray(list)) return [];
    return (list as Partial<KeptRoom>[])
      .filter((item): item is KeptRoom => typeof item?.id === "string" && typeof item.name === "string" && typeof item.savedAt === "number")
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export function keptRoom(id: string): StudioDocument | null {
  try {
    const text = localStorage.getItem(roomKey(id));
    return text ? readRoom(text) : null;
  } catch {
    return null;
  }
}

/** False when the browser is full or blocks storage; the user then has to save a file. */
export function keepRoom(room: StudioDocument): boolean {
  const list = keptRooms();
  const picture = list.find((item) => item.id === room.id)?.picture;
  try {
    localStorage.setItem(roomKey(room.id), JSON.stringify(pruneIes(room)));
    writeList([{ id: room.id, name: room.name, savedAt: Date.now(), picture }, ...list.filter((item) => item.id !== room.id)]);
    return true;
  } catch {
    // A room without a place in the list would only take up the space that is short.
    if (!list.some((item) => item.id === room.id)) forgetRoom(room.id);
    return false;
  }
}

/** Adds the picture the start screen shows to a room that is already kept. */
export function keepPicture(id: string, picture: string) {
  try {
    writeList(keptRooms().map((item) => (item.id === id ? { ...item, picture } : item)));
  } catch {
    // The room itself is safe; it only looks plainer in the list.
  }
}

export function forgetRoom(id: string) {
  try {
    localStorage.removeItem(roomKey(id));
    writeList(keptRooms().filter((item) => item.id !== id));
  } catch {
    // Nothing is stored where storage is blocked.
  }
}
