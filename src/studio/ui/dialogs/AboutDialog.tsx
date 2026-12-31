/** Shortcuts, how far to trust the picture, and credits. */
import { useState } from "react";
import { Dialog } from "../controls";

const KEYS: ReadonlyArray<[string, string]> = [
  ["V", "Select and move"],
  ["L", "Lights"],
  ["K", "Linear light"],
  ["F", "Furniture and millwork"],
  ["R", "Room"],
  ["Z", "Zones and scenes"],
  ["M", "Light meter"],
  ["1 to 9", "Switch scene"],
  ["P", "Plan from above, and back"],
  ["W", "Walk; then W A S D or arrows, Shift to hurry"],
  ["Arrows", "Move the selection 1 in (Shift: 1 ft)"],
  ["Del", "Delete the selection"],
  ["Ctrl D", "Duplicate"],
  ["Ctrl Z", "Undo (Ctrl Shift Z: redo)"],
  ["Ctrl S", "Save the room to a file"],
  ["Esc", "Stop placing, then close the settings"],
];

export function AboutDialog({ onClose }: { onClose(): void }) {
  return (
    <Dialog title="Shortcuts and about" onClose={onClose} wide>
      <div className="st-about">
        <section>
          <h3>Keyboard</h3>
          <dl className="st-keys">
            {KEYS.map(([key, action]) => (
              <div key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <h3>What the picture shows</h3>
          <p>
            Every light is calculated from its output, beam and color, with light bouncing between surfaces. Beams are rebuilt from published numbers unless you load the maker's IES file, and finishes are typical ones, not
            measured samples.
          </p>
          <p>
            The sun stands where it does at that place, day and time. The sky is a typical one, clear or cloudy, over open land: trees and houses nearby aren't counted. That shows how a room feels through the day, but it is no
            daylight study.
          </p>
          <p>Use the light levels to compare options. For code compliance or a sealed drawing, have a lighting professional check them with dedicated software.</p>
          <h3>Product data</h3>
          <p>Specs were read from public spec sheets by an AI agent. Each product shows its source. Nothing has been checked by a person yet, so confirm with the maker before ordering.</p>
          <h3>Credits</h3>
          <p>
            Textures and furniture:{" "}
            <a href="https://polyhaven.com" target="_blank" rel="noreferrer">
              Poly Haven
            </a>
            , CC0. 3D engine: three.js, MIT license. Product and brand names belong to their owners, who don't endorse this tool.
          </p>
          <Licenses />
        </section>
      </div>
    </Dialog>
  );
}

/** The license texts of everything that is built into the program; `vite build` collects them. */
function Licenses() {
  const [text, setText] = useState("");
  const load = async () => {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}licenses.md`);
      const found = await response.text();
      // While developing there is no such file, and the server answers with a page.
      setText(response.ok && !found.trimStart().startsWith("<") ? found : "Only the finished program comes with this list.");
    } catch {
      setText("The list couldn't be loaded.");
    }
  };
  return (
    <details className="st-licenses" onToggle={(event) => event.currentTarget.open && !text && void load()}>
      <summary>Licenses of the software inside</summary>
      <pre tabIndex={0}>{text || "Loading"}</pre>
    </details>
  );
}
