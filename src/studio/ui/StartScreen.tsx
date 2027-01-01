/** First screen: pick a starter room, continue one kept in this browser, or open a file. */
import { useEffect, useState } from "react";
import type { Catalog } from "../catalog/types";
import { TEMPLATES } from "../model/templates";
import type { StudioDocument } from "../model/types";
import { Button, IconButton } from "./controls";
import { forgetRoom, keptRoom, keptRooms, pickTextFiles, readTextFiles, watchRooms, type KeptRoom, type TextFile } from "./files";
import { Icon } from "./icons";
import { isPlanFile } from "../plan/read";
import { PlanOffer } from "./plan/PlanOffer";

export type StartScreenProps = {
  base: string;
  catalog: Catalog;
  brands: number;
  products: number;
  /** `picture` stands in until the first light is calculated. */
  onOpen(room: StudioDocument, picture?: string): void;
  /** Gives the reason when the file can't be opened. */
  onOpenFile(file: TextFile): string;
  /** Starts from a drawing of a floor plan, or from an empty sheet. */
  onPlan(file: File | null): void;
  /** Back to the room that is already open. */
  onCancel?(): void;
  onHome?(): void;
};

const ago = (time: number) => {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

export function StartScreen({ base, catalog, brands, products, onOpen, onOpenFile, onPlan, onCancel, onHome }: StartScreenProps) {
  const [kept, setKept] = useState<KeptRoom[]>(keptRooms);
  const [problem, setProblem] = useState("");
  const [dropping, setDropping] = useState(false);
  // Pictures can arrive while this screen is open, and rooms from another tab.
  useEffect(() => watchRooms(() => setKept(keptRooms())), []);

  const openFile = (file: TextFile | undefined) => {
    if (file) setProblem(onOpenFile(file));
  };
  const openKept = (item: KeptRoom) => {
    const room = keptRoom(item.id);
    if (room) return onOpen(room, item.picture);
    setProblem(`${item.name} can't be read any more`);
  };

  return (
    <div
      className={`st-start${dropping ? " is-dropping" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDropping(false);
        const [dropped] = event.dataTransfer.files;
        if (dropped && isPlanFile(dropped)) onPlan(dropped);
        else if (dropped && !/\.json$/i.test(dropped.name)) setProblem(`${dropped.name} can't be opened here. A floor plan has to be a PDF, a DXF file or a picture.`);
        else void readTextFiles([...event.dataTransfer.files].slice(0, 1)).then(([file]) => openFile(file));
      }}
    >
      <header>
        {onHome ? <IconButton icon="home" label="Back to AV-SW" onClick={onHome} /> : null}
        <Lamp />
        <h1>Light Studio</h1>
        <span className="st-spacer" />
        <button type="button" className="st-button" onClick={() => void pickTextFiles(".json,.studio.json,application/json").then(([file]) => openFile(file))}>
          <Icon name="open" size={16} />
          Open a room file
        </button>
        {onCancel ? <IconButton icon="close" label="Back to the open room" onClick={onCancel} /> : null}
      </header>
      <main>
        <p className="st-lead">
          Light a room in 3D with real fixtures. {products} products from {brands} brands, with beams, output and color from their published data.
        </p>
        {problem ? (
          <p className="st-problem" role="alert">
            {problem}
          </p>
        ) : null}
        {kept.length > 0 ? (
          <section>
            <h2>Your rooms</h2>
            <ul className="st-cards is-kept">
              {kept.map((item) => (
                <li key={item.id}>
                  <button type="button" className="st-card" onClick={() => openKept(item)}>
                    <i style={item.picture ? { backgroundImage: `url("${item.picture}")` } : undefined}>{item.picture ? null : <Lamp />}</i>
                    <b>{item.name}</b>
                    <small>{ago(item.savedAt)}</small>
                  </button>
                  <Delete
                    name={item.name}
                    onDelete={() => forgetRoom(item.id)}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <PlanOffer onPlan={onPlan} />
        <section>
          <h2>Start from a room</h2>
          <ul className="st-cards">
            {TEMPLATES.map((template) => {
              const picture = `${base}rooms/${template.id}.webp`;
              return (
                <li key={template.id}>
                  <button type="button" className="st-card" onClick={() => onOpen(template.build(catalog), picture)}>
                    <i style={{ backgroundImage: `url("${picture}")` }} />
                    <b>{template.name}</b>
                    <small>{template.description}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <footer>
          <p>Rooms stay in this browser until you save them to a file. Product data was read from public spec sheets and still needs a person to check it before ordering.</p>
        </footer>
      </main>
    </div>
  );
}

/** Asks once more in place; files on disk are never touched. */
function Delete({ name, onDelete }: { name: string; onDelete(): void }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = window.setTimeout(() => setAsking(false), 5000);
    return () => window.clearTimeout(timer);
  }, [asking]);
  return asking ? <Button onClick={onDelete}>Delete for good</Button> : <IconButton icon="trash" label={`Delete ${name}`} onClick={() => setAsking(true)} />;
}

/** The studio's mark: a downlight and its beam. */
export const Lamp = () => (
  <svg className="st-lamp" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
    <defs>
      <linearGradient id="st-lamp-beam" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffcf8f" />
        <stop offset="1" stopColor="#ffb765" stopOpacity="0" />
      </linearGradient>
    </defs>
    <path d="M12.5 8h5l7 20h-19z" fill="url(#st-lamp-beam)" />
    <path d="M3 5.5h24M11 5.5V8h8V5.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
