/** Light Studio: the whole program, for the website and as a tool inside AV-SW. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { studioCatalog } from "../catalog";
import type { Citation } from "../catalog/types";
import type { CameraMode } from "../engine/cameraRig";
import type { Quality, StudioEngine } from "../engine/studioEngine";
import type { StudioTools, Tool } from "../engine/tools";
import { openingsOf, startFromPlan } from "../model/fromPlan";
import { activeScene, applyIes } from "../model/operations";
import { noLongerFits, updatePlan, updateRoom, wentWithRooms } from "../model/roomChange";
import { StudioFileError } from "../model/schema";
import type { StudioStore } from "../model/store";
import type { StudioDocument } from "../model/types";
import type { UnitSystem } from "../model/units";
import { automaticWhiteBalance } from "../light/assemble";
import { cctToCss } from "../photometry/color";
import { isPlanFile } from "../plan/read";
import { roomOf } from "../scene/roomOf";
import { lookInto, lookOver } from "../scene/roomView";
import { shellOf } from "../scene/shell";
import { StudioContext, type DialogId, type PanelId, type Studio } from "./context";
import { ControlsPanel } from "./ControlsPanel";
import { Button, IconButton } from "./controls";
import { AboutDialog } from "./dialogs/AboutDialog";
import { AutoLightDialog } from "./dialogs/AutoLightDialog";
import { ExportDialog } from "./dialogs/ExportDialog";
import { FurnishDialog } from "./dialogs/FurnishDialog";
import { PhotoDialog } from "./dialogs/PhotoDialog";
import { ReportsDialog } from "./dialogs/ReportsDialog";
import { UnsavedDialog } from "./dialogs/UnsavedDialog";
import { iesProblem, keepPicture, pickTextFiles, readRoom, readTextFiles, type TextFile } from "./files";
import { FurnishPanel } from "./FurnishPanel";
import { Inspector } from "./Inspector";
import { RoomKeeper } from "./keeper";
import { PlanImport } from "./plan/PlanImport";
import type { FinishedPlan } from "./plan/PlanEditor";
import { SafeEditor } from "./plan/SafeEditor";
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

type Opening = {
  room: StudioDocument;
  /** It comes from outside this browser. */
  fromFile?: boolean;
  /** Made from a floor plan just now, so it is kept nowhere yet. */
  built?: boolean;
  /** Stands in until the first light is calculated. */
  picture?: string;
};

export function StudioApp({ base, initial, onChange, onHome }: StudioAppProps) {
  const catalog = useMemo(() => studioCatalog(), []);
  const lines = useMemo(() => productLines(catalog), [catalog]);
  const [keeper, setKeeper] = useState<RoomKeeper | null>(() => (initial ? new RoomKeeper(initial, true) : null));
  const [poster, setPoster] = useState<string>();
  const [choosing, setChoosing] = useState(!initial);
  /** Opens once the person has decided about the room that is open now. */
  const [waiting, setWaiting] = useState<Opening | null>(null);
  /** A floor plan is being made, from a drawing or on an empty sheet. */
  const [planning, setPlanning] = useState<{ file: File | null } | null>(null);
  const [units, setUnits] = useState<UnitSystem>("imperial");
  const plan = (file: File | null) => {
    setUnits(keeper?.store.document.view.units ?? "imperial");
    setPlanning({ file });
  };
  const makers = useMemo(() => {
    const real = lines.filter((line) => line.families[0].review !== "generic");
    return { products: real.length, brands: brandsOf(real).length };
  }, [lines]);

  const show = ({ room, fromFile, built, picture }: Opening) => {
    const next = keeper ?? new RoomKeeper(room, fromFile);
    if (keeper) keeper.open(room, fromFile);
    if (built) next.keepNow();
    setKeeper(next);
    setPoster(picture);
    setWaiting(null);
    // Not before the room opens: whoever decides against it comes back to the plan.
    setPlanning(null);
    setChoosing(false);
  };
  const open = (next: Opening) => (keeper?.unsaved() ? setWaiting(next) : show(next));
  /** Says in words why a file can't be opened; empty when it can. */
  const openFile = (file: TextFile) => {
    try {
      open({ room: readRoom(file.text), fromFile: true });
      return "";
    } catch (error) {
      return `${file.name}: ${error instanceof StudioFileError ? error.message : "this file can't be opened"}`;
    }
  };
  /** In daylight at first: a home without lamps is dark at night. */
  const build = ({ draft, name, height }: FinishedPlan) => {
    const room = startFromPlan(draft, { name, height });
    open({ room: { ...room, view: { ...room.view, units, outdoors: { ...room.view.outdoors, time: FIRST_LOOK } } }, built: true });
  };
  return (
    // A file dropped where nothing takes it would open in the browser instead.
    <div className="studio" onDragOver={(event) => event.preventDefault()} onDrop={(event) => event.preventDefault()}>
      {keeper ? <Workspace base={base} keeper={keeper} catalog={catalog} lines={lines} poster={poster} hidden={choosing || planning !== null} onRooms={() => setChoosing(true)} onOpenFile={openFile} onPlan={plan} onChange={onChange} /> : null}
      {choosing && !planning ? (
        <StartScreen base={base} catalog={catalog} {...makers} onOpen={(room, picture) => open({ room, picture })} onOpenFile={openFile} onPlan={plan} onCancel={keeper ? () => setChoosing(false) : undefined} onHome={onHome} />
      ) : null}
      {planning ? <PlanImport file={planning.file} units={units} onUnits={setUnits} onDone={build} onCancel={() => setPlanning(null)} /> : null}
      {keeper && waiting ? <UnsavedDialog keeper={keeper} onOpen={() => show(waiting)} onClose={() => setWaiting(null)} /> : null}
    </div>
  );
}

/** Three in the afternoon, minutes after midnight. */
const FIRST_LOOK = 15 * 60;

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
  keeper: RoomKeeper;
  catalog: Studio["catalog"];
  lines: ProductLine[];
  poster?: string;
  hidden: boolean;
  onRooms(): void;
  /** Gives the reason when the file can't be opened. */
  onOpenFile(file: TextFile): string;
  /** Starts a home from the drawing of a floor plan. */
  onPlan(file: File): void;
  onChange?(room: StudioDocument): void;
};

type Message = { id: number; text: string; citation?: Citation };

/** Time to read a message; a source is there to be clicked. */
const messageTime = ({ text, citation }: Message) => (citation ? 9000 : Math.max(5000, text.length * 75));

/** Stay until the trouble is over. */
const NOTICES = {
  unsaved: { text: "This browser can't keep the room. Save it to a file before you close the page.", action: "Save to a file" },
  "changed-elsewhere": { text: "This room was changed in another tab. If you work on here, your version becomes a second room.", action: "Show that version" },
};

const SPLIT_NEWS = {
  file: "Opened as a second room. The version kept in this browser is different and stays under Rooms.",
  tab: "This room was also changed in another tab. Your version is now a second room under Rooms.",
};

const isPhone = () => window.matchMedia("(max-width: 820px)").matches;

function Workspace({ base, keeper, catalog, lines, poster, hidden, onRooms, onOpenFile, onPlan, onChange }: WorkspaceProps) {
  const { store } = keeper;
  const { trouble, split } = useSyncExternalStore(keeper.subscribe, keeper.getState);
  const [engine, setEngine] = useState<StudioEngine | null>(null);
  const [tools, setTools] = useState<StudioTools | null>(null);
  const [tool, showTool] = useState<Tool>({ kind: "select" });
  const [panel, setPanel] = useState<PanelId | null>(() => (isPhone() ? null : "lights"));
  const [dialog, setDialog] = useState<DialogId | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [quality, setQuality] = useState<Quality>(savedQuality);
  const [cameraMode, setCameraMode] = useState<CameraMode>("orbit");
  /** The room of a home the camera is in; null above or outside of it. */
  const [within, setWithin] = useState<string | null>("");
  const [roomId, setRoomId] = useState("");

  const notify = useCallback((text: string, citation?: Citation) => setMessage({ id: Date.now(), text, citation }), []);
  useEffect(() => {
    if (!message) return;
    // While the page is busy, as with a home that changed, nobody sees the message, and no tick comes either.
    const TICK = 250;
    let left = messageTime(message);
    const timer = window.setInterval(() => (left -= TICK) <= 0 && setMessage(null), TICK);
    return () => window.clearInterval(timer);
  }, [message]);
  useEffect(() => {
    if (split) notify(SPLIT_NEWS[split.because]);
  }, [split, notify]);

  const ready = useCallback((nextEngine: StudioEngine | null, nextTools: StudioTools | null) => {
    setEngine(nextEngine);
    setTools(nextTools);
    // The tools change themselves too: a finished run or Esc goes back to selecting.
    if (nextTools) nextTools.onTool = showTool;
    else showTool({ kind: "select" });
    if (nextEngine)
      nextEngine.onRoom = (id) => {
        setWithin(id);
        if (id !== null) setRoomId(id);
      };
  }, []);
  const goTo = useCallback(
    (id: string | null) => {
      const { room } = store.document;
      const space = shellOf(room).spaces.find((one) => one.id === id);
      setCameraMode("orbit");
      engine?.showView(space ? lookInto(store.document, space) : lookOver(room, engine.aspect));
      if (space) setRoomId(space.id);
    },
    [engine, store],
  );
  const outside = within === null;
  const workOn = useCallback((id: string) => (outside ? setRoomId(id) : goTo(id)), [outside, goTo]);
  // From above, whatever is picked says which room is meant.
  useEffect(() => {
    if (!outside) return;
    let picked = store.getState().selection;
    return store.subscribe(() => {
      const { document, selection } = store.getState();
      if (selection === picked) return;
      picked = selection;
      const item = [...document.fixtures, ...document.runs, ...document.elements].find(({ id }) => id === selection?.id);
      if (item) setRoomId(roomOf(document.room, item).id);
    });
  }, [outside, store]);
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
    () => ({ store, catalog, lines, engine, tools, base, tool, setTool, panel, openPanel, openDialog, roomId, outside, goTo, workOn, notify }),
    [store, catalog, lines, engine, tools, base, tool, setTool, panel, openPanel, openDialog, roomId, outside, goTo, workOn, notify],
  );

  const saveRoom = useCallback(async () => {
    try {
      const name = await keeper.toFile();
      if (name) notify(`${name} saved`);
    } catch {
      notify("The room couldn't be saved there. Try another place.");
    }
  }, [keeper, notify]);
  const openText = (file: TextFile | undefined) => {
    const problem = file && onOpenFile(file);
    if (problem) notify(problem);
  };
  const solve = {
    unsaved: () => void saveRoom(),
    "changed-elsewhere": () => {
      if (!keeper.catchUp()) notify("That version can't be opened here. Reload the page to see it.");
    },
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

  useAutosave(keeper, engine, hidden, onChange);
  useAccent(store, engine);
  useShortcuts(
    { store, catalog, engine, tools, tool, setTool, panel, openPanel, openDialog, cameraMode, setCameraMode, saveRoom: () => void saveRoom(), notify },
    dialog === null && !hidden,
  );

  const title = PANELS.find((item) => item.id === panel)?.label;
  const close = () => setDialog(null);
  return (
    <StudioContext.Provider value={studio}>
      <div
        className="st-workspace"
        inert={hidden || dialog === "plan"}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const [dropped] = event.dataTransfer.files;
          if (dropped && isPlanFile(dropped)) return onPlan(dropped);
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
          ) : trouble ? (
            <div className="st-message" role="alert">
              <span>{NOTICES[trouble].text}</span>
              <span style={{ flex: "none" }}>
                <Button onClick={solve[trouble]}>{NOTICES[trouble].action}</Button>
              </span>
            </div>
          ) : null}
        </div>
      </div>
      {dialog === "furnish" ? <FurnishDialog onClose={close} /> : null}
      {dialog === "auto" ? <AutoLightDialog onClose={close} /> : null}
      {dialog === "schedule" ? <ReportsDialog onClose={close} /> : null}
      {dialog === "export" ? <ExportDialog onSaveRoom={() => keeper.toFile()} onClose={close} /> : null}
      {dialog === "photo" ? <PhotoDialog onClose={close} /> : null}
      {dialog === "about" ? <AboutDialog onClose={close} /> : null}
      {dialog === "plan" ? <ChangePlan store={store} catalog={catalog} notify={notify} onClose={close} /> : null}
    </StudioContext.Provider>
  );
}

/** The floor plan of the home that is open, to move walls, doors and windows. Lights and furniture follow. */
function ChangePlan({ store, catalog, notify, onClose }: Pick<Studio, "store" | "catalog" | "notify"> & { onClose(): void }) {
  const [{ name, room, view, elements }] = useState(() => store.document);
  const [draft] = useState(() => ({ plan: room.plan ?? { corners: [], walls: [], rooms: [] }, openings: openingsOf({ room, elements }) }));
  return (
    <SafeEditor
      draft={draft}
      name={name}
      height={room.height}
      units={view.units}
      onUnits={(units) => store.adjust((doc) => ({ ...doc, view: { ...doc.view, units } }))}
      doneLabel="Update the home"
      onDone={(plan) => {
        const before = store.document;
        store.change((doc) => ({ ...updatePlan(updateRoom(doc, { height: plan.height }, catalog), plan.draft, catalog), name: plan.name }), { selection: null });
        const told = [wentWithRooms(before, store.document), noLongerFits(before, store.document)].filter(Boolean).join(" ");
        if (told) notify(told);
        onClose();
      }}
      onCancel={onClose}
      onLeave={onClose}
    />
  );
}

/** Keeps the room in the browser shortly after each edit, with a small picture for the start screen. */
function useAutosave(keeper: RoomKeeper, engine: StudioEngine | null, hidden: boolean, onChange?: (room: StudioDocument) => void) {
  useEffect(() => {
    keeper.onChange = onChange;
  }, [keeper, onChange]);
  useEffect(() => keeper.start(), [keeper]);

  // The start screen shows each room as it was left. The picture waits for a quiet moment.
  useEffect(() => {
    if (!engine) return;
    const { store } = keeper;
    let pictured: StudioDocument | null = null;
    let timer = 0;
    const picture = async () => {
      const { document, interacting } = store.getState();
      const id = keeper.pictureId;
      if (document === pictured || !id) return;
      if (interacting || !engine.settled) return later(2000);
      pictured = document;
      try {
        const canvas = await engine.photograph({ width: 480, height: 300, shots: 4, display: "picture" });
        keepPicture(id, canvas.toDataURL("image/jpeg", 0.72));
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
  }, [hidden, engine, keeper]);
}

/** Tints the interface with the light that is on. */
function useAccent(store: StudioStore, engine: StudioEngine | null) {
  useEffect(() => {
    const apply = () => {
      const { document } = store;
      const layers = engine?.plan?.layers;
      const root = window.document.querySelector<HTMLElement>(".studio");
      if (root && layers) root.style.setProperty("--lamp", cctToCss(automaticWhiteBalance(layers, activeScene(document), null), 5600));
    };
    apply();
    return store.subscribe(apply);
  }, [store, engine]);
}
