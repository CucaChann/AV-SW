/** Names of rooms from the words written in them. */
import type { Word } from "./ready";

/** Words that tell a room and not a thing in it. */
const ROOM = /room|bed|bath|kitchen|living|dining|hall|foyer|entry|vestibule|closet|clo\b|wic\b|w\.?i\.?c\b|pantry|laundry|garage|office|study|library|den\b|powder|pwdr|toilet|wc\b|shower|w\.\s?c\b|suite|lounge|nook|mud|util|mech|stor|stair|porch|patio|deck|terrace|balcon|loggia|lanai|veranda|gym|media|theat|bar\b|wine|play|guest|nursery|basement|cellar|work|elev|lobby|gallery|corridor|landing|sauna|spa\b|pool|linen|dressing|shaft|küche|bad\b|zimmer|flur|diele|garderobe|abstell|cuisine|salon|chambre|cocina|salón|baño|dormitorio|comedor|pasillo|sala\b/i;
/** Sizes, areas, heights, numbers, and notes that stand in rooms without naming them. */
const NO_NAME = [
  /\d\s*['’′"”″]/,
  /^\W*[\d.,]+\s*(mm|cm|m|m2|m²|sq\.?\s*(ft|m)\.?|sf|s\.f\.)?\W*$/i,
  /\d\s*(mm|cm|m|m2|m²|sq\.?\s*(ft|m)\.?|sf)\b/i,
  /\d\s*[x×]\s*\d/i,
  /^\W*$/,
  /^[A-Z]?-?\d+[A-Z]?$/i,
  /\b(clg|ceil(ing)?|c\.?h\.?|a\.?f\.?f|typ|sim|ref|dw|d\/w|w\/d|up|dn|down|ov|oven|sink|vanity|tub|island|shelf|shelves|rod|r&s|lin\b|fp|fireplace|tv|see|note|scale|existing|new|demo|align|beam|header|above|below|open|verify|v\.?i\.?f|slope|conc|tile|wood|carpet|hardwood|floor(ing)?|plan|north|section|elevation|detail)\b/i,
];

/** First words of names that are written in two lines, however far apart: "BUTLER'S" over "PANTRY". */
const FIRST = /^(butler['’`]?s?|primary|master|main|guest|kids?['’`]?s?|child(ren)?['’`]?s?|boys?|girls?|his|hers?|walk[\s-]?in|family|great|formal|dining|living|sitting|breakfast|powder|media|game|play|exercise|wine|prep|home|outdoor|covered|upper|lower|front|rear|side|junior|jr\.?|second|secondary|gran|chef['’`]?s)$/i;

/** Lines of notes that have a room in them: "WALL BETWEEN GARAGE AND HOUSE", "ATTIC ACCESS". */
const NOTE = /\b(for|with|from|between|per|all|shall|provide|also|min|max|equal|bearing|walls?|doors?|windows?|panels?|access|hatch|in attic)\b|@/i;
/** "W.I.C." has no two letters beside each other. */
const LETTERS = /[a-zà-ÿ]{2}|^\W*w\.\s?(i\.\s?)?c\b/i;

const clean = (text: string) => text.replace(/\\P|\s+/g, " ").replace(/[{}]/g, "").trim();
export const isName = (text: string) => LETTERS.test(text) && !NOTE.test(text) && (ROOM.test(text) ? !/\d\s*['’′"”″]|\d\s*[x×]\s*\d/i.test(text) && !/ceiling|clg|floor plan/i.test(text) : !NO_NAME.some((pattern) => pattern.test(text)));

/** What is left of a line of text without sizes and areas: "BEDROOM 1 12'-0" x 11'-6"" is "BEDROOM 1". */
export const withoutSizes = (text: string) =>
  clean(text)
    .replace(/\d+\s*['’′]\s*-?\s*(\d+(\s*\d+\/\d+)?\s*["”″]?)?\s*([x×]\s*\d+\s*['’′]\s*-?\s*(\d+(\s*\d+\/\d+)?\s*["”″]?)?)?/gi, " ")
    .replace(/\d+([.,]\d+)?\s*[x×]\s*\d+([.,]\d+)?\s*(mm|cm|m)?/gi, " ")
    .replace(/\d+([.,]\d+)?\s*(m2|m²|sq\.?\s*(ft|m)\.?|sf|s\.f\.)(?!\w)/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, "");

/** "PRIMARY BEDROOM" is easier to read as "Primary bedroom". Short forms such as WC and TV stay. */
export function sayName(text: string) {
  if (/[a-zà-ÿ]/.test(text)) return text;
  const words = text.toLowerCase().split(" ").map((word) => (/^(wc|w\.?i\.?c\.?|tv|av|a\/v|hvac|ii|iii|iv)$/.test(word) ? word.toUpperCase() : word));
  const [first = "", ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

type Line = Word & { say: string };

/** The names among the words in one room: lines under each other are one name. */
export function namesOf(words: readonly Word[]): string[] {
  const lines = words.map((word): Line => ({ ...word, say: withoutSizes(word.text) })).filter(({ say }) => isName(say));
  if (lines.length === 0) return [];
  const sorted = [...lines].sort((one, two) => one.at[1] - two.at[1] || one.at[0] - two.at[0]);
  const blocks: Line[][] = [];
  for (const line of sorted) {
    const block = blocks.find((list) => {
      const last = list[list.length - 1];
      const high = Math.max(last.height, line.height);
      const sameSize = Math.min(last.height, line.height) > high * 0.7;
      const beside = Math.abs(line.at[1] - last.at[1]) < high * 0.4 && Math.abs(line.at[0] - last.at[0]) - (line.width + last.width) / 2 < high * 1.2;
      const begun = FIRST.test(last.say) && ROOM.test(line.say) && !FIRST.test(line.say);
      const under = line.at[1] - last.at[1] < high * (begun ? 3.5 : 2.3) && line.at[1] - last.at[1] > high * 0.4 && Math.abs(line.at[0] - last.at[0]) < Math.max(line.width, last.width) * 0.6;
      return sameSize && (beside || under);
    });
    if (block) block.push(line);
    else blocks.push([line]);
  }
  const known = blocks.map((block) => ({ text: block.map(({ say }) => say).join(" "), size: block[0].height, room: block.some(({ say }) => ROOM.test(say)) }));
  // Where a word that means a room is there, the others are things in it.
  const named = known.some(({ room }) => room) ? known.filter(({ room }) => room) : [...known].sort((one, two) => two.size - one.size).slice(0, 1);
  return [...new Set(named.map(({ text }) => sayName(text.replace(/\s+/g, " ").trim().slice(0, 60))))];
}
