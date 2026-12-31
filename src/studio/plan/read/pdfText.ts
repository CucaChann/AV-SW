/** Puts the pieces of text on a page together again: PDF files often draw words, or even letters, one by one. */
import type { Point } from "../types";
import { sameAngle } from "./matrix";
import type { SheetText } from "./types";

export type Piece = {
  text: string;
  /** Start and end of its base line. */
  a: Point;
  b: Point;
  /** Degrees clockwise. */
  turn: number;
  /** Height of its capitals. */
  height: number;
  layer: number;
};

const direction = ({ turn }: Piece): Point => [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];

/** Whether `next` goes on where `piece` ends, and how wide the gap is, in heights of the letters. */
function gapTo(piece: Piece, next: Piece): number | null {
  if (piece.layer !== next.layer || Math.abs(sameAngle(piece.turn - next.turn)) > 1.5 || Math.max(piece.height, next.height) > Math.min(piece.height, next.height) * 1.3) return null;
  const d = direction(piece);
  const [x, y] = [next.a[0] - piece.b[0], next.a[1] - piece.b[1]];
  const gap = (x * d[0] + y * d[1]) / piece.height;
  return Math.abs(x * d[1] - y * d[0]) < piece.height * 0.25 && gap > -0.6 && gap < 1.1 ? gap : null;
}

/** Wider gaps than this part words, in heights of the letters. */
const WORD = 0.26;

function join(piece: Piece, next: Piece, gap: number): Piece {
  const space = gap > WORD && !/\s$/.test(piece.text) && !/^\s/.test(next.text) ? " " : "";
  return { ...piece, text: piece.text + space + next.text, b: next.b, height: Math.max(piece.height, next.height) };
}

/** The same word twice in one place is bold print. */
const isTwice = (one: Piece, two: Piece) => one.text === two.text && Math.hypot(one.a[0] - two.a[0], one.a[1] - two.a[1]) < one.height * 0.2 && Math.abs(sameAngle(one.turn - two.turn)) < 1.5;

export function joinPieces(pieces: Piece[]): Piece[] {
  const runs: Piece[] = [];
  for (const piece of pieces) {
    const last = runs[runs.length - 1];
    if (last && isTwice(last, piece)) continue;
    const gap = last ? gapTo(last, piece) : null;
    if (last && gap !== null) runs[runs.length - 1] = join(last, piece, gap);
    else runs.push(piece);
  }
  // Then those that weren't drawn in the order they are read: row by row, from left to right.
  const across = (piece: Piece) => {
    const d = direction(piece);
    return { along: piece.a[0] * d[0] + piece.a[1] * d[1], aside: piece.a[1] * d[0] - piece.a[0] * d[1] };
  };
  const places = new Map(runs.map((piece) => [piece, across(piece)]));
  const row = (piece: Piece) => Math.round(places.get(piece)!.aside / (piece.height * 0.5));
  const sorted = [...runs].sort((one, two) => Math.round(one.turn) - Math.round(two.turn) || row(one) - row(two) || places.get(one)!.along - places.get(two)!.along);
  const out: Piece[] = [];
  for (const piece of sorted) {
    const last = out[out.length - 1];
    if (last && isTwice(last, piece)) continue;
    const gap = last ? gapTo(last, piece) : null;
    if (last && gap !== null) out[out.length - 1] = join(last, piece, gap);
    else out.push(piece);
  }
  return out;
}

/** "K I T C H E N" is a word with wide spacing. */
const closeUp = (text: string) => (/^(\S )(\S ){2,}\S$/.test(text) && !/\d/.test(text) ? text.replace(/ /g, "") : text);

export function textOf({ text, a, b, turn, height, layer }: Piece): SheetText {
  // Up the page from the middle of the base line to the middle of the letters.
  const angle = (turn * Math.PI) / 180;
  const at: Point = [(a[0] + b[0]) / 2 + (Math.sin(angle) * height) / 2, (a[1] + b[1]) / 2 - (Math.cos(angle) * height) / 2];
  return { text: closeUp(text.replace(/\s+/g, " ").trim()), at, width: Math.hypot(b[0] - a[0], b[1] - a[1]), height, turn: sameAngle(turn), layer };
}
