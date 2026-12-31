import { describe, expect, it } from "vitest";
import { photoSize } from "./PhotoDialog";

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
