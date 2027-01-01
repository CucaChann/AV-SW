import { describe, expect, it } from "vitest";
import { isWet, roomKind } from "./roomKind";

describe("roomKind", () => {
  it.each([
    ["Great Room", "living"],
    ["FAMILY RM", "living"],
    ["Media Room", "living"],
    ["Kitchen", "kitchen"],
    ["Dining", "dining"],
    ["Primary Bedroom", "bedroom"],
    ["BED 2", "bedroom"],
    ["Primary Bath", "bath"],
    ["Powder", "bath"],
    ["W.I.C.", "closet"],
    ["Walk-in Closet", "closet"],
    ["Foyer", "hall"],
    ["Stair", "stair"],
    ["Study", "office"],
    ["Laundry", "laundry"],
    ["2 Car Garage", "garage"],
    ["Terrace", "outdoor"],
    ["Sala", "living"],
    ["Cocina", "kitchen"],
    ["Recámara 1", "bedroom"],
    ["Baño", "bath"],
    ["Livingroom", "living"],
    ["DININGROOM", "dining"],
    ["Mudroom", "laundry"],
    ["Bedrooms", "bedroom"],
    ["Dinning room", "dining"],
    ["Kichen", "kitchen"],
    ["Bedrooom 2", "bedroom"],
    ["Bathrom", "bath"],
    ["CL", "closet"],
    ["M.BR", "bedroom"],
    ["PWDR", "bath"],
    ["Room 4", "other"],
    ["Ballroom", "other"],
    ["", "other"],
  ])("knows what %s is for", (name, kind) => {
    expect(roomKind(name)).toBe(kind);
  });

  it("keeps wood out of wet rooms", () => {
    expect(isWet(roomKind("Bath 2"))).toBe(true);
    expect(isWet(roomKind("Laundry"))).toBe(true);
    expect(isWet(roomKind("Bedroom"))).toBe(false);
  });
});
