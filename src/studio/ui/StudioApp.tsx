/** Light Studio: the whole program, for the website and as a tool inside AV-SW. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { studioCatalog } from "../catalog";
import type { Citation } from "../catalog/types";
import type { CameraMode } from "../engine/cameraRig";
import type { Quality, StudioEngine } from "../engine/studioEngine";
import type { StudioTools, Tool } from "../engine/tools";
import { activeScene, applyIes } from "../model/operations";
import { StudioFileError } from "../model/schema";
import { StudioStore } from "../model/store";
import type { StudioDocument } from "../model/types";
import { automaticWhiteBalance } from "../light/assemble";
import { cctToCss } from "../photometry/color";
import { StudioContext, type DialogId, type PanelId, type Studio } from "./context";
import { ControlsPanel } from "./ControlsPanel";
import { IconButton } from "./controls";
import { AboutDialog } from "./dialogs/AboutDialog";
import { AutoLightDialog } from "./dialogs/AutoLightDialog";
import { ExportDialog } from "./dialogs/ExportDialog";
import { PhotoDialog } from "./dialogs/PhotoDialog";
import { ReportsDialog } from "./dialogs/ReportsDialog";
import { iesProblem, keepPicture, keepRoom, keptRooms, pickTextFiles, readRoom, readTextFiles, roomFile, saveFile, type TextFile } from "./files";
import { FurnishPanel } from "./FurnishPanel";
import { Inspector } from "./Inspector";
import { ProductPanel } from "./ProductPanel";
import { brandsOf, productLines, type ProductLine } from "./productView";
import { RoomPanel } from "./RoomPanel";
import { useShortcuts } from "./shortcuts";
import { StartScreen } from "./StartScreen";
import { PANELS, ToolRail } from "./ToolRail";
import { TopBar } from "./TopBar";
import { Viewport } from "./Viewport";
import "./studio.css";

export type StudioAppProps = {
  /** Where textures, furniture and pictures are served from, ending in a slash. */
  base: string;
  /** Room to open right away; without it the start screen shows. */
  initial?: StudioDocument;
  /** Called shortly after edits, for a host that keeps the room in its own file. */
  onChange?(room: StudioDocument): void;
  /** Leaves the studio; the button is hidden without it. */
  onHome?(): void;
};

export function StudioApp({ base, initial, onChange, onHome }: StudioAppProps) {
  const catalog = useMemo(() => studioCatalog(), []);
  const lines = useMemo(() => productLines(catalog), [catalog]);
  const [store, setStore] = useState<StudioStore | null>(() => (initial ? new StudioStore(initial) : null));
  const [poster, setPoster] = useState<string>();
  const [choosing, setChoosing] = useState(!initial);
  const makers = useMemo(() => {
    const real = lines.filter((line) => line.families[0].review !== "generic");
    return { products: real.length, brands: brandsOf(real).length };
  }, [lines]);

  const open = (room: StudioDocument, picture?: string) => {
    setPoster(picture);
    if (store) store.open(room);
    else setStore(new StudioStore(room));
    setChoosing(false);
  };
  return (
    <div className="studio">
      {store ? <Workspace base={base} store={store} catalog={catalog} lines={lines} poster={poster} hidden={choosing} onRooms={() => setChoosing(true)} onOpen={open} onChange={onChange} /> : null}
      {choosing ? <StartScreen base={base} catalog={catalog} {...makers} onOpen={open} onCancel={store ? () => setChoosing(false) : undefined} onHome={onHome} /> : null}
    </div>
  );
}

const QUALITY_KEY = "avsw-studio-quality";

function savedQuality(): Quality {
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (saved === "high" || saved === "balanced" || saved === "fast") return saved;
  } catch {
    // Falls through to the default.
  }
  return window.matchMedia("(pointer: coarse)").matches ? "balanced" : "high";
}

type WorkspaceProps = {
  base: string;
  store: StudioStore;
  catalog: Studio["catalog"];
  lines: ProductLine[];
  poster?: string;
  hidden: boolean;
  onRooms(): void;
  onOpen(room: StudioDocument): void;
  onChange?(room: StudioDocument): void;
};

type Message = { id: number; text: string; citation?: Citation };

const isPhone = () => window.matchMedia("(max-width: 820px)").matches;

function Workspace({ base, store, catalog, lines, poster, hidden, onRooms, onOpen, onChange }: WorkspaceProps) {
  const [engine, setEngine] = useState<StudioEngine | null>(null);
  const [tools, setTools] = useState<StudioTools | null>(null);
  const [tool, showTool] = useState<Tool>({ kind: "select" });
  const [panel, setPanel] = useState<PanelId | null>(() => (isPhone() ? null : "lights"));
  const [dialog, setDialog] = useState<DialogId | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [quality, setQuality] = useState<Quality>(savedQuality);
  const [cameraMode, setCameraMode] = useState<CameraMode>("orbit");

  const notify = useCallback((text: string, citation?: Citation) => setMessage({ id: Date.now(), text, citation }), []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), message.citation ? 9000 : 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const ready = useCallback((nextEngine: StudioEngine | null, nextTools: StudioTools | null) => {
    setEngine(nextEngine);
    setTools(nextTools);
    // The tools change themselves too: a finished run or Esc goes back to selecting.
    if (nextTools) nextTools.onTool = showTool;
    else showTool({ kind: "select" });
  }, []);
  const setTool = useCallback(
    (next: Tool) => {
      if (!tools) return;
      tools.setTool(next);
      // A sheet would cover the room on a phone, and placing needs the room.
      if (next.kind !== "select" && isPhone()) setPanel(null);
    },
    [tools],
  );
  const openPanel = useCallback((next: PanelId | null) => {
    setPanel(next);
    if (next && isPhone()) store.select(null);
  }, [store]);
  const openDialog = useCallback((next: DialogId | null) => (next === "start" ? onRooms() : setDialog(next)), [onRooms]);

  const studio = useMemo<Studio>(
    () => ({ store, catalog, lines, engine, tools, base, tool, setTool, panel, openPanel, openDialog, notify }),
    [store, catalog, lines, engine, tools, base, tool, setTool, panel, openPanel, openDialog, notify],
  );

  const saveRoom = useCallback(async () => {
    const { name, data } = roomFile(store.document);
    try {
      if (await saveFile(name, data)) notify(`${name} saved`);
    } catch {
      notify("The room couldn't be saved there. Try another place.");
    }
  }, [store, notify]);
  const openText = (file: TextFile | undefined) => {
    if (!file) return;
    try {
      onOpen(readRoom(file.text));
    } catch (error) {
      notify(`${file.name}: ${error instanceof StudioFileError ? error.message : "this file can't be opened"}`);
    }
  };
  /** A room opens; an IES file goes to the selected light. */
  const dropFile = (file: TextFile | undefined) => {
    if (!file || !/\.ies$/i.test(file.name)) return openText(file);
    const { document, selection } = store.getState();
    const light = [...document.fixtures, ...document.runs].find(({ id }) => id === selection?.id);
    if (!light) return notify("Select a light first, then drop its IES file here");
    const problem = iesProblem(file);
    if (problem) return notify(problem);
    store.change((doc) => applyIes(doc, [light.id], file));
    notify(`${light.tag} now uses the beam in ${file.name}`);
  };

  useAutosave(store, engine, hidden, notify, onChange);
  useAccent(store, engine);
  useShortcuts(
    { store, engine, tools, tool, setTool, panel, openPanel, openDialog, cameraMode, setCameraMode, saveRoom: () => void saveRoom() },
    dialog === null && !hidden,
  );

  const title = PANELS.find((item) => item.id === panel)?.label;
  const close = () => setDialog(null);
  return (
    <StudioContext.Provider value={studio}>
      <div
        className="st-workspace"
        inert={hidden}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void readTextFiles([...event.dataTransfer.files].slice(0, 1)).then(([file]) => dropFile(file));
        }}
      >
        <TopBar
          quality={quality}
          onQuality={(next) => {
            setQuality(next);
            try {
              localStorage.setItem(QUALITY_KEY, next);
            } catch {
              // The choice lasts until the page closes.
            }
          }}
          onOpenFile={() => void pickTextFiles(".json,.studio.json,application/json").then(([file]) => openText(file))}
          onSaveFile={() => void saveRoom()}
        />
        <ToolRail />
        {panel ? (
          <section className="st-panel" aria-label={title}>
            <header>
              <h2>{title}</h2>
              <IconButton icon="close" label="Close" onClick={() => openPanel(null)} />
            </header>
            {panel === "lights" ? <ProductPanel key="lights" linear={false} /> : null}
            {panel === "linear" ? <ProductPanel key="linear" linear /> : null}
            {panel === "furnish" ? <FurnishPanel /> : null}
            {panel === "room" ? <RoomPanel /> : null}
            {panel === "controls" ? <ControlsPanel /> : null}
          </section>
        ) : null}
        <div className="st-stage">
          <Viewport quality={quality} cameraMode={cameraMode} onCameraMode={setCameraMode} onReady={ready} poster={poster} />
          <Inspector />
          {message ? (
            <div className="st-message" role="status" key={message.id}>
              <span>{message.text}</span>
              {message.citation ? (
                <a href={message.citation.url} target="_blank" rel="noreferrer" title={message.citation.excerpt}>
                  Source: {message.citation.title}
                </a>
              ) : null}
              <IconButton icon="close" label="Dismiss" onClick={() => setMessage(null)} />
            </div>
          ) : null}
        </div>
      </div>
      {dialog === "auto" ? <AutoLightDialog onClose={close} /> : null}
      {dialog === "schedule" ? <ReportsDialog onClose={close} /> : null}
      {dialog === "export" ? <ExportDialog onClose={close} /> : null}
      {dialog === "photo" ? <PhotoDialog onClose={close} /> : null}
      {dialog === "about" ? <AboutDialog onClose={close} /> : null}
    </StudioContext.Provider>
  );
}

/** Keeps the room in the browser shortly after each edit, with a small picture for the start screen. */
function useAutosave(store: StudioStore, engine: StudioEngine | null, hidden: boolean, notify: Studio["notify"], onChange?: (room: StudioDocument) => void) {
  const warned = useRef(false);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    let timer = 0;
    let saved = store.document;
    const save = () => {
      window.clearTimeout(timer);
      timer = 0;
      const { document, canUndo } = store.getState();
      if (document === saved) return;
      saved = document;
      changed.current?.(document);
      // A starter room someone only looked at isn't theirs yet.
      if (!canUndo && !keptRooms().some((room) => room.id === document.id)) return;
      if (keepRoom(document) || warned.current) return;
      warned.current = true;
      notify("This browser can't keep the room. Save it to a file before you close the page.");
    };
    const stop = store.subscribe(() => {
      if (store.document === saved) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 900);
    });
    const leaving = () => save();
    window.addEventListener("pagehide", leaving);
    window.document.addEventListener("visibilitychange", leaving);
    return () => {
      save();
      stop();
      window.removeEventListener("pagehide", leaving);
      window.document.removeEventListener("visibilitychange", leaving);
    };
  }, [store, notify]);

  // The start screen shows each room as it was left. The picture waits for a quiet moment.
  useEffect(() => {
    if (!engine) return;
    let pictured: StudioDocument | null = null;
    let timer = 0;
    const picture = async () => {
      const { document, interacting } = store.getState();
      if (document === pictured || !keptRooms().some((room) => room.id === document.id)) return;
      if (interacting || !engine.settled) return later(2000);
      pictured = document;
      try {
        const canvas = await engine.photograph({ width: 480, height: 300, shots: 4, display: "picture" });
        keepPicture(document.id, canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        // The room itself is saved already.
      }
    };
    const later = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void picture(), delay);
    };
    later(hidden ? 0 : 6000);
    const stop = store.subscribe(() => later(6000));
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [hidden, engine, store]);
}

/** Tints the interface with the light that is on. */
function useAccent(store: StudioStore, engine: StudioEngine | null) {
  useEffect(() => {
    const apply = () => {
      const { document } = store;
      const layers = engine?.plan?.layers;
      const root = window.document.querySelector<HTMLElement>(".studio");
      if (root && layers) root.style.setProperty("--lamp", cctToCss(automaticWhiteBalance(layers, activeScene(document), "night"), 5600));
    };
    apply();
    return store.subscribe(apply);
  }, [store, engine]);
}
