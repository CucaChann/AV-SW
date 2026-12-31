/** Writes a three.js scene as one binary glTF file. */
import type { Object3D } from "three";
import { GLTFExporter, type GLTFExporterPlugin, type GLTFWriter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { soundJson } from "./names";

/** Larger pictures cost memory everywhere and show nothing more in a room. */
const MAX_PICTURE = 2048;

/** three.js names objects only; other programs also list shapes and pictures by name. */
function names(writer: GLTFWriter): GLTFExporterPlugin {
  // The file being written isn't part of the published types.
  const { json } = writer as unknown as { json: { images?: Array<{ name?: string }> } };
  return {
    writeMesh(mesh, definition) {
      if (mesh.name) definition.name = mesh.name;
    },
    writeTexture(texture, { source }) {
      const image = typeof source === "number" ? json.images?.[source] : undefined;
      if (image && texture.name) image.name = texture.name;
    },
  };
}

/** GLB with spot and point lights in candela (KHR_lights_punctual) and JPEG or PNG pictures. */
export async function exportGlb(scene: Object3D): Promise<Uint8Array<ArrayBuffer>> {
  const result = await new GLTFExporter().register(names).parseAsync(scene, { binary: true, trs: true, maxTextureSize: MAX_PICTURE });
  if (!(result instanceof ArrayBuffer)) throw new Error("The 3D file could not be written.");
  const file = new Uint8Array(result);
  // A header of 12 bytes, the length of the JSON and its kind, then the JSON itself.
  const json = file.subarray(20, 20 + new DataView(result).getUint32(12, true));
  json.set(new TextEncoder().encode(soundJson(new TextDecoder().decode(json))));
  return file;
}
