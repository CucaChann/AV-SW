/** Finished pictures: all together, or two of them under a slider, and drawn as one sheet with captions. */
import { useState } from "react";
import { Segmented, Select } from "../controls";
import { sheetLayout } from "./photoJobs";

export type Photo = { name: string; label: string; detail: string; blob: Blob; url: string; width: number; height: number };

const nameOf = ({ label, detail }: Photo) => (detail ? `${label}, ${detail}` : label);

/** `alike`: all from one place, so that two of them can lie over each other. */
export function PhotoResults({ photos, room, alike }: { photos: Photo[]; room: string; alike: boolean }) {
  const [comparing, setComparing] = useState(false);
  if (photos.length === 1) {
    return (
      <div className="st-photos">
        <img src={photos[0].url} alt={`${room}, ${nameOf(photos[0])}`} />
      </div>
    );
  }
  return (
    <>
      {alike ? (
        <div className="st-inline">
          <Segmented<"all" | "two">
            value={comparing ? "two" : "all"}
            onChange={(value) => setComparing(value === "two")}
            label="How to look at the pictures"
            options={[
              { value: "all", label: "All" },
              { value: "two", label: "Compare two" },
            ]}
          />
        </div>
      ) : null}
      {comparing ? (
        <Compare photos={photos} />
      ) : (
        <div className="st-photos is-many">
          {photos.map((photo) => (
            <figure key={photo.name}>
              <img src={photo.url} alt={`${room}, ${nameOf(photo)}`} />
              <figcaption>
                <b>{photo.label}</b> {photo.detail}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </>
  );
}

/** One picture over another, uncovered with a slider. */
function Compare({ photos }: { photos: Photo[] }) {
  const [left, setLeft] = useState(0);
  const [right, setRight] = useState(photos.length - 1);
  const [at, setAt] = useState(50);
  const choose = (value: number, onChange: (value: number) => void, label: string) => (
    <Select value={String(value)} onChange={(next) => onChange(Number(next))} label={label}>
      {photos.map((photo, index) => (
        <option key={photo.name} value={index}>
          {nameOf(photo)}
        </option>
      ))}
    </Select>
  );
  return (
    <div className="st-compare">
      <div className="st-row">
        {choose(left, setLeft, "Picture on the left")}
        {choose(right, setRight, "Picture on the right")}
      </div>
      <div className="st-compare-stage" style={{ "--at": `${at}%`, "--shape": photos[left].width / photos[left].height } as React.CSSProperties}>
        <img src={photos[right].url} alt={nameOf(photos[right])} />
        <img src={photos[left].url} alt={nameOf(photos[left])} />
        <i aria-hidden="true" />
        <input type="range" min={0} max={100} step={0.5} value={at} onChange={(event) => setAt(Number(event.target.value))} aria-label="How much of the left picture is shown" aria-valuetext={`${Math.round(at)}%`} />
      </div>
    </div>
  );
}

const INK = "#24211c";
const MUTED = "#7a7367";

/** All pictures on one sheet with a title and captions, as a JPEG. */
export async function sheetOf(photos: Photo[], title: string, subtitle: string): Promise<Blob> {
  const layout = sheetLayout(photos.length, photos[0].width / photos[0].height);
  const { unit, margin } = layout;
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("The browser couldn't make a sheet of this size.");
  const { fontFamily } = getComputedStyle(document.querySelector(".st-dialog") ?? document.body);
  /** Writes a line, cut with an ellipsis where it would leave its place, and returns its width. */
  const write = (text: string, x: number, y: number, size: number, weight: number, color: string, most: number) => {
    pen.font = `${weight} ${size}px ${fontFamily}`;
    pen.fillStyle = color;
    let shown = text;
    while (shown.length > 1 && pen.measureText(shown).width > most) shown = `${shown.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
    pen.fillText(shown, x, y);
    return pen.measureText(shown).width;
  };
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const across = layout.width - 2 * margin;
  write(title, margin, margin + unit * 2.2, unit * 2.6, 600, INK, across);
  write(subtitle, margin, margin + unit * 4.7, unit * 1.35, 400, MUTED, across);
  pen.imageSmoothingQuality = "high";
  for (const [index, photo] of photos.entries()) {
    const { x, y, width, height } = layout.pictures[index];
    const picture = await createImageBitmap(photo.blob);
    pen.drawImage(picture, x, y, width, height);
    picture.close();
    const line = y + height + unit * 1.9;
    const used = write(photo.label, x, line, unit * 1.3, 600, INK, width);
    if (photo.detail) write(photo.detail, x + used + unit * 0.8, line, unit * 1.3, 400, MUTED, width - used - unit * 0.8);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.93));
  if (!blob) throw new Error("The browser couldn't make a sheet of this size.");
  return blob;
}
