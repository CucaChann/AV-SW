import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { FINISHES } from "../scene/finishes";
import { MICRO_TILE } from "../scene/micro";
import { coarseTextures, DetailPictures, FineLayers, metresPerTurn, packLayer } from "./detail";

/** A wall two metres in front of the camera, with a corner every ten centimetres. */
const wall = (texture: string, x = 0, z = -2) => ({
  texture,
  positions: Float32Array.from({ length: 21 * 21 * 3 }, (_, i) => {
    const corner = Math.floor(i / 3);
    return [x - 1 + (corner % 21) * 0.1, Math.floor(corner / 21) * 0.1 - 1, z][i % 3];
  }),
});

describe("textures too coarse for a view", () => {
  const camera = new PerspectiveCamera(50, 1.6, 0.05, 60);
  const height = 1000;

  it("are those close to the camera", () => {
    // A pixel of the usual picture is 1.7 mm here. The screen shows one tenth of that from close by.
    expect(coarseTextures([wall("oak-wide-plank", 0, -0.4)], camera, height)).toEqual(["oak-wide-plank"]);
    expect(coarseTextures([wall("oak-wide-plank", 0, -9)], camera, height)).toEqual([]);
  });

  it("are more in a larger picture", () => {
    const far = [wall("oak-wide-plank", 0, -3)];
    expect(coarseTextures(far, camera, 500)).toEqual([]);
    expect(coarseTextures(far, camera, 4000)).toEqual(["oak-wide-plank"]);
  });

  it("don't count behind the camera or beside the picture", () => {
    expect(coarseTextures([wall("oak-wide-plank", 0, 0.4), wall("limestone", 9, -0.5)], camera, height)).toEqual([]);
  });

  it("come in the order of what they fill", () => {
    // One wall right ahead, and only the edge of the other.
    const [ahead, beside] = [wall("limestone", 0, -0.9), wall("oak-wide-plank", 1.4, -0.9)];
    expect(coarseTextures([beside, ahead], camera, height)).toEqual(["limestone", "oak-wide-plank"]);
    // Many pieces with the same texture count together.
    expect(coarseTextures([ahead, ...Array.from({ length: 19 }, () => beside)], camera, height)[0]).toBe("oak-wide-plank");
  });
});

describe("sharper pictures", () => {
  const file = new Uint8Array(8).fill(128);
  /** Answers when told to. */
  const shelf = () => {
    const asked: string[] = [];
    const answers = new Map<string, (found: boolean) => void>();
    let changes = 0;
    const layers = new FineLayers("/x/", 1, () => (changes += 1), (url) => {
      asked.push(url);
      return new Promise((resolve, reject) => answers.set(url.split("/")[3], (found) => (found ? resolve(file) : reject(new Error("missing")))));
    });
    const answer = async (id: string, found = true) => {
      answers.get(id)!(found);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    return { layers, asked, answer, changes: () => changes };
  };

  it("reach every material with the texture when they arrive", async () => {
    const { layers, asked, answer, changes } = shelf();
    const [one, two, other] = [layers.uniforms("limestone", 1), layers.uniforms("limestone", 0.5), layers.uniforms("linen-natural", 1)];
    const before = one.uFine.value;
    layers.want(["limestone"]);
    expect(asked).toEqual(["/x/textures/limestone/fine.webp"]);
    expect(layers.busy).toBe(true);
    let ready = false;
    void layers.whenReady().then(() => (ready = true));
    await answer("limestone");
    expect(ready).toBe(true);
    expect(changes()).toBe(1);
    expect(one.uFine.value).not.toBe(before);
    expect(two.uFine.value).toBe(one.uFine.value);
    expect(other.uFine.value).toBe(before);
    // A material made later has it from the start.
    expect(layers.uniforms("limestone", 1).uFine.value).toBe(one.uFine.value);
    // Relief as weak as the material's own.
    expect(two.uFineAmount.value.y).toBeCloseTo(one.uFineAmount.value.y / 2, 9);
  });

  it("stay while there is room, and make place for others", async () => {
    const { layers, asked, answer } = shelf();
    const uniforms = layers.uniforms("limestone", 1);
    const none = uniforms.uFine.value;
    const others = ["oak-wide-plank", "linen-natural", "walnut-veneer", "brick-white"];
    layers.want(["limestone"]);
    await answer("limestone");
    layers.want(others);
    for (const id of others) await answer(id);
    expect(uniforms.uFine.value).not.toBe(none);
    expect([...layers.sharpest(3).keys()]).toEqual(others.slice(0, 3));
    layers.want(["velvet-deep"]);
    expect(uniforms.uFine.value).toBe(none);
    // Asked for again: it has to come again.
    layers.want(["limestone"]);
    expect(asked.filter((url) => url.includes("limestone"))).toHaveLength(2);
  });

  it("are given up when the file is missing, without asking again", async () => {
    const { layers, asked, answer, changes } = shelf();
    layers.want(["limestone"]);
    await answer("limestone", false);
    expect(layers.busy).toBe(false);
    expect(changes()).toBe(1);
    layers.want(["limestone"]);
    expect(asked).toHaveLength(1);
    expect(layers.sharpest(3).size).toBe(0);
  });

  it("have tone and height side by side, from the bottom row up", () => {
    // Two pixels wide: tone 1 2 / 3 4 above, height 5 6 / 7 8 below.
    const gray = Uint8ClampedArray.from([1, 2, 3, 4, 5, 6, 7, 8].flatMap((value) => [value, value, value, 255]));
    expect([...packLayer(gray, 2)]).toEqual([3, 7, 4, 8, 1, 5, 2, 6]);
  });
});

describe("structure on materials", () => {
  it("has its real size whatever the texture coordinates are", () => {
    const pictures = new DetailPictures(1);
    const micro = { kind: "weave", slope: 0.1, rough: 0, tone: 0 } as const;
    expect(pictures.uniforms({ micro }).uDetailTurns.value.x).toBeCloseTo(1 / MICRO_TILE.weave[0], 6);
    expect(pictures.uniforms({ micro }, 0.25).uDetailTurns.value.y).toBeCloseTo(0.25 / MICRO_TILE.weave[1], 6);
    // Two metres by half a metre, covered by the picture once.
    const positions = [0, 0, 0, 2, 0, 0, 2, 0.5, 0, 0, 0.5, 0];
    expect(metresPerTurn(positions, [0, 0, 1, 0, 1, 1, 0, 1], [0, 1, 2, 0, 2, 3])).toBeCloseTo(1, 9);
    expect(metresPerTurn(positions, [0, 0, 4, 0, 4, 1, 0, 1], [0, 1, 2, 0, 2, 3])).toBeCloseTo(0.5, 9);
    expect(metresPerTurn(positions, new Array<number>(8).fill(0), [0, 1, 2, 0, 2, 3])).toBe(1);
  });

  it("is on every finish that people see", () => {
    for (const finish of FINISHES) expect(finish.micro ?? finish.clouds, finish.id).toBeDefined();
  });
});
