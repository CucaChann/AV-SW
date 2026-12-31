import { bundledLibrary } from "../../library/load";
import { libraryLights } from "./fromLibrary";
import { GENERIC_FAMILIES } from "./generic";
import { createCatalog, type Catalog } from "./types";

let catalog: Catalog | null = null;

/** Every light the studio offers: products from the library, then generic ones for sketching. */
export function studioCatalog(): Catalog {
  catalog ??= createCatalog([...libraryLights(bundledLibrary()), ...GENERIC_FAMILIES]);
  return catalog;
}
