import { afterEach, describe, expect, it, vi } from "vitest";
import projectWindow from "../../src-tauri/capabilities/default.json";
import studioWindow from "../../src-tauri/capabilities/light-studio.json";
import { openLightStudio } from "./studioWindow";

const desktop = vi.hoisted(() => ({ isTauri: vi.fn(() => true), getByLabel: vi.fn(async (): Promise<unknown> => null), opened: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: desktop.isTauri }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: class {
    static getByLabel = desktop.getByLabel;
    constructor(label: string, options: unknown) {
      desktop.opened(label, options);
    }
    async once(event: string, heard: () => void) {
      if (event === "tauri://created") heard();
    }
  },
}));

describe("the Light Studio window", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("lets rooms and IES files be dropped on the page", async () => {
    await openLightStudio();
    // Tauri's own drop handling is on by default, and then the page never hears of a dropped file.
    expect(desktop.opened).toHaveBeenCalledWith("light-studio", expect.objectContaining({ url: "studio.html", dragDropEnabled: false }));
  });

  it("comes to the front when it is open already", async () => {
    const window = { unminimize: vi.fn(), setFocus: vi.fn() };
    desktop.getByLabel.mockResolvedValueOnce(window);
    await openLightStudio();
    expect(window.setFocus).toHaveBeenCalled();
    expect(desktop.opened).not.toHaveBeenCalled();
  });

  it("is a new tab in the browser", async () => {
    desktop.isTauri.mockReturnValueOnce(false);
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    await openLightStudio();
    expect(open).toHaveBeenCalledWith("studio.html", "_blank", "noopener");
    expect(desktop.opened).not.toHaveBeenCalled();
  });
});

describe("links to outside pages in the desktop app", () => {
  it.each([projectWindow, studioWindow])("may open in the normal browser from $windows", ({ permissions }) => {
    expect(permissions).toEqual(expect.arrayContaining(["opener:allow-open-url", "opener:allow-default-urls"]));
  });
});
