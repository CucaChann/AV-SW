/** "Light this room": which makers to use, then a first layout by published rules, with its reasons. */
import { useMemo, useState } from "react";
import { brandsFor, type BrandChoice } from "../../catalog/roles";
import type { ColorMode } from "../../catalog/types";
import { autoLight, type AutoLightNote } from "../../layout/autoLight";
import { useGeometry, useStudio, useStudioState } from "../context";
import { Button, Dialog, Field, Select, Toggle } from "../controls";
import { CitationNote } from "../ProductFields";

const COLORS: ReadonlyArray<{ value: ColorMode | ""; label: string }> = [
  { value: "", label: "Automatic" },
  { value: "static", label: "Static white" },
  { value: "warm-dim", label: "Warm dim" },
  { value: "tunable", label: "Tunable white" },
  { value: "full-color", label: "Full color" },
];

export function AutoLightDialog({ onClose }: { onClose(): void }) {
  const { store, catalog, setTool } = useStudio();
  const { document } = useStudioState();
  const geometry = useGeometry();
  const [brands, setBrands] = useState<BrandChoice>({});
  const [downlights, setDownlights] = useState(true);
  const [notes, setNotes] = useState<AutoLightNote[] | null>(null);
  const offers = useMemo(
    () => ({ recessed: brandsFor(catalog, "recessed"), linear: brandsFor(catalog, "linear"), grazer: brandsFor(catalog, "grazer") }),
    [catalog],
  );
  const lights = document.fixtures.length + document.runs.length;
  const pick = (key: "recessed" | "linear" | "grazer", label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Select value={brands[key] ?? ""} onChange={(brand) => setBrands({ ...brands, [key]: brand })}>
        <option value="">Generic placeholders</option>
        {offers[key].map((brand) => (
          <option key={brand}>{brand}</option>
        ))}
      </Select>
    </Field>
  );
  const run = () => {
    const result = autoLight(store.document, geometry, catalog, { brands, downlights });
    setTool({ kind: "select" });
    store.change(() => result.document, { selection: null });
    setNotes(result.notes);
  };

  if (notes) {
    return (
      <Dialog
        title="What was placed, and why"
        onClose={onClose}
        footer={
          // Keys, or "Undo it" would take over the button that was just pressed, together with its focus.
          <>
            <Button
              key="undo"
              icon="undo"
              onClick={() => {
                store.undo();
                onClose();
              }}
            >
              Undo it
            </Button>
            <Button key="done" primary autoFocus onClick={onClose}>
              See the room
            </Button>
          </>
        }
      >
        <ul className="st-notes">
          {notes.map((note) => (
            <li key={note.text}>
              {note.text}
              {note.citation ? <CitationNote citation={note.citation} /> : null}
            </li>
          ))}
        </ul>
        <p className="st-note">This is a starting point. Move, aim, swap or delete anything, and tune the scenes under Controls.</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      title="Light this room"
      onClose={onClose}
      footer={
        <Button key="place" primary icon="wand" onClick={run}>
          {lights > 0 ? "Replace the lights" : "Place the lights"}
        </Button>
      }
    >
      <p>Lights the art, shelves, coves and drapery in this room, adds downlights, and sets up four scenes.</p>
      <div className="st-row">
        {pick("recessed", "Recessed lights")}
        {pick("linear", "Linear light")}
        {brands.linear && !offers.grazer.includes(brands.linear) ? pick("grazer", "Grazing linear", `${brands.linear} has no grazing lens here`) : null}
        <Field label="Light source">
          <Select value={brands.color ?? ""} onChange={(color) => setBrands({ ...brands, color: (color || undefined) as ColorMode | undefined })}>
            {COLORS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Toggle checked={downlights} onChange={setDownlights} label="Downlights across the ceiling" />
      {lights > 0 ? (
        <p className="st-note is-warning">
          The {lights} {lights === 1 ? "light" : "lights"}, zones and scenes in the room now will be replaced. You can undo it.
        </p>
      ) : null}
    </Dialog>
  );
}
