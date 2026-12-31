/** What the names of layers tell. Most files have some, few have all of these. */

export type LayerSort = "wall" | "door" | "window" | "other" | "unknown";

const NAMES: Array<[LayerSort, RegExp]> = [
  // Before walls: A-WALL-DIMS and wall lights are no walls.
  ["other", /furn|möbel|moebel|mobil|mueble|dims?\b|dimen|bema|cota|cote|text|anno|note|legend|grid|achs|eje|axis|ceil|clng|rcp|decke|elec|elek|powr|power|lite|light|plumb|sanit|fixt|title|ttlb|border|rahmen|view|defpoints|equip|appl|case|tile|struct.*beam/i],
  ["door", /door|t(ü|ue)r|porte(?!ur)|puerta|porta\b/i],
  ["window", /window|glaz|fenster|fen(ê|e)tre|ventana|finestra|janela|\bwind/i],
  ["wall", /wall|wand|w(ä|ae)nd|mauer|\bmur|muro|pared|tabique|partition|cloison|parete|vägg|\bcols?\b|column/i],
  // After them: the walls of a floor are walls.
  ["other", /roof|dach|site|prop|lands|tree|plant|stair|strs|trepp|escal|flor|floor|area|room/i],
];

export const layerSort = (name: string): LayerSort => NAMES.find(([, pattern]) => pattern.test(name))?.[0] ?? "unknown";
