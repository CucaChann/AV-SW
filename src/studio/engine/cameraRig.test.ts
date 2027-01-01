import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import type { Room, Vec3 } from "../model/types";
import { CameraRig, viewKey, type CameraPose } from "./cameraRig";

/** Enough of a canvas for the controls to listen to. */
const canvas = () => {
  const listeners = { addEventListener() {}, removeEventListener() {} };
  return { ...listeners, style: {}, clientHeight: 800, ownerDocument: listeners } as unknown as HTMLElement;
};
const finishes = { floor: "a", ceiling: "b", north: "c", east: "c", south: "c", west: "c" };
const room: Room = { width: 6, depth: 4, height: 2.7, ceiling: { type: "flat" }, finishes, baseboard: true };
const rigFor = (aspect: number) => {
  const rig = new CameraRig(canvas(), () => {});
  rig.setRoom(room);
  rig.setAspect(aspect);
  return rig;
};
const rounded = ({ position, target, fov }: CameraPose) => ({ position: position.map((v) => Number(v.toFixed(4))), target: target.map((v) => Number(v.toFixed(4))), fov });

describe("the view of another picture", () => {
  const corner: CameraPose = { position: [2, 1.2, 1.5], target: [-1, 1, -1], fov: 40 };

  it.each([1.6, 0.5])("goes on where it was, in a picture %s times as wide as it is high", (aspect) => {
    const before = rigFor(aspect);
    before.jumpTo(corner);
    const after = rigFor(aspect);
    after.follow(before);
    expect(after.mode).toBe("orbit");
    expect(viewKey(after.camera)).toBe(viewKey(before.camera));
    expect(rounded(after.pose())).toEqual(corner);
  });

  it("goes on walking, and looking up", () => {
    const before = rigFor(1.6);
    before.setMode("walk");
    before.jumpTo({ position: [1, 1.6, 1], target: [0.5, 2.1, 0.4], fov: 60 });
    const after = rigFor(1.6);
    after.follow(before);
    expect(after.mode).toBe("walk");
    expect(viewKey(after.camera)).toBe(viewKey(before.camera));
    // Both take the same step from there.
    for (const rig of [before, after]) {
      rig.setPad(0, 1);
      rig.update(0.05);
    }
    expect(viewKey(after.camera)).toBe(viewKey(before.camera));
  });

  it("keeps the part of the plan that is looked at", () => {
    const before = rigFor(1.6);
    before.setMode("plan");
    before.orthographic.position.x += 1.5;
    before.orthographic.zoom = 3;
    before.orthographic.updateProjectionMatrix();
    const after = rigFor(1.6);
    after.follow(before);
    expect(after.mode).toBe("plan");
    expect(viewKey(after.camera)).toBe(viewKey(before.camera));
  });
});

describe("a tall picture", () => {
  const view = { position: [2, 1.5, 1.5] as Vec3, target: [0, 1, 0] as Vec3, fov: 50 };

  it("has a wider lens, and a view saved from it doesn't get wider each time", () => {
    const rig = rigFor(0.5);
    rig.jumpTo(view);
    const shown = rig.perspective.fov;
    expect(shown).toBeGreaterThan(60);
    for (let i = 0; i < 3; i += 1) rig.jumpTo(rig.pose());
    expect(rig.perspective.fov).toBe(shown);
  });

  it("gets its lens when the screen is turned", () => {
    const rig = rigFor(1.6);
    rig.jumpTo(view);
    expect(rig.perspective.fov).toBe(50);
    rig.setAspect(0.5);
    expect(rig.perspective.fov).toBeGreaterThan(60);
    rig.setAspect(1.6);
    expect(rig.perspective.fov).toBe(50);
  });
});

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
