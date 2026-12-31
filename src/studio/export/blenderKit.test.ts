import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { DEFAULT_OUTDOORS } from "../daylight/daylight";
import type { Moment, StudioDocument } from "../model/types";
import { kitFiles, momentKey, packKit, type BlenderKitInput, type KitPictures } from "./blenderKit";
import { buildLightsFile, type LightsFile } from "./lightsFile";
import OPEN_IN_BLENDER from "./open_in_blender.py?raw";
import { exportIesFiles, safeFileName } from "./sceneFiles";
import { kitInput, template } from "./testRoom";

const glb = new Uint8Array([103, 108, 84, 70]);
/** A picture for every time of day in the lighting scenes, that of the one on screen first, as the app draws them. */
const picturesOf = ({ document }: BlenderKitInput): NonNullable<KitPictures["backdrops"]> => {
  const { scenes, activeSceneId, view } = document;
  const first = scenes.filter(({ id }) => id === activeSceneId);
  const moments = new Map([...first, ...scenes].map(({ outdoors = view.outdoors }) => [momentKey(outdoors), outdoors]));
  return new Map([...moments.keys()].map((key, i) => [key, { jpeg: new Uint8Array([255, 216, 255, i]), white: 10 ** i, color: [0.2, 0.3, 0.5] }]));
};
const textOf = (input: BlenderKitInput) =>
  Object.fromEntries(Object.entries(kitFiles(input, { glb, backdrops: picturesOf(input) })).map(([path, data]) => [path, strFromU8(data)]));
/** The room with one time of day for all lighting scenes. */
const allAt = (document: StudioDocument, outdoors: Moment): StudioDocument => ({
  ...document,
  view: { ...document.view, outdoors },
  scenes: document.scenes.map(({ outdoors: _, ...scene }) => scene),
});

describe("Blender kit", () => {
  const input = { ...kitInput(template("great-room")), exposure: 0.0234 };
  const files = textOf(input);

  it("holds the room, the lights, the script and the notes", () => {
    const { files: ies } = exportIesFiles(input.document, input.plan);
    expect(ies.length).toBeGreaterThan(3);
    expect(Object.keys(files).sort()).toEqual(
      [
        ...["README.txt", "UNITY-UNREAL.txt", "lights.json", "open_in_blender.py", "scene.glb"],
        ...["exterior.jpg", "exterior-2.jpg", "exterior-3.jpg"],
        ...ies.map(({ file }) => `ies/${file}`),
      ].sort(),
    );
  });

  it("gives every lighting scene the view outside at its own time", () => {
    const { scenes, scene } = JSON.parse(files["lights.json"]) as LightsFile;
    const fileOf = (name: string) => scenes.find((item) => item.name === name)?.backdrop?.file;
    // The one on screen has the plain name, and scenes at the same time share a picture.
    expect(fileOf(scene)).toBe("exterior.jpg");
    expect(fileOf("Movie")).toBe("exterior.jpg");
    expect(fileOf("Late night")).toBe("exterior-2.jpg");
    expect(fileOf("Afternoon")).toBe("exterior-3.jpg");
    for (const { backdrop } of scenes) expect(Object.keys(files)).toContain(backdrop?.file);
  });

  it("packs into a zip that unpacks to the same files", () => {
    const made = kitFiles(input, { glb, backdrops: picturesOf(input) });
    const opened = unzipSync(packKit(made));
    expect(Object.keys(opened).sort()).toEqual(Object.keys(made).sort());
    for (const [path, data] of Object.entries(made)) expect(opened[path]).toEqual(data);
    // Plain letters unpack the same everywhere.
    for (const path of Object.keys(opened)) {
      expect(path).toMatch(/^[\x20-\x7e]+$/);
      for (const part of path.split("/")) expect(safeFileName(part, { maxLength: 104 })).toBe(part);
    }
  });

  it("lists lights whose IES files are in the kit", () => {
    const lights = JSON.parse(files["lights.json"]) as LightsFile;
    const { scenes: _, ...rest } = buildLightsFile(input);
    expect(lights).toMatchObject(rest);
    for (const { ies } of [...lights.fixtures, ...lights.runs]) expect(files[ies?.file ?? ""]).toContain("TILT=NONE");
    // People read this file too: a position is one line.
    expect(files["lights.json"]).toMatch(/"position": \[-?[\d.]+, -?[\d.]+, -?[\d.]+\]/);
  });

  it("writes names that Python and Blender can use, whatever is in them", () => {
    const document = template("great-room");
    const names = ['"; import os #', "C:\\new\\ud83d", "Tom\u2019s \u591c \ud83d\ude00", "[\n1,\n2\n]"];
    const scenes = document.scenes.map((scene, i) => ({ ...scene, name: names[i % names.length] }));
    // A name cut short in the middle of an emoji.
    const cut = "Den \ud83d\ude00".slice(0, 5);
    const text = textOf({ ...kitInput({ ...document, name: cut, scenes }), exposure: 0.01 })["lights.json"];
    expect(text).not.toMatch(/(?<!\\)(\\\\)*\\ud[89a-f]/);
    const lights = JSON.parse(text) as LightsFile;
    expect(lights.room.name).toBe("Den \ufffd");
    expect(lights.scenes.map(({ name }) => name)).toEqual(scenes.map(({ name }) => name));
  });

  it("leaves the view outside out when it can't be drawn", () => {
    const bare = kitFiles(input, { glb });
    expect(Object.keys(bare).filter((path) => path.startsWith("exterior"))).toEqual([]);
    expect((JSON.parse(strFromU8(bare["lights.json"])) as LightsFile).scenes.map(({ backdrop }) => backdrop)).toEqual(input.document.scenes.map(() => null));
  });

  it("explains itself briefly", () => {
    const readme = files["README.txt"];
    const sentences = readme.split(/[.](?=\s|$)/).filter((part) => part.trim());
    expect(sentences.length).toBeGreaterThanOrEqual(3);
    expect(sentences.length).toBeLessThanOrEqual(6);
    for (const name of ["open_in_blender.py", "lights.json", "UNITY-UNREAL.txt", "LIGHTING_SCENE", "VIEW"]) expect(readme).toContain(name);
    for (const text of [readme, files["UNITY-UNREAL.txt"]]) {
      expect(text).not.toMatch(/[!\u2013\u2014]/);
      // Notepad on older Windows needs both characters at the end of a line.
      expect(text).not.toMatch(/[^\r]\n/);
    }
  });
});

describe("open_in_blender.py", () => {
  it("is plain text that opens the files next to it", () => {
    expect(OPEN_IN_BLENDER).toMatch(/^[\n\x20-\x7e]+$/);
    expect(OPEN_IN_BLENDER).toContain('"scene.glb"');
    expect(OPEN_IN_BLENDER).toContain('"lights.json"');
    expect(OPEN_IN_BLENDER).toContain('if __name__ == "__main__":');
    expect(OPEN_IN_BLENDER).toMatch(/^LUMENS_PER_WATT = 683\.0$/m);
  });

  it("doesn't mix tabs or trailing spaces into its indentation", () => {
    for (const line of OPEN_IN_BLENDER.split("\n")) {
      expect(line).not.toMatch(/\t|\s$/);
      if (line.trim()) expect((/^ */.exec(line) ?? [""])[0].length % 4, line).toBe(0);
    }
  });

  it("reads only what lights.json has", () => {
    // At this time the sun shines in.
    const day = allAt(template("great-room"), { ...DEFAULT_OUTDOORS, time: 15 * 60 });
    const lights = buildLightsFile({ ...kitInput(day), backdrop: () => ({ file: "exterior.jpg", white: 1, color: [1, 1, 1] }) });
    const keys = (value: unknown) => (value && typeof value === "object" ? Object.keys(value) : []);
    const light = [...keys(lights.fixtures[0]), ...keys(lights.runs[0])];
    const known: Record<string, string[]> = {
      data: keys(lights),
      room: keys(lights.room),
      window: keys(lights.windows[0]),
      exposure: keys(lights.exposure),
      reference: keys(lights.fixtures[0].ies),
      opening: keys(lights.fixtures[0].opening),
      // The script numbers the scenes in its own copy.
      lighting: [...keys(lights.scenes[0]), "number"],
      item: [...keys(lights.scenes[0]), ...keys(lights.fixtures[0]), "number"],
      sun: keys(lights.scenes[0].sun),
      view: [...keys(lights.views[0]), ...keys(lights.scenes[0].backdrop)],
      part: keys(Object.values(lights.scenes[0].windows)[0].low),
      state: keys(Object.values(lights.scenes[0].lights)[0]),
      // The script adds the brightness of the lens to its own copy of a light.
      entry: [...light, ...keys(lights.fixtures[0].lens), "ies_lumens"],
    };
    let checked = 0;
    for (const [, owner, key] of OPEN_IN_BLENDER.matchAll(/\b(\w+)\["(\w+)"\]/g)) {
      if (!known[owner]) continue;
      expect(known[owner], `${owner}["${key}"]`).toContain(key);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(50);
    for (const [, key] of OPEN_IN_BLENDER.matchAll(/data\["(?:camera|room)"\]\["(\w+)"\]/g)) {
      expect([lights.camera, lights.room].flatMap(keys)).toContain(key);
    }
  });
});
