/** What a room is for, by its name on the plan. English and Spanish. */

export const ROOM_KINDS = ["living", "kitchen", "dining", "bedroom", "bath", "closet", "hall", "stair", "office", "laundry", "garage", "storage", "outdoor", "other"] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

/** A usual name for each kind. */
export const KIND_NAMES: Readonly<Record<RoomKind, string>> = {
  living: "Living room",
  kitchen: "Kitchen",
  dining: "Dining room",
  bedroom: "Bedroom",
  bath: "Bath",
  closet: "Closet",
  hall: "Hall",
  stair: "Stairs",
  office: "Study",
  laundry: "Laundry",
  garage: "Garage",
  storage: "Storage",
  outdoor: "Terrace",
  other: "Room",
};

// In order: "bathroom closet" is a closet and "bedroom hall" a hall, whatever else is in the name.
const WORDS: Array<[RoomKind, RegExp]> = [
  ["closet", /\b(closets?|wardrobe|dressing|w\.?i\.?c|wic|robes?|clos|armario|vestidor|cl[oó]set)\b/],
  ["outdoor", /\b(patio|terrace|porch|deck|balcony|loggia|lanai|veranda|courtyard|terraza|balc[oó]n|porche)\b/],
  ["stair", /\b(stairs?|stairwell|staircase|escaleras?)\b/],
  ["garage", /\b(garage|carport|garaje|cochera)\b/],
  ["laundry", /\b(laundry|utility|mud ?room|lavander[ií]a|lavadero)\b/],
  ["hall", /\b(hall|hallway|corridor|foyer|entry|entrance|vestibule|lobby|landing|gallery|pasillo|recibidor|entrada|vest[ií]bulo)\b/],
  ["bath", /\b(bath|baths|bathroom|powder|toilet|w\.?c|wc|restroom|shower|ensuite|en-suite|ba|ba[ñn]o|aseo|ducha)\b/],
  ["storage", /\b(storage|store|pantry|mechanical|mech|equipment|rack|closet|cellar|basement|attic|trastero|despensa|bodega)\b/],
  ["bedroom", /\b(bed ?room|bedrooms?|bed|br|master|primary|guest|nursery|kids?|suite|dormitorio|habitaci[oó]n|rec[aá]mara|alcoba)\b/],
  ["office", /\b(office|study|library|den|work ?room|studio|oficina|estudio|despacho|biblioteca)\b/],
  ["kitchen", /\b(kitchen|kitchenette|scullery|kit|cocina)\b/],
  ["dining", /\b(dining|breakfast|nook|comedor)\b/],
  ["living", /\b(living|great|family|lounge|sitting|media|theater|theatre|cinema|game|play|bonus|rec|parlor|salon|sala|sal[oó]n|estar)\b/],
];

export function roomKind(name: string): RoomKind {
  const text = name.toLowerCase();
  return WORDS.find(([, words]) => words.test(text))?.[0] ?? "other";
}

/** What a room is for: as someone said, else by its name. */
export const useOf = ({ name, use }: { name: string; use?: RoomKind }): RoomKind => use ?? roomKind(name);

/** "Bedroom", or "Bedroom 3" when two others have that name. */
export function freeName(name: string, taken: readonly string[]) {
  if (!taken.includes(name)) return name;
  let number = 2;
  while (taken.includes(`${name} ${number}`)) number += 1;
  return `${name} ${number}`;
}

/** Rooms whose floors get wet. */
export const isWet = (kind: RoomKind) => kind === "bath" || kind === "laundry";
