/** Finished pictures of the room, sharper and larger than the live view. */
import { zipSync } from "fflate";
import { useEffect, useRef, useState } from "react";
import { activeScene } from "../../model/operations";
import type { StudioDocument } from "../../model/types";
import { useStudio, useStudioState } from "../context";
import { Button, Dialog, Field, Segmented, Select, Toggle } from "../controls";
import { saveFile, slug } from "../files";

type Shape = "screen" | "wide" | "classic" | "square" | "tall";
type Subject = "view" | "scenes" | "views";
type Format = "jpg" | "png";

const SHAPES: ReadonlyArray<{ value: Shape; label: string; ratio: number }> = [
  { value: "screen", label: "As on screen", ratio: 0 },
  { value: "wide", label: "Wide, 16:9", ratio: 16 / 9 },
  { value: "classic", label: "Classic, 3:2", ratio: 3 / 2 },
  { value: "square", label: "Square", ratio: 1 },
  { value: "tall", label: "Tall, 9:16", ratio: 9 / 16 },
];
const SIZES = [1920, 2560, 3840];

/** Lens opening of a full-frame camera at about f/2.8, metres. */
const SOFT_LENS = 0.0065;

type Quality = "draft" | "good" | "best";

/** Rays for every pixel of a ray-traced photo, and pictures averaged for the others. */
const QUALITIES: ReadonlyArray<{ value: Quality; label: string; rays: number; shots: number }> = [
  { value: "draft", label: "Draft", rays: 16, shots: 16 },
  { value: "good", label: "Good", rays: 64, shots: 64 },
  { value: "best", label: "Best", rays: 256, shots: 128 },
];

/** "about 40 seconds", "about 5 minutes". */
export function roughTime(seconds: number): string {
  if (seconds < 8) return "a few seconds";
  if (seconds < 55) return `about ${Math.round(seconds / 10) * 10} seconds`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `about ${minutes === 1 ? "a minute" : `${minutes} minutes`}`;
  const hours = Math.round(minutes / 30) / 2;
  return `about ${hours === 1 ? "an hour" : `${hours} hours`}`;
}

/** The same names with -2, -3 and so on where they would be the same file. */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const [, stem, end] = /^(.*?)(\.[^.]*)?$/.exec(name)!;
    let own = name;
    for (let count = 2; used.has(own); count += 1) own = `${stem}-${count}${end ?? ""}`;
    used.add(own);
    return own;
  });
}

export function photoSize(ratio: number, longest: number): { width: number; height: number } {
  const [w, h] = ratio >= 1 ? [longest, longest / ratio] : [longest * ratio, longest];
  // Video and some printers want even numbers.
  return { width: Math.round(w / 2) * 2, height: Math.round(h / 2) * 2 };
}

type Photo = { name: string; label: string; blob: Blob; url: string };

export function PhotoDialog({ onClose }: { onClose(): void }) {
  const { engine, catalog, notify } = useStudio();
  const { document } = useStudioState();
  const [shape, setShape] = useState<Shape>("screen");
  const [longest, setLongest] = useState(2560);
  const [subject, setSubject] = useState<Subject>("view");
  const [traced, setTraced] = useState(engine?.display === "traced");
  const [quality, setQuality] = useState<Quality>("good");
  const [soft, setSoft] = useState(false);
  const [format, setFormat] = useState<Format>("jpg");
  const [progress, setProgress] = useState<number | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [problem, setProblem] = useState("");
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => photos.forEach(({ url }) => URL.revokeObjectURL(url)), [photos]);

  const views = document.views ?? [];
  const { rays, shots } = QUALITIES.find((item) => item.value === quality)!;
  const count = subject === "scenes" ? document.scenes.length : subject === "views" ? views.length : 1;

  const sizeNow = () => {
    const { clientWidth, clientHeight } = engine!.canvas;
    return photoSize(SHAPES.find((item) => item.value === shape)!.ratio || clientWidth / clientHeight, longest);
  };
  const seconds = traced && engine ? engine.tracingTime(sizeNow().width, sizeNow().height, rays) : null;

  const take = async () => {
    if (!engine) return;
    const controller = new AbortController();
    abort.current = controller;
    setProgress(0);
    setProblem("");
    const size = sizeNow();
    const scene = activeScene(document).name;
    const jobs: Array<{ label: string; document?: StudioDocument; view?: (typeof views)[number] }> =
      subject === "scenes"
        ? document.scenes.map((item) => ({ label: item.name, document: { ...document, activeSceneId: item.id } }))
        : subject === "views"
          ? views.map((view) => ({ label: view.name, view }))
          : [{ label: scene }];
    const pose = engine.rig.pose();
    const taken: Photo[] = [];
    try {
      for (const [index, job] of jobs.entries()) {
        if (job.document) engine.update(job.document, catalog);
        if (job.view) engine.showView(job.view, false);
        const canvas = await engine.photograph({
          ...size,
          shots,
          rays: traced ? rays : 0,
          display: traced ? "traced" : engine.display === "lux" ? "lux" : "picture",
          lens: soft ? SOFT_LENS : 0,
          signal: controller.signal,
          onProgress: (share) => setProgress((index + share) / jobs.length),
        });
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format === "png" ? "image/png" : "image/jpeg", 0.93));
        if (!blob) throw new Error("The browser couldn't make a picture this large. Try a smaller size.");
        taken.push({ name: `${slug(document.name)}-${slug(job.label)}.${format}`, label: job.label, blob, url: URL.createObjectURL(blob) });
      }
      const names = uniqueNames(taken.map(({ name }) => name));
      setPhotos(taken.map((photo, index) => ({ ...photo, name: names[index] })));
    } catch (error) {
      taken.forEach(({ url }) => URL.revokeObjectURL(url));
      if (!controller.signal.aborted) setProblem(error instanceof Error ? error.message : "The picture couldn't be taken. Try a smaller size.");
    } finally {
      if (subject === "scenes") engine.update(document, catalog);
      if (subject === "views") engine.showView({ id: "", name: "", ...pose }, false);
      setProgress(null);
      abort.current = null;
    }
  };

  const save = async () => {
    const [first] = photos;
    try {
      if (photos.length === 1) {
        if (await saveFile(first.name, first.blob)) notify(`${first.name} saved`);
        return;
      }
      const files: Record<string, [Uint8Array, { level: 0 }]> = {};
      // Pictures don't get smaller; zipping only keeps them together.
      for (const { name, blob } of photos) files[name] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
      const name = `${slug(document.name)}-photos.zip`;
      if (await saveFile(name, new Blob([zipSync(files)], { type: "application/zip" }))) notify(`${name} saved`);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The picture couldn't be saved");
    }
  };

  const busy = progress !== null;
  return (
    <Dialog
      wide={photos.length > 0}
      title={photos.length > 0 ? "Your pictures" : "Take a photo"}
      onClose={onClose}
      footer={
        photos.length > 0 ? (
          <>
            <Button onClick={() => setPhotos([])}>Change settings</Button>
            <Button primary icon="save" onClick={() => void save()}>
              {photos.length > 1 ? `Save all ${photos.length} as a zip` : "Save the picture"}
            </Button>
          </>
        ) : busy ? (
          <Button onClick={() => abort.current?.abort()}>Cancel</Button>
        ) : (
          <Button primary icon="camera" disabled={!engine} onClick={() => void take()}>
            {subject === "view" ? "Take the photo" : `Take ${count} photos`}
          </Button>
        )
      }
    >
      {photos.length > 0 ? (
        <div className={`st-photos${photos.length > 1 ? " is-many" : ""}`}>
          {photos.map((photo) => (
            <figure key={photo.name}>
              <img src={photo.url} alt={`${document.name}, ${photo.label}`} />
              {photos.length > 1 ? <figcaption>{photo.label}</figcaption> : null}
            </figure>
          ))}
        </div>
      ) : (
        <fieldset disabled={busy} className="st-form">
          <div className="st-field">
            <span>Take</span>
            <Segmented<Subject>
              wide
              value={subject}
              onChange={setSubject}
              label="What to photograph"
              options={[
                { value: "view", label: "This view" },
                { value: "scenes", label: "Every scene" },
                ...(views.length > 0 ? [{ value: "views" as const, label: "Every saved view" }] : []),
              ]}
            />
          </div>
          <div className="st-row">
            <Field label="Shape">
              <Select value={shape} onChange={(value) => setShape(value as Shape)}>
                {SHAPES.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Longest side">
              <Select value={String(longest)} onChange={(value) => setLongest(Number(value))}>
                {SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size.toLocaleString("en-US")} pixels
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="File">
              <Select value={format} onChange={(value) => setFormat(value as Format)}>
                <option value="jpg">JPEG, small</option>
                <option value="png">PNG, exact</option>
              </Select>
            </Field>
          </div>
          <div className="st-row">
            <div className="st-field">
              <span>Light</span>
              <Segmented<"fast" | "traced">
                wide
                value={traced ? "traced" : "fast"}
                onChange={(value) => setTraced(value === "traced")}
                label="How the light is drawn"
                options={[
                  { value: "fast", label: "As on screen", title: "Ready in seconds" },
                  { value: "traced", label: "Ray traced", title: "Real reflections, soft shadows and glass. Takes minutes." },
                ]}
              />
            </div>
            <div className="st-field">
              <span>Quality</span>
              <Segmented<Quality> wide value={quality} onChange={setQuality} label="Quality" options={QUALITIES} />
            </div>
          </div>
          {traced ? (
            <p className="st-note">
              {seconds === null
                ? "Every ray of light is followed, which takes a few minutes for a large picture."
                : `Every ray of light is followed. On this computer that takes ${roughTime(seconds)}${count > 1 ? " for each picture" : ""}.`}
            </p>
          ) : null}
          <Toggle checked={soft} onChange={setSoft} label="Soft background, focused on the middle of the view" />
        </fieldset>
      )}
      {busy ? (
        <div className="st-bar" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Taking the photo">
          <i style={{ width: `${progress * 100}%` }} />
        </div>
      ) : null}
      {problem ? (
        <p className="st-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </Dialog>
  );
}
