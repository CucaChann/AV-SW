import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { CameraRig, viewKey, type CameraPose } from "./cameraRig";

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

describe("the lens on a screen that is taller than wide", () => {
  const view: CameraPose = { position: [4, 1.5, 2], target: [1, 1.3, 0], fov: 50 };
  /** A rig on a page that does nothing. */
  function rigOn(aspect: number) {
    const page: Record<string, unknown> = { addEventListener() {}, removeEventListener() {}, style: {}, getRootNode: () => page };
    page.ownerDocument = page;
    const rig = new CameraRig(page as unknown as HTMLElement, () => {});
    rig.setAspect(aspect);
    return rig;
  }

  it("is wider, and stays as it is when the view is kept and shown again", () => {
    const rig = rigOn(0.7);
    rig.jumpTo(view);
    const shown = rig.perspective.fov;
    expect(shown).toBeGreaterThan(55);
    for (let i = 0; i < 3; i += 1) rig.jumpTo(rig.pose());
    expect(rig.perspective.fov).toBeCloseTo(shown, 9);
    rig.flyTo({ ...view, position: [3, 1.5, 2] }, 1);
    rig.update(0);
    expect(rig.perspective.fov).toBeCloseTo(shown, 9);
  });

  it("goes back to the usual one when the screen is turned", () => {
    const rig = rigOn(0.7);
    rig.jumpTo(view);
    rig.setAspect(1.6);
    expect(rig.perspective.fov).toBeCloseTo(50, 9);
    expect(rig.pose().fov).toBe(50);
  });
});
