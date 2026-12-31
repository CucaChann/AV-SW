import { describe, expect, it } from "vitest";
import { feet, inches } from "../model/units";
import {
  inchesOf,
  lengthText,
  lightList,
  piecesFor,
  preciseLengthText,
  roundTo,
  sentences,
  sortTags,
  tagList,
  typeMark,
  wholeFeet,
  wholePieces,
  wordList,
  zoneLabel,
} from "./format";

describe("lengths", () => {
  it("keeps floating-point noise out of whole feet", () => {
    // 24.0000001 in is a 24 in shelf that went through metres: 2 ft, not 3.
    expect(wholeFeet(24.0000001)).toBe(2);
    expect(wholeFeet(inchesOf(inches(24.0000001)))).toBe(2);
    expect(wholeFeet(inchesOf(0.1 + 0.2 + 0.3096))).toBe(2);
    // A real tenth of an inch over needs another foot.
    expect(wholeFeet(24.1)).toBe(3);
    expect(wholeFeet(0)).toBe(0);
  });

  it("buys n feet for n feet, however the length was added up", () => {
    let summed = 0;
    for (let n = 1; n <= 300; n += 1) {
      summed += feet(1);
      expect(wholeFeet(inchesOf(feet(n)))).toBe(n);
      expect(wholeFeet(inchesOf(summed))).toBe(n);
      expect(wholeFeet(inchesOf(feet(n)) + 0.01)).toBe(n + 1);
    }
  });

  it("gives a length one value wherever it is in the room", () => {
    // 24 1/16 in is 24.0625 in, halfway between two thousandths, where noise from the position would decide.
    for (let sixteenths = 1; sixteenths < 768; sixteenths += 2) {
      const length = inches(12 + sixteenths / 16);
      const places = Array.from({ length: 81 }, (_, index) => inches(index - 40));
      expect(new Set(places.map((at) => inchesOf(at + length / 2 - (at - length / 2)))).size).toBe(1);
    }
    expect(inchesOf(inches(24.0625))).toBe(24.063);
  });

  it("counts pieces", () => {
    // 240 / 98 = 2.45, so 3; 196 / 98 is exactly 2.
    expect(piecesFor(240, 98)).toBe(3);
    expect(piecesFor(196.0000001, 98)).toBe(2);
    expect(piecesFor(5, 98)).toBe(1);
  });

  it("counts how many pieces of one size fit", () => {
    // Three pieces of 103.78 in are 311.34 in, though plain division gives 2.9999999999999996.
    expect(wholePieces(311.34, 103.78)).toBe(3);
    expect(wholePieces(311.33, 103.78)).toBe(2);
    expect(wholePieces(5, 12)).toBe(0);
  });

  it("writes sixteenths or millimetres", () => {
    // 27.1875 in = 27 3/16 in = 690.56 mm.
    expect(lengthText(27.1875, "imperial")).toBe('27 3/16"');
    expect(lengthText(27.1875, "metric")).toBe("691 mm");
    // 72.98 in prints as 73" in sixteenths; the finer form shows the difference. 72.98 x 25.4 = 1853.69.
    expect(lengthText(72.98, "imperial")).toBe('73"');
    expect(preciseLengthText(72.98, "imperial")).toBe('72.98"');
    expect(preciseLengthText(72.98, "metric")).toBe("1853.7 mm");
  });

  it("rounds halves up where the computer stores them a hair low", () => {
    expect(roundTo(2.675, 2)).toBe(2.68);
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(44.55, 1)).toBe(44.6);
    expect(roundTo(44.549, 1)).toBe(44.5);
  });
});

describe("marks and lists", () => {
  it("skips I and O in type marks", () => {
    const marks = Array.from({ length: 50 }, (_, index) => typeMark(index));
    expect(marks.slice(0, 10)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "J", "K"]);
    expect(marks.slice(12, 15)).toEqual(["N", "P", "Q"]);
    // 24 letters are left, so Z is the 24th and AA comes next; BA is the 49th.
    expect([marks[23], marks[24], marks[47], marks[48]]).toEqual(["Z", "AA", "AZ", "BA"]);
    expect(marks.join("")).not.toMatch(/[IO]/);
    expect(new Set(marks).size).toBe(50);
  });

  it("shortens marks that follow each other", () => {
    expect(sortTags(["D10", "D2", "D1"])).toEqual(["D1", "D2", "D10"]);
    expect(tagList(["D10", "D2", "D1", "D3"])).toBe("D1 to D3, D10");
    expect(tagList(["D1", "D2"])).toBe("D1, D2");
    expect(tagList(["L1", "D1", "D2", "D3", "D3", ""])).toBe("D1 to D3, L1");
    expect(tagList(["Left", "Right"])).toBe("Left, Right");
    expect(tagList(["D1", " "])).toBe("D1");
    expect(tagList([])).toBe("");
  });

  it("counts lights without a mark where every light has to be named", () => {
    expect(lightList(["D2", "D1", "D3"])).toBe("D1 to D3");
    expect(lightList(["D1", "", " "])).toBe("D1 and 2 unmarked lights");
    expect(lightList([""])).toBe("1 unmarked light");
    expect(lightList([])).toBe("");
  });

  it("has a name for every zone", () => {
    const zone = { id: "z", control: "phase" as const };
    expect(zoneLabel({ ...zone, name: " Cove\nnorth " })).toBe("Cove north");
    expect(zoneLabel({ ...zone, name: " " })).toBe("Unnamed zone");
    expect(zoneLabel(null)).toBe("No zone");
  });

  it("joins words and notes", () => {
    expect(wordList([])).toBe("");
    expect(wordList(["a"])).toBe("a");
    expect(wordList(["a", "b"])).toBe("a and b");
    expect(wordList(["a", "b", "c"])).toBe("a, b and c");
    expect(sentences(["L1", "Is this right?", "Done."])).toBe("L1. Is this right? Done.");
    expect(sentences([])).toBe("");
  });
});
