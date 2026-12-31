/** Which pictures a photo session takes, and how several of them are laid out on one sheet. */
import { outdoorsOf } from "../../daylight/daylight";
import { dayInPictures, momentText, occasionText } from "../../daylight/moments";
import { activeScene, atMoment } from "../../model/operations";
import type { SavedView, StudioDocument } from "../../model/types";

/** This view, every scene, the scene that is on through a day, or every saved view. */
export type Subject = "view" | "scenes" | "day" | "views";

export type PhotoJob = {
  label: string;
  /** Second line of the caption. */
  detail: string;
  /** The room as it is in the picture. */
  document: StudioDocument;
  /** From where it is seen; without one, from where the user is. */
  view?: SavedView;
};

export function photoJobs(document: StudioDocument, subject: Subject): PhotoJob[] {
  const metric = document.view.units === "metric";
  const windows = document.elements.some(({ kind }) => kind === "window");
  /** The time matters only where it can be seen. */
  const when = (room: StudioDocument) => (windows ? momentText(outdoorsOf(room), metric) : "");
  const scene = activeScene(document);
  switch (subject) {
    case "scenes":
      return document.scenes.map(({ id, name }) => {
        const room = { ...document, activeSceneId: id };
        return { label: name, detail: when(room), document: room };
      });
    case "day":
      return dayInPictures(document.site, outdoorsOf(document).day).map(({ label, time }) => {
        const room = atMoment(document, { time });
        return { label, detail: when(room), document: room };
      });
    case "views":
      return (document.views ?? []).map((view) => ({ label: view.name, detail: scene.name, document, view }));
    case "view":
      return [{ label: scene.name, detail: when(document), document }];
  }
}

/** What a sheet of these pictures is about, for the line under its title. */
export function sheetSubtitle(document: StudioDocument, subject: Subject): string {
  const occasion = occasionText(document.site, outdoorsOf(document));
  const { name } = activeScene(document);
  return subject === "scenes" ? "Lighting scenes" : subject === "day" ? `${name}, ${occasion}` : subject === "views" ? "Views" : name;
}

export type SheetLayout = {
  width: number;
  height: number;
  /** One unit of type: text sizes and gaps are multiples of it. */
  unit: number;
  margin: number;
  pictures: Array<{ x: number; y: number; width: number; height: number }>;
};

/** Longest side of a sheet in pixels: letter or A4 paper at 300 dots per inch. */
const SHEET = 3300;

/** Places pictures of one shape in rows under a title, on a sheet as close to landscape paper as they allow. */
export function sheetLayout(count: number, ratio: number): SheetLayout {
  const unit = SHEET / 100;
  const margin = unit * 4;
  const gap = unit * 1.6;
  const caption = unit * 3.6;
  const heading = unit * 7;
  const plan = (columns: number) => {
    const rows = Math.ceil(count / columns);
    // Few or tall pictures would otherwise make a sheet far taller than wide.
    const width = Math.min((SHEET - 2 * margin - (columns - 1) * gap) / columns, ((SHEET - 2 * margin - heading) / rows - caption) * ratio);
    const height = width / ratio;
    const sheet = { width: 2 * margin + columns * width + (columns - 1) * gap, height: 2 * margin + heading + rows * (height + caption) - caption / 3 };
    return { columns, width, height, sheet };
  };
  const paper = 11 / 8.5;
  const fits = Array.from({ length: Math.min(count, 5) }, (_, i) => plan(i + 1));
  const off = ({ sheet }: (typeof fits)[number]) => Math.abs(Math.log(sheet.width / sheet.height / paper));
  // Full rows look better than a last one with a gap.
  const full = fits.filter(({ columns }) => count % columns === 0);
  const best = (full.some((item) => off(item) < 0.55) ? full : fits).reduce((a, b) => (off(b) < off(a) ? b : a));
  return {
    width: Math.round(best.sheet.width),
    height: Math.round(best.sheet.height),
    unit,
    margin,
    pictures: Array.from({ length: count }, (_, i) => ({
      x: Math.round(margin + (i % best.columns) * (best.width + gap)),
      y: Math.round(margin + heading + Math.floor(i / best.columns) * (best.height + caption)),
      width: Math.round(best.width),
      height: Math.round(best.height),
    })),
  };
}
