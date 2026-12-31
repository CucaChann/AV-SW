/** What a room is for, by its name on the plan. English and Spanish. */

export type RoomKind = "living" | "kitchen" | "dining" | "bedroom" | "bath" | "closet" | "hall" | "stair" | "office" | "laundry" | "garage" | "storage" | "outdoor" | "other";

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

/** Rooms whose floors get wet. */
export const isWet = (kind: RoomKind) => kind === "bath" || kind === "laundry";
