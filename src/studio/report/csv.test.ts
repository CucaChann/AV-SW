import { describe, expect, it } from "vitest";
import { encodeCsv } from "./csv";

/** Reads a file back the way RFC 4180 describes, to prove that it holds what went in. */
function parse(file: string) {
  const rows: string[][] = [[]];
  let field = "";
  let quoted = false;
  for (let i = 0; i < file.length; i += 1) {
    const c = file[i];
    if (quoted) {
      if (c === '"' && file[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\r") {
      rows[rows.length - 1].push(field);
      field = "";
      if (c === "\r") {
        expect(file[i + 1]).toBe("\n");
        i += 1;
        rows.push([]);
      }
    } else field += c;
  }
  return rows.slice(0, -1);
}

const BOM = "\uFEFF";

describe("CSV", () => {
  it("starts with a byte order mark and ends every record with CRLF", () => {
    expect(encodeCsv([["a", "b"], [1, 2.5]])).toBe(`${BOM}a,b\r\n1,2.5\r\n`);
    expect(new TextEncoder().encode(encodeCsv([["°"]])).slice(0, 5)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf, 0xc2, 0xb0]));
    expect(encodeCsv([])).toBe(BOM);
  });

  it("quotes only what needs it", () => {
    expect(encodeCsv([['27 3/16"', "a,b", "two\nlines", "plain", " edge "]])).toBe(
      `${BOM}"27 3/16""","a,b","two\nlines",plain," edge "\r\n`,
    );
  });

  it("makes every record as wide as the widest", () => {
    expect(encodeCsv([["a", "b", "c"], [], ["note"]])).toBe(`${BOM}a,b,c\r\n,,\r\nnote,,\r\n`);
  });

  it("keeps numbers as numbers and leaves unknown values empty", () => {
    expect(encodeCsv([[-5, 0, null, Number.NaN, Number.POSITIVE_INFINITY]])).toBe(`${BOM}-5,0,,,\r\n`);
  });

  it("shows text that looks like a formula as text", () => {
    for (const start of ["=", "+", "-", "@", "\t", "\r", "\n", "\uFF1D", " ="]) {
      const cell = parse(encodeCsv([[`${start}1+1`]]).slice(1))[0][0];
      expect(cell).toBe(`'${start}1+1`);
    }
    expect(encodeCsv([['=HYPERLINK("https://example.com","open")']])).toBe(
      `${BOM}"'=HYPERLINK(""https://example.com"",""open"")"\r\n`,
    );
    // Not at the start, so not a formula.
    expect(encodeCsv([["L1-L4", "5 @ 12", "a=b"]])).toBe(`${BOM}L1-L4,5 @ 12,a=b\r\n`);
  });

  it("disarms formulas that start where another country's Excel starts a new cell", () => {
    // With semicolons as separator, this row reads as three cells: "A,x", "=1+1" and ",B".
    expect(encodeCsv([["A", "x;=1+1;", "B"]])).toBe(`${BOM}A,x;'=1+1;,B\r\n`);
    for (const gap of [";", "; ", "\t", "\n", "\r\n"]) {
      expect(parse(encodeCsv([["A", `x${gap}@SUM(1)${gap}-2`]]).slice(1))[0][1]).toBe(`x${gap}'@SUM(1)${gap}'-2`);
    }
    // Semicolons in ordinary text stay as they are.
    expect(encodeCsv([["PS1, 96 W; PS2, 30 W", "a;b=c"]])).toBe(`${BOM}"PS1, 96 W; PS2, 30 W",a;b=c\r\n`);
  });

  it("reads back to the same cells", () => {
    const rows = [
      ["Location", "Note"],
      ['Bookcase, "left"', "first\r\nsecond"],
      ["", 'all of it: ",\n"" '],
    ];
    expect(parse(encodeCsv(rows).slice(1))).toEqual(rows);
  });
});
