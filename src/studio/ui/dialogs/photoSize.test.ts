import { describe, expect, it } from "vitest";
import { photoSize, roughTime, uniqueNames } from "./PhotoDialog";

describe("photo size", () => {
  it("gives the longest side the size asked for, upright or not", () => {
    expect(photoSize(16 / 9, 3840)).toEqual({ width: 3840, height: 2160 });
    expect(photoSize(9 / 16, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(photoSize(1, 2560)).toEqual({ width: 2560, height: 2560 });
  });

  it("keeps both sides even", () => {
    const { width, height } = photoSize(1.4371, 1920);
    expect([width % 2, height % 2]).toEqual([0, 0]);
  });
});

describe("time a photo takes", () => {
  it("is rounded to what a person would say", () => {
    expect([3, 12, 41, 58, 80, 200, 3500, 5400].map(roughTime)).toEqual([
      "a few seconds",
      "about 10 seconds",
      "about 40 seconds",
      "about a minute",
      "about a minute",
      "about 3 minutes",
      "about 58 minutes",
      "about 1.5 hours",
    ]);
  });
});

describe("names of several photos", () => {
  it("never take each other's place", () => {
    expect(uniqueNames(["room-sofa.jpg", "room-bar.jpg", "room-sofa.jpg", "room-sofa.jpg", "room-sofa-2.jpg"])).toEqual([
      "room-sofa.jpg",
      "room-bar.jpg",
      "room-sofa-2.jpg",
      "room-sofa-3.jpg",
      "room-sofa-2-2.jpg",
    ]);
  });
});
