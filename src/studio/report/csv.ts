/** Comma-separated files that open cleanly in Excel, Numbers and Sheets. */

/** Text, a number that stays a number, or an empty cell. */
export type CsvCell = string | number | null;

/** Without this mark Excel reads the file in an old character set and garbles ° and ". */
const BYTE_ORDER_MARK = "\uFEFF";

/**
 * Text a spreadsheet would run as a formula: = + - @, their full-width twins,
 * also after spaces, and the control characters that can hide one.
 */
const LOOKS_LIKE_FORMULA = /^(?:[\t\r\n]|\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;

/**
 * The same further on in a cell. In much of Europe Excel splits at semicolons
 * and takes the quotes around our cells for text, so a new cell can start there.
 */
const LATER_FORMULA = /([;\t\r\n]\s*)(?=[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/g;

const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;

function encodeCell(cell: CsvCell) {
  if (cell === null) return "";
  // No spreadsheet has a number for "not a number" or infinity, so those stay empty.
  if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : "";
  // Names and notes come from people and shared files. A leading apostrophe makes a spreadsheet show them as text.
  const text = `${LOOKS_LIKE_FORMULA.test(cell) ? "'" : ""}${cell.replace(LATER_FORMULA, "$1'")}`;
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** RFC 4180: CRLF after every record, quotes doubled, every record as wide as the widest. */
export function encodeCsv(rows: readonly (readonly CsvCell[])[]) {
  const width = Math.max(0, ...rows.map((row) => row.length));
  const records = rows.map((row) => Array.from({ length: width }, (_, index) => encodeCell(row[index] ?? null)).join(","));
  return BYTE_ORDER_MARK + records.map((record) => `${record}\r\n`).join("");
}
