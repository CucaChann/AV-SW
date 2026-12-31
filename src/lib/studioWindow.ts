import { isTauri } from "@tauri-apps/api/core";

const LABEL = "light-studio";
const PAGE = "studio.html";

/** Opens Light Studio next to the project: a window of its own in the desktop app, a new tab in the browser. */
export async function openLightStudio(): Promise<void> {
  if (!isTauri()) {
    window.open(PAGE, "_blank", "noopener");
    return;
  }
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const existing = await WebviewWindow.getByLabel(LABEL);
  if (existing) {
    await existing.unminimize();
    await existing.setFocus();
    return;
  }
  const opened = new WebviewWindow(LABEL, {
    url: PAGE,
    title: "Light Studio",
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    // Otherwise Tauri takes dropped files itself and the page never hears of a room or IES file.
    dragDropEnabled: false,
  });
  await new Promise<void>((resolve, reject) => {
    void opened.once("tauri://created", () => resolve());
    void opened.once<string>("tauri://error", (event) => reject(new Error(event.payload)));
  });
}
