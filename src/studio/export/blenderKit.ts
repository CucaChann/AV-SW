/**
 * A folder that rebuilds the room in Blender: the 3D file, the light list, the
 * IES files and a script that puts them together. scene.glb also opens in Unity
 * and Unreal by itself.
 */
import { strToU8, zipSync, type Zippable } from "fflate";
import type { Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ExteriorView } from "../engine/exterior";
import type { Exterior } from "../model/types";
import { buildExportScene, type ExportSceneInput } from "./exportScene";
import { exportGlb } from "./glb";
import { buildLightsFile, type ExportCamera, type LightsFile } from "./lightsFile";
import { soundJson } from "./names";
import OPEN_IN_BLENDER from "./open_in_blender.py?raw";
import { exportIesFiles } from "./sceneFiles";

export type BlenderKitInput = ExportSceneInput & {
  /** The view on screen; it becomes the first camera. */
  camera: ExportCamera;
  /**
   * How bright the app shows 1 cd/m2 right now (the engine's `currentExposure`),
   * so the render starts out as bright as the picture on screen. Without it the
   * script takes a quick test picture and works out its own.
   */
  exposure?: number | null;
};

/** Files made in the browser that the rest of the kit refers to. */
export type KitPictures = {
  glb: Uint8Array;
  /** The view outside, wrapped once around the horizon. */
  backdrop?: { jpeg: Uint8Array; brightness: number } | null;
  /** Names of furniture that couldn't be exported. */
  missing?: string[];
};

const README = `Unzip this folder before you do anything else.

Open Blender 4.2 or newer, go to the Scripting tab, choose Open, pick open_in_blender.py from this folder and press Run Script (the triangle).

The room appears with its finishes, cameras and lights; press F12 to render it.

To see another lighting scene or saved view, type its name between the quotes after LIGHTING_SCENE or VIEW near the top of the script and run it again; your other changes stay.

Every light has the lumens, color and beam from the design: watts in Blender are lumens divided by 683, and beam shapes come from the ies folder.

lights.json lists every light in plain numbers and says which ones are estimates, and UNITY-UNREAL.txt explains how to use scene.glb in Unity or Unreal.
`;

const GAME_ENGINES = `scene.glb in Unity and Unreal

Unity: install the glTFast package (com.unity.cloud.gltfast) in the Package Manager, then drag scene.glb into your Assets folder.
Unreal: drag scene.glb into the Content Browser. The built-in importer reads it.

What comes along
- The room, millwork, furniture and fixtures at real size, in metres, with readable names.
- Finishes with their color, relief and gloss pictures.
- One spot or point light per fixture, with its color, aim and center brightness in candela, dimmed as in the lighting scene you exported.
- Lenses, shades and linear lights that glow, in cd/m2.

What doesn't
- Beam shapes. Spot lights have the right brightness and width but a plain round edge. For the real beam, assign the matching file from the ies folder as the light's IES profile (Unreal, or HDRP in Unity) and take the lumens from lights.json.
- Light from linear lights. Place a rectangle light along each one. lights.json has its ends, direction, lumens and color.
- Sky light through windows. lights.json has the size, position and lux of each window.

Walls and ceiling have one side, toward the room, so you can look in from outside. If the sun shines through them, set Cast Shadows to Two Sided (Unity) or turn on Shadow Two Sided (Unreal) for the objects in Room.

If everything looks white, lower the exposure: these lights use real values, and rooms are far darker than daylight.
`;

/** Notepad on older Windows shows everything on one line without the extra character. */
const plainText = (text: string) => strToU8(text.replace(/\n/g, "\r\n"));

/** One line per value, but positions and colors stay together. */
function readableJson(value: LightsFile) {
  // Text inside JSON never holds a real line break, so names can't match this.
  return `${soundJson(JSON.stringify(value, null, 2)).replace(/\[\n\s+([-\d.e,\s]+?)\n\s+\]/g, (_, numbers: string) => `[${numbers.replace(/\s+/g, " ")}]`)}\n`;
}

/** Every file of the kit by its path. */
export function kitFiles(input: BlenderKitInput, { glb, backdrop, missing }: KitPictures): Record<string, Uint8Array> {
  const { document, plan, camera, exposure, averages } = input;
  const ies = exportIesFiles(document, plan);
  const lights: LightsFile = buildLightsFile({
    document,
    plan,
    camera,
    exposure,
    averages,
    ies,
    missing,
    backdrop: backdrop ? { file: "exterior.jpg", brightness: Number(backdrop.brightness.toPrecision(4)) } : null,
  });
  return {
    "README.txt": plainText(README),
    "open_in_blender.py": strToU8(OPEN_IN_BLENDER),
    "scene.glb": glb,
    "lights.json": strToU8(readableJson(lights)),
    ...(backdrop ? { "exterior.jpg": backdrop.jpeg } : {}),
    "UNITY-UNREAL.txt": plainText(GAME_ENGINES),
    ...Object.fromEntries(ies.files.map(({ file, text }) => [`ies/${file}`, strToU8(text)])),
  };
}

export function packKit(files: Record<string, Uint8Array>): Uint8Array<ArrayBuffer> {
  const entries: Zippable = {};
  // Pictures fill most of the 3D file and don't get smaller; packing them only takes time.
  for (const [path, data] of Object.entries(files)) entries[path] = [data, { level: /\.(glb|jpg)$/.test(path) ? 0 : 6 }];
  return zipSync(entries);
}

/** The whole kit as a .zip, and the furniture that couldn't be loaded for it. Runs in the browser, which draws the pictures. */
export async function buildBlenderKit(input: BlenderKitInput): Promise<{ file: Uint8Array<ArrayBuffer>; missing: string[] }> {
  const { scene, missing, dispose } = await buildExportScene(input);
  try {
    const glb = await exportGlb(scene);
    const backdrop = await exteriorPicture(input.document.view.exterior);
    return { file: packKit(kitFiles(input, { glb, backdrop, missing })), missing };
  } finally {
    dispose();
  }
}

/** Painting the view takes a moment and it never changes, so each one is made once. */
const exteriorPictures = new Map<Exterior, KitPictures["backdrop"]>();

/** Null leaves the picture out of the kit; the script then paints a plain sky. */
async function exteriorPicture(exterior: Exterior): Promise<KitPictures["backdrop"]> {
  const known = exteriorPictures.get(exterior);
  if (known) return known;
  const picture = await paintExterior(exterior).catch(() => null);
  if (picture) exteriorPictures.set(exterior, picture);
  return picture;
}

/** The app's own view through the windows. */
async function paintExterior(exterior: Exterior): Promise<KitPictures["backdrop"]> {
  if (typeof document === "undefined") return null;
  const view = new ExteriorView();
  try {
    view.set(exterior);
    view.setExposure(1);
    const { map, color } = view.mesh.material;
    const canvas = map?.image as HTMLCanvasElement | undefined;
    const blob = canvas && (await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92)));
    return blob ? { jpeg: new Uint8Array(await blob.arrayBuffer()), brightness: color.r } : null;
  } finally {
    view.dispose();
  }
}

/** Loads furniture files for an export. Each file is read once, and a missing one gives null. */
export function modelFiles(assetBase: string): (id: string) => Promise<Object3D | null> {
  const loader = new GLTFLoader();
  const known = new Map<string, Promise<Object3D | null>>();
  return (id) => {
    let model = known.get(id);
    if (!model) {
      model = loader.loadAsync(`${assetBase}models/${encodeURIComponent(id)}.glb`).then(({ scene }) => scene, () => null);
      known.set(id, model);
    }
    return model;
  };
}
