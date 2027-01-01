import { describe, expect, it } from "vitest";
import { kindsOf, notesOn } from "./rooms";

describe("what a room is for", () => {
  it("is all that its name says", () => {
    expect(kindsOf("Living room, kitchen").sort()).toEqual(["kitchen", "living"]);
    expect(kindsOf("Kitchen & dining").sort()).toEqual(["dining", "kitchen"]);
    expect(kindsOf("Primary bedroom")).toEqual(["bedroom"]);
    expect(kindsOf("Room 4")).toEqual(["other"]);
  });

  it("is what somebody said, where they said it", () => {
    expect(kindsOf("Room 4", "office")).toEqual(["office"]);
    expect(kindsOf("Kitchen", "dining")).toEqual(["dining"]);
  });
});

describe("notes", () => {
  const small = (name: string, what: string) => ({ name, what, tight: true });

  it("are one sentence for all rooms that miss the same thing", () => {
    expect(notesOn([small("Powder room", "more than a vanity")])).toEqual(["The powder room is too small for more than a vanity"]);
    expect(notesOn([small("Powder room", "a vanity"), small("Bath 2", "a vanity"), small("Study", "a desk")])).toEqual(["The powder room and Bath 2 are too small for a vanity", "The study is too small for a desk"]);
    expect(notesOn([{ name: "Dining room", what: "a dining table", tight: false }])).toEqual(["The dining room has no good place for a dining table"]);
  });

  it("read well for plans with names in capitals", () => {
    expect(notesOn([small("PRIMARY BEDROOM", "a bed")])).toEqual(["The primary bedroom is too small for a bed"]);
    expect(notesOn([small("BEDROOM 2", "a bed")])).toEqual(["Bedroom 2 is too small for a bed"]);
    expect(notesOn([small("MASTER BR", "a bed")])).toEqual(["The master BR is too small for a bed"]);
    expect(notesOn([small("W.I.C.", "shelves and rods"), small("WC", "a vanity")])).toEqual(["The W.I.C. is too small for shelves and rods", "The WC is too small for a vanity"]);
    expect(notesOn([small("GYM", ""), small("Spa", "")])).toEqual(["The gym and the spa stay empty: their names don't say what they are for"]);
    expect(notesOn([small("Salón", "a sofa")])).toEqual(["The salón is too small for a sofa"]);
  });

  it("say why a room stays empty", () => {
    expect(notesOn([small("Room 1", ""), small("Room 2", "")])).toEqual(["Room 1 and Room 2 stay empty: their names don't say what they are for"]);
  });
});
