/** The words in the texts of DXF files, without the codes that say how they look. */
import { codePageOf } from "./dxfGroups";

const PAGES_OF_CODES = ["", "932", "950", "949", "1361", "936"];

const letter = (hex: string) => String.fromCharCode(Number.parseInt(hex, 16));

/** \U+2300 is a letter by its number, \M+1A4A2 one of an Asian code page. */
const letters = (text: string) =>
  text
    .replace(/\\U\+([0-9a-f]{4})/gi, (_, hex: string) => letter(hex))
    .replace(/\\M\+([1-5])([0-9a-f]{2})([0-9a-f]{2})/gi, (all: string, page: string, one: string, two: string) => {
      try {
        return new TextDecoder(codePageOf(PAGES_OF_CODES[Number(page)])).decode(new Uint8Array([Number.parseInt(one, 16), Number.parseInt(two, 16)]));
      } catch {
        return all;
      }
    });

const SIGNS: Record<string, string> = { d: "°", c: "⌀", p: "±", "%": "%", u: "", o: "", k: "" };

const signs = (text: string) =>
  text
    .replace(/%%(\d{3})/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/%%([dcpuok%])/gi, (_, sign: string) => SIGNS[sign.toLowerCase()]);

const spaces = (text: string) => text.replace(/[\s\u00a0]+/g, " ").trim();

/** One line of text. */
export const plainText = (text: string) => spaces(signs(letters(text)).replace(/\^[IJM]/g, " ").replace(/\^ /g, "^"));

/** Codes with a value up to a semicolon: font, height, width, slant, spacing, color, alignment, paragraph. */
const VALUED = /^[fFHWQTCcAp]$/;

/** The lines of a formatted text. */
export function plainLines(source: string): string[] {
  const text = letters(source);
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "{" || c === "}") continue;
    if (c === "^" && i + 1 < text.length) {
      const next = text[i + 1];
      out += next === "J" ? "\n" : next === "I" || next === "M" ? " " : next === " " ? "^" : c + next;
      i += 1;
      continue;
    }
    if (c !== "\\" || i + 1 >= text.length) {
      out += c;
      continue;
    }
    const code = text[(i += 1)];
    if (code === "P" || code === "N" || code === "X") out += "\n";
    else if (code === "~") out += " ";
    else if (code === "S") {
      // Fractions: 1#2 and 1^2 stand for 1/2, and a whole number before them needs a space.
      const end = text.indexOf(";", i);
      const parts = text.slice(i + 1, end < 0 ? text.length : end).replace(/\\(.)/g, "$1").split(/[#^/]/).map((part) => part.trim());
      out += `${/\d$/.test(out) ? " " : ""}${parts.filter(Boolean).join("/")}`;
      i = end < 0 ? text.length : end;
    } else if (VALUED.test(code)) {
      const end = text.indexOf(";", i);
      if (end >= 0) i = end;
    } else if (!/[LlOoKk]/.test(code)) out += code;
  }
  return signs(out).split("\n").map(spaces);
}

/** About how wide a text is, for letters as high as 1: capitals of common fonts, small letters, digits and thin signs. */
export function widthOf(text: string) {
  let width = 0;
  for (const c of text) {
    if (/[\s.,:;'"!|()\-/ilI]/.test(c)) width += 0.42;
    else if (/[MWmw@]/.test(c)) width += 1.1;
    else if (/[a-z0-9]/.test(c)) width += 0.76;
    else width += c.charCodeAt(0) > 0x2e80 ? 1.3 : 0.92;
  }
  return width;
}

/** Breaks lines that are wider than their column, the way CAD programs do. Both in heights of the letters. */
export function wrap(lines: string[], column: number): string[] {
  // Widths are only known roughly, so a little too wide is taken for fitting.
  const fits = (text: string) => widthOf(text) <= column * 1.1;
  return lines.flatMap((line) => {
    if (fits(line)) return [line];
    const out: string[] = [];
    for (const word of line.split(" ")) {
      const longer = out.length > 0 ? `${out[out.length - 1]} ${word}` : word;
      if (out.length > 0 && fits(longer)) out[out.length - 1] = longer;
      else out.push(word);
    }
    return out;
  });
}
