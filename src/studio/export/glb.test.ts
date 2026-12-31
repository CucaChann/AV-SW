import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildExportScene } from "./exportScene";
import { exportGlb } from "./glb";
import { bareRoom, kitInput, template, withFixture } from "./testRoom";

type Json = {
  asset: { version: string };
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  scenes: Array<{ nodes: number[] }>;
  nodes: Array<{ name?: string; children?: number[]; extensions?: { KHR_lights_punctual?: { light: number } }; rotation?: number[] }>;
  meshes: Array<{ name?: string }>;
  images?: Array<{ mimeType?: string }>;
  extensions?: {
    KHR_lights_punctual?: {
      lights: Array<{ type: string; name: string; intensity: number; color: number[]; spot?: { innerConeAngle: number; outerConeAngle: number } }>;
    };
  };
};

/** Node has no FileReader, which the writer uses to read its own output back. */
class NodeFileReader {
  result: ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((data) => {
      this.result = data;
      this.onloadend?.();
    });
  }
}

function read(glb: Uint8Array): Json {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  expect(new TextDecoder().decode(glb.subarray(0, 4))).toBe("glTF");
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(glb.byteLength);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + view.getUint32(12, true)))) as Json;
}

describe("scene.glb", () => {
  beforeAll(() => void vi.stubGlobal("FileReader", NodeFileReader));
  afterAll(() => void vi.unstubAllGlobals());

  it("is a binary glTF with the five folders at the top", async () => {
    const { scene } = await buildExportScene(kitInput(template("great-room")));
    const json = read(await exportGlb(scene));
    expect(json.asset.version).toBe("2.0");
    expect(json.scenes[0].nodes.map((i) => json.nodes[i].name)).toEqual(["Room", "Millwork", "Furniture", "Fixtures", "Linear"]);
    expect(json.nodes.every(({ name }) => name)).toBe(true);
    expect(json.meshes.every(({ name }) => name)).toBe(true);
    // Programs that skip an extension still open the file.
    expect(json.extensionsRequired).toBeUndefined();
    expect(json.images?.some(({ mimeType }) => mimeType === "image/webp") ?? false).toBe(false);
  });

  it("opens everywhere, also when a name ends in half an emoji", async () => {
    const document = withFixture(bareRoom(), "generic-downlight");
    const half = "Den \ud83d";
    const { scene } = await buildExportScene(kitInput({
      ...document,
      name: half,
      zones: document.zones.map((zone) => ({ ...zone, name: half })),
      fixtures: document.fixtures.map((fixture) => ({ ...fixture, tag: half })),
    }));
    const text = JSON.stringify(read(await exportGlb(scene)));
    expect(text).toContain("Den \ufffd");
    expect(text).not.toMatch(/\\ud[89a-f]/);
  });

  it("carries spot lights in candela", async () => {
    const input = kitInput(withFixture(bareRoom(0.5), "generic-downlight", { lumens: 900, beamDeg: 40 }));
    const { scene } = await buildExportScene(input);
    const json = read(await exportGlb(scene));
    expect(json.extensionsUsed).toContain("KHR_lights_punctual");
    const lights = json.extensions?.KHR_lights_punctual?.lights ?? [];
    expect(lights).toHaveLength(1);
    const [{ type, intensity, color, spot }] = lights;
    expect(type).toBe("spot");
    expect(Math.max(...color)).toBeCloseTo(1, 6);
    const candela = intensity * (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]);
    expect(candela / (input.plan.fixtures[0].product.table.peak * 900 * 0.5)).toBeCloseTo(1, 3);
    expect(spot?.outerConeAngle).toBeLessThanOrEqual(Math.PI / 2);
    expect(spot?.innerConeAngle).toBeLessThan(spot?.outerConeAngle ?? 0);
    // One node holds the light, with nothing extra hanging below it.
    const [holder] = json.nodes.filter(({ extensions }) => extensions?.KHR_lights_punctual);
    expect(holder.name).toBe("D1 light");
    expect(holder.children).toBeUndefined();
  });
});
