import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { viewKey } from "./cameraRig";

describe("comparing views", () => {
  const camera = new PerspectiveCamera(36, 1.6, 0.05, 60);
  camera.position.set(2.2, 0.75, -2.2);
  camera.lookAt(2.5, 0.3, -3.1);
  const before = viewKey(camera);

  it("takes no notice of rounding", () => {
    // What the orbit controls do to a camera at rest, from one frame to the next.
    for (const flicker of [1.4e-17, -1.4e-17, 0]) {
      camera.quaternion.z += flicker;
      camera.position.x += flicker;
      expect(viewKey(camera)).toBe(before);
    }
  });

  it("notices the smallest movement and a new lens", () => {
    camera.position.x += 0.0002;
    expect(viewKey(camera)).not.toBe(before);
    camera.position.x -= 0.0002;
    expect(viewKey(camera)).toBe(before);
    camera.fov = 36.1;
    camera.updateProjectionMatrix();
    expect(viewKey(camera)).not.toBe(before);
  });
});
