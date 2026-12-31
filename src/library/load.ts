import type { Library } from "./schema";
import { validateLibrary, type RawLibraryFile } from "./validate";

const modules = import.meta.glob("/data/library/*.json", {
  eager: true,
  import: "default",
});

export function libraryFiles(): RawLibraryFile[] {
  return Object.entries(modules)
    .map(([path, data]) => ({ path: path.replace(/^\//, ""), data }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** The bundled library, validated. Callers should surface `issues`. */
export function loadLibrary() {
  return validateLibrary(libraryFiles());
}

let bundled: Library | null = null;

/** The bundled library, read and checked once. */
export function bundledLibrary(): Library {
  bundled ??= loadLibrary().library;
  return bundled;
}
