/** Opening, saving and remembering rooms: native dialogs in the desktop app, downloads in the browser. */
import { isTauri } from "@tauri-apps/api/core";
import { parseStudioDocument } from "../model/schema";
import type { StudioDocument } from "../model/types";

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
  data: new Blob([`${JSON.stringify(room, null, 1)}\n`], { type: "application/json" }),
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

const AUTOSAVE_KEY = "avsw-studio-room";

/** The room that was open last time in this browser, if it can still be read. */
export function lastRoom(): StudioDocument | null {
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    return text ? readRoom(text) : null;
  } catch {
    return null;
  }
}

/** False when the browser has no room left or blocks storage; the user then has to save a file. */
export function rememberRoom(room: StudioDocument): boolean {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(room));
    return true;
  } catch {
    return false;
  }
}
