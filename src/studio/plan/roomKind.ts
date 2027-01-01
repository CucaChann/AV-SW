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
  ["closet", /\b(closets?|wardrobe|dressing|w\.?i\.?c|wic|robes?|clos?|cl|armario|vestidor|cl[oó]set)\b/],
  ["outdoor", /\b(patio|terrace|porch|deck|balcony|loggia|lanai|veranda|courtyard|terraza|balc[oó]n|porche)\b/],
  ["stair", /\b(stairs?|stairwell|staircase|escaleras?)\b/],
  ["garage", /\b(garage|carport|garaje|cochera)\b/],
  ["laundry", /\b(laundry|laun|utility|mud ?room|lavander[ií]a|lavadero)\b/],
  ["hall", /\b(hall|hallway|corridor|foyer|entry|entrance|vestibule|lobby|landing|gallery|pasillo|recibidor|entrada|vest[ií]bulo)\b/],
  ["bath", /\b(bath|baths|bathroom|powder|pwdr?|pdr|lav|lavatory|toilet|w\.?c|wc|rest ?room|shower|ensuite|en-suite|ba|ba[ñn]o|aseo|ducha)\b/],
  ["storage", /\b(storage|store|pantry|mechanical|mech|equipment|rack|closet|cellar|basement|attic|trastero|despensa|bodega)\b/],
  ["bedroom", /\b(bed ?room|bedrooms?|bed|bdrm|br|mbr|master|primary|guest|nursery|kids?|suite|dormitorio|habitaci[oó]n|rec[aá]mara|alcoba)\b/],
  ["office", /\b(office|study|library|den|work ?room|studio|oficina|estudio|despacho|biblioteca)\b/],
  ["kitchen", /\b(kitchen|kitchenette|scullery|kit|cocina)\b/],
  ["dining", /\b(dining|breakfast|nook|comedor)\b/],
  ["living", /\b(living|great|family|lounge|sitting|sun ?room|media|theater|theatre|cinema|game|play|bonus|rec|parlor|salon|sala|sal[oó]n|estar)\b/],
];

/** Long enough that a slip of the pen doesn't make another word of them. */
const COMMON = ["living", "family", "kitchen", "dining", "bedroom", "bathroom", "master", "primary", "powder", "closet", "hallway", "entrance", "laundry", "garage", "pantry", "storage", "office", "library", "terrace"];

/** Whether two words are the same but for one letter: another one, one too many, or one missing. */
function isSlipOf(word: string, right: string) {
  const [short, long] = word.length < right.length ? [word, right] : [right, word];
  if (word === right || long.length - short.length > 1) return word === right;
  const same = [...short].findIndex((letter, i) => letter !== long[i]);
  const from = same < 0 ? short.length : same;
  return short.slice(from + (short.length === long.length ? 1 : 0)) === long.slice(from + 1);
}

export function roomKind(name: string): RoomKind {
  // "Livingroom" and "Family rm." are two words.
  const text = name.toLowerCase().replace(/(\p{L}{3,}?) ?(?:room|rm)(?!\p{L})/gu, "$1 room");
  const kindOf = (words: string) => WORDS.find(([, known]) => known.test(words))?.[0];
  const mended = () => text.replace(/\p{L}{5,}/gu, (word) => COMMON.find((right) => isSlipOf(word, right)) ?? word);
  return kindOf(text) ?? kindOf(mended()) ?? "other";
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
