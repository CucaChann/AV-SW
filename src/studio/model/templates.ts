/** Starter rooms. Everything in them can be changed, moved or removed. */
import type { Catalog } from "../catalog/types";
import { Draft } from "./draft";
import type { Room, StudioDocument } from "./types";
import { feet, inches } from "./units";

export type Template = {
  id: string;
  name: string;
  description: string;
  build(catalog: Catalog): StudioDocument;
};

const room = (width: number, depth: number, height: number, change: Partial<Room> = {}): Room => ({
  width,
  depth,
  height,
  ceiling: { type: "flat" },
  finishes: {
    floor: "oak-wide-plank",
    ceiling: "paint-white",
    north: "paint-warm-white",
    east: "paint-warm-white",
    south: "paint-warm-white",
    west: "paint-warm-white",
  },
  baseboard: true,
  ...change,
});

/** Minutes after midnight. */
const clock = (hour: number, minute = 0) => hour * 60 + minute;

function greatRoom(catalog: Catalog) {
  const d = new Draft(
    "Great room",
    room(8.6, 6.8, 2.95, {
      ceiling: { type: "tray", border: 1.05, rise: 0.3, trough: 0.15, lip: 0.075 },
      finishes: {
        floor: "oak-wide-plank",
        ceiling: "paint-white",
        north: "plaster-smooth",
        east: "plaster-smooth",
        south: "plaster-smooth",
        west: "plaster-smooth",
      },
    }),
    catalog,
    2700,
    { recessed: "Ketra", linear: "QTL" },
  );
  d.zone("Cove").zone("Downlights").zone("Accents").zone("Shelves").zone("Drapery").zone("Low glow").zone("Lamps").zone("Fire", "switched");

  d.onWall("fireplace", "Fireplace", "north", 0, { id: "fireplace", params: { width: 2.5, height: 4.5, depth: 0.42, openingWidth: 1.5, hearth: 0.34 }, finishes: { surround: "travertine", hearth: "travertine" } });
  d.onWall("bookcase", "Bookcase, left", "north", -2.78, { id: "shelves-left", params: { width: 2.95, height: 2.6, depth: 0.34, bays: 3, shelves: 4, base: 0.56 }, finishes: { body: "oak-smoked", back: "oak-smoked" } });
  d.onWall("bookcase", "Bookcase, right", "north", 2.78, { id: "shelves-right", params: { width: 2.95, height: 2.6, depth: 0.34, bays: 3, shelves: 4, base: 0.56 }, finishes: { body: "oak-smoked", back: "oak-smoked" } });
  d.onWall("art", "Art over the fireplace", "north", 0, { elevation: 1.32, params: { width: 1.45, height: 1.1, offset: 0.42 }, finishes: { art: "art-horizon", frame: "metal-bronze" } });
  d.onWall("window", "Window", "east", 0, { elevation: 0.06, params: { width: 4.4, height: 2.62, columns: 4, rows: 1 } });
  d.onWall("drapery", "Drapery, left", "east", -2.55, { id: "drape-left", params: { width: 0.86, height: 4 } });
  d.onWall("drapery", "Drapery, right", "east", 2.55, { id: "drape-right", params: { width: 0.86, height: 4 } });
  d.againstWall("sideboard-slatted-walnut", "Sideboard", "west", 0.1, 0.28);
  d.onWall("art", "Art over the sideboard", "west", 0.1, { elevation: 1.12, params: { width: 1.9, height: 1.3 }, finishes: { art: "art-arcs", frame: "oak-veneer" } });

  d.onFloor("rug", "Rug", 0, 0.35, { params: { width: 4.6, depth: 3.5 }, finishes: { pile: "carpet-wool" } });
  d.model("sofa-boucle-modular", "Sofa, left", -1.72, 0.4, { rotation: 90 });
  d.model("sofa-boucle-modular", "Sofa, right", 1.72, 0.4, { rotation: -90 });
  d.model("coffee-table-marble-round", "Coffee table", 0, 0.4);
  d.model("tray-candle", "Tray", 0.22, 0.2, { elevation: 0.491 });
  d.model("book-open", "Open book", -0.18, 0.62, { elevation: 0.491, rotation: 18 });
  d.model("side-table-marble-round", "Side table", -1.85, -1.18);
  d.model("clock-table", "Clock", -1.76, -1.11, { elevation: 0.539, rotation: 35 });
  d.model("pouf-boucle", "Pouf", 0.85, -1.05);
  d.model("throw-folded", "Throw", 0.85, -1.05, { elevation: 0.38, rotation: 12 });
  d.model("basket-throws", "Basket", 1.56, -2.73, { rotation: 20 });
  d.model("lounge-chair-midcentury", "Lounge chair", 3.1, -1.85, { rotation: -52 });
  d.model("plant-pachira-tree", "Tree", 3.55, 2.75);
  d.model("vase-bottle-white", "Vase", -4.02, -0.75, { elevation: 0.68 });
  d.model("bust-marble", "Bust", -4.02, 0.75, { elevation: 0.68, rotation: 90 });
  d.model("candlesticks-brass", "Candlesticks", -4, -0.47, { elevation: 0.68, rotation: 35 });
  d.model("picture-frames", "Picture frames", -4.03, 0.36, { elevation: 0.68, rotation: 90 });

  d.onWall("door", "Door", "west", -2.7);
  d.device("keypad", "Keypad", "west", -1.9, { middle: inches(48), finishes: { plate: "metal-bronze" } });
  d.device("thermostat", "Thermostat", "west", -1.9, { middle: inches(60) });
  for (const along of [-1.9, 2.2]) d.device("outlet", "Outlet", "west", along);
  d.device("air-return", "Return air", "south", 3.2, { params: { width: inches(24) } });
  for (const x of [-2.58, 2.58]) for (const z of [-0.76, 1.55]) d.onCeiling("speaker-ceiling", "Speaker", x, z);
  for (const x of [-1.73, 1.73]) d.onCeiling("sprinkler", "Sprinkler", x, 0.41);
  d.onCeiling("smoke-detector", "Smoke detector", -0.86, 0.41);
  d.onCeiling("access-point", "Access point", 0.86, 1.55);
  for (const x of [-2.77, 2.77]) d.onCeiling("air-diffuser", "Diffuser", x, -2.78, { params: { length: feet(6) } });

  d.linear("cove", "Cove", { kinds: ["cove"], owner: "room" });
  for (const x of [-1.72, 0, 1.72]) for (const z of [-0.75, 1.55]) d.ceiling("downlight", "Downlights", x, z);
  for (const x of [-0.42, 0.42]) d.ceiling("accent", "Accents", x, -1.84, { at: [x * 0.7, 1.85, -2.96], beamDeg: 24 });
  for (const z of [-0.65, 0.45]) d.ceiling("accent", "Accents", -3.3, z, { at: [-4.26, 1.7, z * 0.55 - 0.05], beamDeg: 36 });
  d.ceiling("accent", "Accents", 0, 0.4, { beamDeg: 15, lumens: 600 });
  d.linear("shelf", "Shelves", { owner: "shelves-left", kinds: ["shelf"] });
  d.linear("shelf", "Shelves", { owner: "shelves-right", kinds: ["shelf"] });
  d.linear("toe", "Low glow", { keys: ["toe", "hearth"] });
  d.linear("flame", "Fire", { owner: "fireplace", keys: ["burner"] });
  d.linear("grazer", "Drapery", { kinds: ["drapery"] }, { lumens: 220, watts: 3.2 });
  d.lamp("table-lamp", "Lamps", -1.85, 0.54, -1.18);
  d.lamp("floor-lamp", "Lamps", 3.75, 0, -1.05);

  d.rightFaces(235);
  d.scene("Evening", { Cove: 0.4, Downlights: 0.18, Accents: 0.75, Shelves: 0.6, Drapery: 0.6, "Low glow": 0.7, Lamps: 0.7, Fire: 1 }, 2500);
  d.scene("Entertain", { Cove: 0.8, Downlights: 0.5, Accents: 1, Shelves: 0.85, Drapery: 0.8, "Low glow": 0.8, Lamps: 0.8, Fire: 1 }, 2700);
  d.scene("Movie", { Cove: 0.05, Shelves: 0.12, "Low glow": 0.5, Lamps: 0.15, Fire: 0.7 }, 2200);
  d.scene("Bright", { Cove: 1, Downlights: 1, Accents: 1, Shelves: 1, Drapery: 1, "Low glow": 1, Lamps: 1 }, 3000);
  d.scene("Late night", { "Low glow": 0.25 }, 2000, { time: clock(2, 30), moon: true });
  d.scene("Afternoon", { Accents: 0.6, Shelves: 0.7 }, 3000, { time: clock(17) });
  d.view("From the entry", [-0.9, 1.5, 3.25], [0.35, 1.28, -3.4], 58);
  d.view("Bookcase", [0.6, 1.45, 0.5], [2.9, 1.35, -3.4], 44);
  d.view("Art wall", [1.6, 1.5, 1.9], [-4.3, 1.45, -0.3], 48);
  d.view("From above", [5.6, 6.4, 7.6], [0, 0.6, -0.4], 36);
  return d.build();
}

function kitchen(catalog: Catalog) {
  const d = new Draft("Kitchen and dining", room(9, 5.8, 2.85, { finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-warm-white", east: "paint-warm-white", south: "paint-warm-white", west: "paint-warm-white" } }), catalog, 3000, { recessed: "Rania", linear: "QTL" });
  d.zone("Downlights").zone("Pendants").zone("Under cabinets").zone("Above cabinets").zone("Toe-kicks").zone("Dining").zone("Art");
  d.onWall("kitchen", "Kitchen wall", "north", -1.35, { id: "kitchen", params: { width: 5.4, uppers: 1, upperHeight: 1.02, appliances: 3 }, finishes: { cabinet: "oak-veneer", counter: "marble-white", splash: "marble-white", metal: "metal-brass" } });
  d.onFloor("island", "Island", -1.35, -0.35, { id: "island", rotation: 180, params: { width: 3.1, depth: 1.15 }, finishes: { cabinet: "walnut-veneer", counter: "marble-white" } });
  for (const x of [-2.25, -1.35, -0.45]) d.model("bar-stool-barrel", "Bar stool", x, 0.46, { rotation: 180 });
  d.onWall("window", "Window", "east", 0, { elevation: 0.1, params: { width: 3.4, height: 2.5, columns: 3 } });
  d.onWall("drapery", "Drapery, left", "east", -2.05, { params: { width: 0.75, height: 4 } });
  d.onWall("drapery", "Drapery, right", "east", 2.05, { params: { width: 0.75, height: 4 } });
  d.model("dining-table-marble-round", "Dining table", 2.75, 0.35);
  for (const angle of [40, 130, 220, 310]) {
    const a = (angle * Math.PI) / 180;
    d.model("dining-chair-barrel", "Dining chair", 2.75 + Math.sin(a) * 0.92, 0.35 + Math.cos(a) * 0.92, { rotation: angle + 180 });
  }
  d.model("vase-branches", "Vase with branches", 2.7, 0.26, { elevation: 0.742, rotation: 20, params: { scale: 0.9 } });
  d.model("stand-pomegranates", "Pomegranates", 2.98, 0.56, { elevation: 0.742 });
  d.model("tea-set", "Tea tray", -2.25, -0.11, { elevation: 0.92 });
  d.onWall("art", "Art", "north", 3, { elevation: 0.95, params: { width: 1.5, height: 1.5 }, finishes: { art: "art-field", frame: "metal-black" } });
  d.model("plant-pachira-tree", "Tree", 3.75, -2.3, { params: { scale: 0.92 } });

  // The kitchen brings the outlets over its counter along.
  d.onWall("door", "Pantry door", "west", -0.4, { params: { hinges: 1 } });
  d.device("thermostat", "Thermostat", "north", 1.8, { middle: inches(60) });
  d.device("keypad", "Keypad", "north", 1.8, { middle: inches(48) });
  d.device("outlet", "Outlet", "north", 1.8);
  d.device("touch-screen", "Touch screen", "south", 1.2, { middle: inches(54) });
  for (const [x, z] of [[-2.275, 1.75], [-0.42, 1.75], [1.8, -1.55]]) d.onCeiling("speaker-ceiling", "Speaker", x, z);
  for (const [x, z] of [[-1.35, 0.7], [2.75, -0.9]]) d.onCeiling("sprinkler", "Sprinkler", x, z);
  d.onCeiling("smoke-detector", "Smoke detector", 0.9, 0.4);
  d.onCeiling("access-point", "Access point", 1.62, 1.75);
  d.onCeiling("air-diffuser", "Diffuser at the window", 3.95, 0, { rotation: 90, params: { length: feet(8) } });
  d.onCeiling("air-diffuser", "Diffuser", -1.35, -2.25, { params: { length: feet(10) } });

  for (const x of [-3.6, -2.5, -1.35, -0.2, 0.9]) d.ceiling("downlight", "Downlights", x, -1.55);
  for (const x of [-3.2, -1.35, 0.5, 2.75]) d.ceiling("downlight", "Downlights", x, 1.75);
  for (const x of [-2.25, -1.35, -0.45]) d.ceiling("pendant", "Pendants", x, -0.35, { drop: 1.0 });
  d.linear("undercabinet", "Under cabinets", { owner: "kitchen", keys: ["under-cabinet"] });
  d.linear("cove", "Above cabinets", { owner: "kitchen", keys: ["above-cabinet"] });
  d.linear("toe", "Toe-kicks", { owner: "kitchen", keys: ["toe"] });
  d.linear("toe", "Toe-kicks", { owner: "island", keys: ["toe-front", "toe-back"] });
  d.ceiling("globe", "Dining", 2.45, 0.2, { drop: 1.05 });
  d.ceiling("globe", "Dining", 2.95, 0.15, { drop: 0.85 });
  d.ceiling("globe", "Dining", 2.75, 0.6, { drop: 1.2 });
  for (const x of [2.7, 3.3]) d.ceiling("accent", "Art", x, -1.92, { at: [x, 1.65, -2.86], beamDeg: 30 });

  d.rightFaces(100);
  d.scene("Cooking", { Downlights: 0.8, Pendants: 0.8, "Under cabinets": 1, "Above cabinets": 0.7, "Toe-kicks": 0.6, Dining: 0.5, Art: 0.8 }, 3000);
  d.scene("Dinner", { Downlights: 0.08, Pendants: 0.3, "Under cabinets": 0.3, "Above cabinets": 0.25, "Toe-kicks": 0.7, Dining: 0.8, Art: 0.9 }, 2400);
  d.scene("Bright", { Downlights: 1, Pendants: 1, "Under cabinets": 1, "Above cabinets": 1, "Toe-kicks": 1, Dining: 1, Art: 1 }, 3500);
  d.scene("Late night", { "Toe-kicks": 0.35, "Under cabinets": 0.06 }, 2000, { time: clock(23) });
  d.scene("Breakfast", { Pendants: 0.35, "Under cabinets": 0.6, Art: 0.6 }, 3500, { time: clock(8, 30) });
  d.view("From the family room", [0.35, 1.5, 2.75], [-1.05, 1.15, -2.9], 60);
  d.view("Counter", [0.9, 1.5, 0.9], [-1.9, 1.1, -2.9], 46);
  d.view("Dining", [-0.4, 1.45, 2.4], [3.4, 1.05, -1.2], 50);
  d.view("From above", [4.8, 6.2, 7.2], [0, 0.5, -0.5], 38);
  return d.build();
}

function primaryBath(catalog: Catalog) {
  const d = new Draft(
    "Primary bath",
    room(5.2, 4.2, 2.75, {
      baseboard: false,
      finishes: { floor: "travertine-tile", ceiling: "paint-white", north: "plaster-limewash", east: "plaster-limewash", south: "plaster-limewash", west: "tile-zellige" },
    }),
    catalog,
    3000,
    { recessed: "Lucifer Lighting", linear: "QTL" },
  );
  d.zone("Vanity").zone("Mirror halo").zone("Downlights").zone("Shower").zone("Low glow");
  d.onWall("vanity", "Vanity", "north", 0.45, { id: "vanity", params: { width: 2.1, basins: 2, mirrorWidth: 1.9, mirrorHeight: 1.15 }, finishes: { cabinet: "walnut-veneer", counter: "travertine", metal: "metal-brass" } });
  d.onWall("window", "Window", "east", 0.55, { elevation: 0.75, params: { width: 1.8, height: 1.75, columns: 2 } });
  d.onFloor("tub", "Tub", 1.72, 0.62, { rotation: -90, params: { width: 1.7, depth: 0.82 } });
  d.model("ottoman-leather", "Stool", 0.55, 1.25, { rotation: 25, params: { scale: 0.62 } });
  d.model("tray-candle", "Tray", 0.559, 1.245, { elevation: 0.279, rotation: 25 });
  d.onFloor("bath-mat", "Bath mat", 0.95, 0.42, { rotation: -90, params: { stool: 0 } });
  d.model("basket-throws", "Basket", 2.05, -0.75, { rotation: -20 });
  d.onFloor("glass-screen", "Shower glass", -1.35, -0.9, { rotation: -90, params: { width: 2.4, height: 2.25 }, finishes: { metal: "metal-brass" } });
  d.onWall("shower", "Shower", "north", -1.98, { params: { drainWidth: 0.9 }, finishes: { metal: "metal-brass" } });
  d.onWall("niche", "Shower niche", "west", 0.9, { id: "niche", elevation: 1.05, params: { width: 1.2, height: 0.42, depth: 0.12, shelves: 0, decor: 2 }, finishes: { interior: "travertine" } });
  d.onWall("towel-bar", "Towels", "north", 2.1, { elevation: 0.56, finishes: { metal: "metal-brass" } });
  d.onWall("toilet", "Toilet", "west", -1.5, { finishes: { metal: "metal-brass" } });
  d.model("plant-succulent", "Plant", -0.42, -1.8, { elevation: 0.86 });

  d.onWall("door", "Door", "south", 0.7, { params: { panels: 1 }, finishes: { hardware: "metal-brass" } });
  for (const along of [-0.71, 1.63]) d.device("outlet", "Outlet", "north", along, { middle: inches(42), params: { style: 1 } });
  d.device("keypad", "Keypad", "south", 0, { middle: inches(48) });
  d.device("thermostat", "Thermostat", "south", 0, { middle: inches(60) });
  d.onCeiling("speaker-ceiling", "Speaker", 0.45, -0.1);
  d.onCeiling("sprinkler", "Sprinkler", 0.94, 0.61);
  d.onCeiling("air-return-ceiling", "Exhaust", -2.01, 0.05, { params: { width: inches(12), depth: inches(12) } });
  d.onCeiling("air-diffuser", "Diffuser", 2.3, 0.56, { rotation: 90, params: { length: feet(4), slots: 1 } });

  for (const along of [-0.72, 1.62]) d.wall("sconce", "Vanity", "north", along, 1.68);
  d.linear("toe", "Mirror halo", { owner: "vanity", kinds: ["mirror"] }, { lumens: 180, watts: 2.4 });
  d.linear("toe", "Low glow", { owner: "vanity", keys: ["under"] });
  // Encapsulated, because it gets wet.
  d.linear("toe", "Low glow", { owner: "niche", keys: ["top"] }, { lumens: 130, watts: 1.6, prefer: "qtl-qcap-kurv" });
  for (const x of [-0.05, 0.95]) d.ceiling("narrow", "Vanity", x, -1.55);
  d.ceiling("narrow", "Downlights", 1.72, 0.62);
  d.ceiling("downlight", "Downlights", 0.2, 1.3);
  d.ceiling("shower", "Shower", -2, -0.9);
  d.ceiling("downlight", "Downlights", -2, 1.2);

  d.rightFaces(95);
  d.scene("Morning", { Vanity: 0.9, "Mirror halo": 0.9, Downlights: 0.7, Shower: 0.9, "Low glow": 0.6 }, null, { time: clock(7, 45) });
  d.scene("Soak", { Vanity: 0.12, "Mirror halo": 0.35, Downlights: 0.1, Shower: 0.06, "Low glow": 0.8 });
  d.scene("Bright", { Vanity: 1, "Mirror halo": 1, Downlights: 1, Shower: 1, "Low glow": 1 });
  d.scene("Late night", { "Low glow": 0.18 }, null, { time: clock(23) });
  d.view("From the door", [-0.7, 1.5, 2.0], [0.75, 1.05, -2.1], 66);
  d.view("Vanity", [0.45, 1.5, 0.6], [0.45, 1.25, -2.1], 56);
  d.view("From above", [3.9, 5.4, 5.2], [0, 0.5, -0.2], 38);
  return d.build();
}

function bedroom(catalog: Catalog) {
  const d = new Draft(
    "Primary bedroom",
    room(6, 5.2, 2.75, {
      ceiling: { type: "tray", border: 0.75, rise: 0.24, trough: 0.14, lip: 0.07 },
      finishes: { floor: "dark-oak-plank", ceiling: "paint-white", north: "grasscloth", east: "paint-greige", south: "paint-greige", west: "paint-greige" },
    }),
    catalog,
    2700,
    { recessed: "DMF", linear: "PureEdge Lighting", grazer: "QTL", color: "warm-dim" },
  );
  d.zone("Cove").zone("Headboard").zone("Lamps").zone("Reading").zone("Accents").zone("Low glow");
  d.onWall("headboard", "Headboard", "north", 0, { id: "headboard", params: { width: 3.9, height: 1.3, bed: 1.95 }, finishes: { fabric: "linen-natural", wood: "walnut-veneer" } });
  d.onWall("bed", "Bed", "north", 0, { params: { size: 1.93, offset: 0.12 }, finishes: { frame: "linen-natural", bedding: "cotton-white", accent: "wool-weave-charcoal" } });
  d.onFloor("rug", "Rug", 0, -0.35, { params: { width: 3.6, depth: 2.9 }, finishes: { pile: "carpet-wool" } });
  d.onWall("window", "Window", "east", 0.1, { elevation: 0.35, params: { width: 2.6, height: 2.1, columns: 3 } });
  d.onWall("drapery", "Drapery, left", "east", -1.72, { params: { width: 0.85, height: 4 } });
  d.onWall("drapery", "Drapery, right", "east", 1.92, { params: { width: 0.85, height: 4 } });
  d.model("armchair-oak-leather", "Armchair", 2.15, 1.35, { rotation: -140 });
  d.model("side-table-marble-round", "Side table", 2.6, 0.42);
  d.model("tray-candle", "Tray", 2.591, 0.432, { elevation: 0.539 });
  d.model("ottoman-leather", "Bench", 0, 0.05, { params: { scale: 1.15 } });
  d.model("throw-folded", "Throw", 0, 0.05, { elevation: 0.517, rotation: -7 });
  d.onWall("art", "Art", "west", 0.2, { elevation: 1.05, params: { width: 1.3, height: 1.3 }, finishes: { art: "art-ink", frame: "oak-veneer" } });
  d.againstWall("sideboard-slatted-walnut", "Sideboard", "west", 0.2, 0.28);
  d.model("vase-tall-square", "Vase", -2.75, 0.55, { elevation: 0.68 });
  d.model("picture-frames", "Picture frames", -2.74, 0.24, { elevation: 0.68, rotation: 90 });
  d.model("books-stack", "Books", -2.72, -0.95, { elevation: 0.68, rotation: 78 });
  d.model("sculpture-links", "Stone links", -2.72, -0.95, { elevation: 0.776, rotation: 30 });
  d.model("plant-calathea", "Plant", -2.47, -2.02, { rotation: 40, params: { scale: 1.15 } });

  d.onWall("door", "Door", "south", 1.9, { params: { panels: 2 } });
  for (const along of [-2.1, 2.1]) {
    d.device("keypad", "Bedside keypad", "north", along, { middle: inches(34), params: { buttons: 3 } });
    d.device("outlet", "Outlet", "north", along, { params: { style: 2 } });
  }
  d.device("keypad", "Keypad", "west", -2.2, { middle: inches(48) });
  d.device("thermostat", "Thermostat", "west", -2.2, { middle: inches(60) });
  d.device("outlet", "Outlet", "west", -1.6);
  for (const x of [-1.55, 1.55]) {
    d.onCeiling("speaker-ceiling", "Speaker", x, 1.19);
    d.onCeiling("sprinkler", "Sprinkler", x, 0);
  }
  d.onCeiling("smoke-detector", "Smoke detector", 0, 0.2);
  d.onCeiling("air-diffuser", "Diffuser", 2.6, 0.1, { rotation: 90, params: { length: feet(6) } });
  d.onCeiling("air-return-ceiling", "Return air", -2.62, 1.6, { rotation: 90 });

  d.linear("cove", "Cove", { owner: "room", kinds: ["cove"] });
  d.linear("shelf", "Headboard", { owner: "headboard", keys: ["top"] }, { lumens: 180, watts: 2.3 });
  d.linear("toe", "Low glow", { owner: "headboard", keys: ["nightstand-left", "nightstand-right"] });
  for (const x of [-1.38, 1.38]) d.lamp("table-lamp", "Lamps", x, 0.54, -2.34);
  for (const x of [-0.5, 0.5]) d.ceiling("accent", "Reading", x, -1.2, { at: [x, 0.7, -1.75], beamDeg: 20, lumens: 450 });
  for (const z of [-0.45, 0.1]) d.ceiling("accent", "Accents", -2.3, z - 0.02, { at: [-3, 1.65, z * 0.6 - 0.1], beamDeg: 30, lumens: 550 });
  d.linear("grazer", "Accents", { kinds: ["drapery"] }, { lumens: 180, watts: 2.8 });
  d.ceiling("downlight", "Reading", 2.2, 1.2, { beamDeg: 25, lumens: 500 });

  d.rightFaces(110);
  d.scene("Evening", { Cove: 0.3, Headboard: 0.6, Lamps: 0.8, Reading: 0.1, Accents: 0.7, "Low glow": 0.7 });
  d.scene("Read", { Cove: 0.12, Headboard: 0.35, Lamps: 0.7, Reading: 0.7, Accents: 0.15, "Low glow": 0.4 });
  d.scene("Bright", { Cove: 1, Headboard: 1, Lamps: 1, Reading: 1, Accents: 1, "Low glow": 1 });
  d.scene("Late night", { "Low glow": 0.22 }, null, { time: clock(22, 30), moon: true });
  d.scene("Wake up", { Cove: 0.25, Lamps: 0.3 }, null, { time: clock(8) });
  d.view("From the door", [-1.9, 1.5, 2.45], [0.35, 1.0, -2.6], 58);
  d.view("Bedside", [1.05, 1.3, 0.7], [-0.6, 0.85, -2.6], 48);
  d.view("From above", [4.3, 5.8, 6], [0, 0.5, -0.3], 38);
  return d.build();
}

function gallery(catalog: Catalog) {
  const d = new Draft(
    "Gallery hall",
    room(4, 9.2, 3.05, {
      ceiling: { type: "floating", gap: 0.16, drop: 0.24 },
      finishes: { floor: "concrete-polished", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
    }),
    catalog,
    3000,
    { recessed: "Element", track: "PureEdge Lighting", linear: "QTL" },
  );
  d.zone("Wall wash").zone("Art accents").zone("Stone graze").zone("Perimeter");
  d.onWall("feature-panel", "Stone wall", "north", 0, { id: "stone", params: { width: 3.4, height: 4.5, thickness: 0.05 }, finishes: { face: "stone-split" } });
  d.onFloor("plinth", "Plinth", 0, -3.45, { params: { width: 0.5, depth: 0.5, height: 0.9 }, finishes: { body: "stone-black" } });
  d.model("sculpture-horse-bronze", "Bronze", 0, -3.45, { elevation: inches(35), rotation: 60, params: { scale: 1.4 } });
  [["art-field", 1.5, 1.7], ["art-blocks", 1.5, 1.7], ["art-horizon", 1.5, 1.7]].forEach(([art, width, height], index) => {
    d.onWall("art", `Painting ${index + 1}`, "west", 2.5 - index * 2.7, { elevation: 0.8, params: { width: Number(width), height: Number(height), frame: 1 }, finishes: { art: String(art), frame: "metal-black" } });
  });
  [["art-ink", 1.2, 1.5], ["art-arcs", 1.6, 1.3]].forEach(([art, width, height], index) => {
    d.onWall("art", `Work on paper ${index + 1}`, "east", -1.9 + index * 3.4, { elevation: 0.9, params: { width: Number(width), height: Number(height), frame: 1, mounting: 1 }, finishes: { art: String(art), frame: "oak-veneer" } });
  });
  d.model("ottoman-leather", "Bench", 0.1, 1.1, { rotation: 90, params: { scale: 1.3 } });
  d.model("book-open", "Open book", 0.1, 1.2, { elevation: 0.588, rotation: 80 });

  d.device("keypad", "Keypad", "east", 3.55, { middle: inches(48) });
  d.device("thermostat", "Thermostat", "east", 3.55, { middle: inches(60) });
  for (const [wall, along] of [["west", 1.15], ["west", -1.55], ["east", -0.3]] as const) d.device("outlet", "Outlet", wall, along);
  for (const z of [-1.4, 1.4]) d.onCeiling("speaker-ceiling", "Speaker", 0, z, { params: { cone: 4 } });
  d.onCeiling("smoke-detector", "Smoke detector", 0, 0);
  d.onCeiling("sprinkler", "Sprinkler", 0, 2.9);

  for (let i = 0; i < 9; i += 1) d.ceiling("washer", "Wall wash", -1.1, -3.55 + i * 0.89, { heading: 270 });
  for (const [z, w] of [[-1.9, 1.2], [1.5, 1.6]]) for (const side of [-1, 1]) d.ceiling("track", "Art accents", 0.85, z + side * 0.28, { at: [2, 1.6, z + side * w * 0.16], beamDeg: 28 });
  for (const x of [-0.35, 0.35]) d.ceiling("track", "Art accents", x, -2.35, { at: [0, 1.25, -3.45], beamDeg: 15, lumens: 650 });
  d.linear("grazer", "Stone graze", { owner: "stone", keys: ["graze"] });
  d.linear("cove", "Perimeter", { owner: "room", keys: ["ceiling-east", "ceiling-west"] }, { lumens: 180, watts: 2.4 });

  d.scene("Gallery", { "Wall wash": 0.75, "Art accents": 0.9, "Stone graze": 0.9, Perimeter: 0.25 });
  d.scene("Dramatic", { "Wall wash": 0, "Art accents": 0.8, "Stone graze": 0.35, Perimeter: 0.05 });
  d.scene("Bright", { "Wall wash": 1, "Art accents": 1, "Stone graze": 1, Perimeter: 1 });
  d.scene("Late night", { Perimeter: 0.08, "Stone graze": 0.12 });
  d.view("Down the hall", [0.55, 1.55, 4.35], [-0.15, 1.35, -4.6], 56);
  d.view("West wall", [1.55, 1.55, 2.2], [-2, 1.5, -1.1], 58);
  d.view("From above", [6.2, 6.4, 6.4], [0, 0.8, 0], 40);
  return d.build();
}

function dressingRoom(catalog: Catalog) {
  const d = new Draft(
    "Dressing room",
    room(4.8, 4.2, 2.7, {
      finishes: { floor: "walnut-herringbone", ceiling: "paint-white", north: "paint-ivory", east: "paint-ivory", south: "paint-ivory", west: "paint-ivory" },
    }),
    catalog,
    3000,
    { recessed: "Element", linear: "Lumaris" },
  );
  d.zone("Closet lighting").zone("Downlights").zone("Pendant");
  d.onWall("closet", "Closet, back", "north", 0, { id: "closet-north", params: { width: 3.5, height: 2.45, depth: 0.58, bays: 4 }, finishes: { body: "oak-veneer", metal: "metal-brass" } });
  d.onWall("closet", "Closet, left", "west", 0, { id: "closet-west", params: { width: 2.9, height: 2.45, depth: 0.58, bays: 3 }, finishes: { body: "oak-veneer", metal: "metal-brass" } });
  d.onWall("closet", "Closet, right", "east", 0, { id: "closet-east", params: { width: 2.9, height: 2.45, depth: 0.58, bays: 3 }, finishes: { body: "oak-veneer", metal: "metal-brass" } });
  d.onFloor("rug", "Rug", 0, 0.35, { params: { width: 2.2, depth: 2 }, finishes: { pile: "boucle-ivory" } });
  d.model("ottoman-leather", "Ottoman", 0, 0.35, { params: { scale: 1.25 } });
  d.model("tray-candle", "Tray", -0.23, 0.36, { elevation: 0.565 });
  d.model("throw-folded", "Throw", 0.2, 0.36, { elevation: 0.56, rotation: 90 });

  d.onWall("door", "Door", "south", -0.5, { params: { panels: 2 }, finishes: { hardware: "metal-brass" } });
  d.device("keypad", "Keypad", "south", 0.4, { middle: inches(48) });
  for (const z of [-0.79, 1.19]) d.onCeiling("speaker-ceiling", "Speaker", 0, z);
  d.onCeiling("smoke-detector", "Smoke detector", -0.99, 0.2);
  d.onCeiling("sprinkler", "Sprinkler", 0.99, 0.2);
  d.onCeiling("air-diffuser", "Diffuser", 0, -1.3, { params: { length: feet(5) } });
  d.linear("shelf", "Closet lighting", { owner: "closet-north", kinds: ["closet"], keys: ["bay1-left", "bay1-right", "bay2-left", "bay2-right", "bay3-left", "bay3-right", "bay4-left", "bay4-right"] });
  d.linear("shelf", "Closet lighting", { owner: "closet-west", kinds: ["closet"], keys: ["bay1-left", "bay1-right", "bay2-left", "bay2-right", "bay3-left", "bay3-right"] });
  d.linear("shelf", "Closet lighting", { owner: "closet-east", kinds: ["closet"], keys: ["bay1-left", "bay1-right", "bay2-left", "bay2-right", "bay3-left", "bay3-right"] });
  for (const [x, z] of [[-1, -0.8], [1, -0.8], [-1, 1.2], [1, 1.2]]) d.ceiling("downlight", "Downlights", x, z, { lumens: 600 });
  d.ceiling("globe", "Pendant", 0, 0.35, { drop: 0.55, lumens: 700 });
  d.scene("Dress", { "Closet lighting": 0.9, Downlights: 0.7, Pendant: 0.7 }, 3500);
  d.scene("Evening", { "Closet lighting": 0.55, Downlights: 0.1, Pendant: 0.4 }, 2700);
  d.scene("Bright", { "Closet lighting": 1, Downlights: 1, Pendant: 1 }, 4000);
  d.scene("Late night", { "Closet lighting": 0.08 }, 2000);
  d.view("From the door", [0.5, 1.5, 2.02], [-0.1, 1.15, -2.1], 66);
  d.view("Left side", [1.35, 1.5, 1.4], [-2.2, 1.15, -0.4], 58);
  d.view("From above", [3.4, 5.4, 5.2], [0, 0.7, -0.2], 38);
  return d.build();
}

function stairHall(catalog: Catalog) {
  const d = new Draft(
    "Entry and stair",
    room(6.4, 4.6, 3.35, {
      finishes: { floor: "stone-herringbone", ceiling: "paint-white", north: "plaster-limewash-gray", east: "plaster-limewash-gray", south: "plaster-smooth", west: "plaster-smooth" },
    }),
    catalog,
    2700,
    { recessed: "Delta Light", linear: "QTL" },
  );
  d.zone("Stair").zone("Pendants").zone("Downlights").zone("Art");
  d.onWall("stair", "Stair", "north", 1.0, { id: "stair", params: { risers: 15, rise: 0.17, run: 0.28, width: 1.2, rail: 2 }, finishes: { tread: "oak-veneer", riser: "lacquer-white" } });
  d.onWall("art", "Art", "west", 0, { elevation: 0.95, params: { width: 1.7, height: 1.7 }, finishes: { art: "art-blocks", frame: "metal-black" } });
  d.onFloor("rug", "Rug", -0.9, 1.0, { params: { width: 2.4, depth: 1.7 }, finishes: { pile: "linen-natural" } });
  d.model("dining-table-marble-round", "Entry table", -0.9, 1.0, { params: { scale: 0.85 } });
  d.model("vase-branches", "Vase with branches", -0.97, 0.9, { elevation: 0.631 });
  d.model("books-stack", "Books", -0.62, 1.22, { elevation: 0.631, rotation: 25 });
  d.model("sculpture-links", "Stone links", -0.62, 1.22, { elevation: 0.727, rotation: -10 });
  d.model("plant-olive", "Olive tree", -2.5, -1.62);

  d.onWall("door", "Front door", "south", 2.2, { params: { width: 1.1, height: 2.6, handle: 1 }, finishes: { leaf: "oak-smoked" } });
  d.device("intercom", "Intercom", "south", 1.2, { middle: inches(54) });
  d.device("keypad", "Keypad", "north", -1.65, { middle: inches(48) });
  d.device("thermostat", "Thermostat", "north", -1.65, { middle: inches(60) });
  d.device("outlet", "Outlet", "north", -2.4);
  d.device("air-return", "Return air", "south", -2, { params: { width: inches(24) } });
  for (const x of [0.79, 2.39]) d.onCeiling("speaker-ceiling", "Speaker", x, 0.41);
  d.onCeiling("smoke-detector", "Smoke detector", 0.79, -0.41);
  d.onCeiling("access-point", "Access point", 2.39, -0.41);
  d.onCeiling("air-diffuser", "Diffuser", 1.59, 2, { params: { length: feet(6) } });
  d.linear("toe", "Stair", { owner: "stair", kinds: ["stair"] }, { lumens: 90, watts: 1.2 });
  for (const [i, drop] of [1.3, 1.65, 1.05].entries()) d.ceiling("globe", "Pendants", -0.9 + Math.sin(i * 2.1) * 0.28, 1.0 + Math.cos(i * 2.1) * 0.28, { drop });
  for (let i = 0; i < 5; i += 1) d.wall("step", "Stair", "north", -0.6 + i * 0.84, 0.62 + i * 0.51);
  for (const z of [-0.4, 0.4]) d.ceiling("accent", "Art", -2.1, z, { at: [-3.2, 1.8, z * 0.7], beamDeg: 30 });
  for (const [x, z] of [[-2.3, 1.6], [0.8, 1.4], [2.4, 1.4]]) d.ceiling("downlight", "Downlights", x, z);
  d.scene("Welcome", { Stair: 0.8, Pendants: 0.75, Downlights: 0.3, Art: 0.9 });
  d.scene("Evening", { Stair: 0.6, Pendants: 0.3, Downlights: 0.05, Art: 0.6 });
  d.scene("Bright", { Stair: 1, Pendants: 1, Downlights: 1, Art: 1 });
  d.scene("Late night", { Stair: 0.18 });
  d.view("From the front door", [-2.2, 1.55, 2.2], [0.75, 1.2, -2.3], 62);
  d.view("Stair", [1.6, 1.45, 2.1], [0.6, 1.1, -2.3], 58);
  d.view("From above", [-4.6, 6.4, 5.6], [0.2, 0.9, -0.3], 40);
  return d.build();
}

function emptyRoom(catalog: Catalog) {
  const d = new Draft("New room", room(feet(20), feet(16), feet(9)), catalog);
  d.zone("Zone 1");
  d.scene("Full", { "Zone 1": 1 });
  d.view("Inside", [-0.6, 1.5, 2.3], [0.3, 1.25, -2.5], 60);
  d.view("From above", [5.2, 7.2, 7.4], [0, 0.4, 0], 38);
  return d.build();
}

export const TEMPLATES: readonly Template[] = [
  { id: "great-room", name: "Great room", description: "Cove ceiling, fireplace, lit bookcases and art", build: greatRoom },
  { id: "kitchen", name: "Kitchen and dining", description: "Island pendants, under-cabinet and toe-kick light", build: kitchen },
  { id: "bedroom", name: "Primary bedroom", description: "Cove, headboard glow, bedside lamps and drapery grazers", build: bedroom },
  { id: "bath", name: "Primary bath", description: "Mirror halo, sconces, shower niche and tub", build: primaryBath },
  { id: "gallery", name: "Gallery hall", description: "Wall washers, art accents and a grazed stone wall", build: gallery },
  { id: "dressing", name: "Dressing room", description: "Vertical light in every closet bay", build: dressingRoom },
  { id: "stair", name: "Entry and stair", description: "Lit treads, step lights and a pendant cluster", build: stairHall },
  { id: "empty", name: "Empty room", description: "Start from four walls", build: emptyRoom },
];
