/**
 * Furniture shipped in public/studio/models. Sizes are width, height and depth in
 * metres; the manifest next to the files has the authors and sources.
 */
import type { Vec3 } from "../model/types";

export type FurnitureGroup = "Seating" | "Tables" | "Bedroom and storage" | "Plants and objects" | "Art";

export type FurnitureModel = {
  id: string;
  name: string;
  group: FurnitureGroup;
  /** What it stands or hangs on; `surface` pieces go on tables and shelves. */
  mount: "floor" | "surface" | "wall";
  size: Vec3;
};

export const FURNITURE: readonly FurnitureModel[] = [
  { id: "sofa-boucle-modular", name: "Bouclé three-seat sofa", group: "Seating", mount: "floor", size: [2.6, 0.843, 0.975] },
  { id: "sofa-oak-leather", name: "Oak and leather three-seat sofa", group: "Seating", mount: "floor", size: [2.112, 0.767, 0.894] },
  { id: "sofa-tufted-leather", name: "Tufted leather two-seat sofa", group: "Seating", mount: "floor", size: [1.807, 0.709, 0.818] },
  { id: "armchair-boucle-barrel", name: "Bouclé barrel armchair", group: "Seating", mount: "floor", size: [0.811, 0.7, 0.806] },
  { id: "armchair-oak-leather", name: "Oak and leather armchair", group: "Seating", mount: "floor", size: [0.738, 0.869, 0.878] },
  { id: "lounge-chair-midcentury", name: "Mid-century lounge chair", group: "Seating", mount: "floor", size: [1.009, 1.169, 1.19] },
  { id: "dining-chair-barrel", name: "Linen barrel dining chair", group: "Seating", mount: "floor", size: [0.54, 0.8, 0.574] },
  { id: "dining-chair-tufted", name: "Tufted leather dining chair", group: "Seating", mount: "floor", size: [0.434, 0.973, 0.576] },
  { id: "bar-stool-barrel", name: "Bouclé bar stool", group: "Seating", mount: "floor", size: [0.472, 0.95, 0.5] },
  { id: "ottoman-leather", name: "Leather ottoman", group: "Seating", mount: "floor", size: [0.743, 0.456, 0.547] },
  { id: "coffee-table-marble-round", name: "Round marble coffee table", group: "Tables", mount: "floor", size: [1.301, 0.491, 1.301] },
  { id: "coffee-table-stone-oak", name: "Stone and oak coffee table", group: "Tables", mount: "floor", size: [1.202, 0.39, 0.6] },
  { id: "side-table-marble-round", name: "Round marble side table", group: "Tables", mount: "floor", size: [0.484, 0.539, 0.484] },
  { id: "dining-table-marble-round", name: "Round marble dining table", group: "Tables", mount: "floor", size: [1.4, 0.742, 1.4] },
  { id: "dining-table-stone-oak", name: "Stone and oak dining table", group: "Tables", mount: "floor", size: [2.235, 0.745, 1.032] },
  { id: "bed-upholstered", name: "Upholstered bed", group: "Bedroom and storage", mount: "floor", size: [1.988, 1.13, 2.195] },
  { id: "nightstand-walnut", name: "Walnut nightstand", group: "Bedroom and storage", mount: "floor", size: [0.539, 0.519, 0.46] },
  { id: "sideboard-slatted-walnut", name: "Slatted walnut sideboard", group: "Bedroom and storage", mount: "floor", size: [2.44, 0.68, 0.52] },
  { id: "shelving-steel-walnut", name: "Steel and walnut shelving", group: "Bedroom and storage", mount: "floor", size: [2.351, 2.312, 0.721] },
  { id: "plant-pachira-tree", name: "Pachira tree", group: "Plants and objects", mount: "floor", size: [0.928, 2.204, 0.877] },
  { id: "plant-caladium", name: "Caladium in a pot", group: "Plants and objects", mount: "floor", size: [0.701, 0.841, 0.657] },
  { id: "plant-succulent", name: "Succulent", group: "Plants and objects", mount: "surface", size: [0.168, 0.267, 0.185] },
  { id: "vase-bottle-white", name: "White bottle vase", group: "Plants and objects", mount: "surface", size: [0.203, 0.4, 0.203] },
  { id: "vase-handle-matte", name: "White vase with handle", group: "Plants and objects", mount: "surface", size: [0.181, 0.342, 0.181] },
  { id: "vase-tall-square", name: "Tall black vase", group: "Plants and objects", mount: "surface", size: [0.112, 0.414, 0.112] },
  { id: "bowl-burl-walnut", name: "Burl wood bowl", group: "Plants and objects", mount: "surface", size: [0.288, 0.161, 0.274] },
  { id: "throw-pillows", name: "Throw pillows", group: "Plants and objects", mount: "surface", size: [0.94, 0.45, 0.452] },
  { id: "books-stack", name: "Stack of books", group: "Plants and objects", mount: "surface", size: [0.27, 0.096, 0.335] },
  { id: "books-row", name: "Row of books", group: "Plants and objects", mount: "surface", size: [0.28, 0.272, 0.204] },
  { id: "bust-marble", name: "Marble bust", group: "Art", mount: "surface", size: [0.272, 0.515, 0.3] },
  { id: "sculpture-horse-bronze", name: "Bronze horse head", group: "Art", mount: "surface", size: [0.215, 0.419, 0.334] },
  { id: "sculpture-whale-bronze", name: "Bronze whale sculpture", group: "Art", mount: "floor", size: [0.932, 1.073, 1.366] },
  { id: "painting-gilt-landscape", name: "Landscape in a gilt frame", group: "Art", mount: "wall", size: [0.603, 0.464, 0.02] },
  { id: "art-abstract-framed", name: "Framed abstract print", group: "Art", mount: "wall", size: [0.95, 1.346, 0.025] },
];

const BY_ID = new Map(FURNITURE.map((item) => [item.id, item]));

export const getFurniture = (id: string | undefined) => (id === undefined ? undefined : BY_ID.get(id));
