/** The 3D view with its camera, display and status controls. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FORMS, isHangingLine } from "../catalog/forms";
import { chosenVersion } from "../catalog/resolve";
import { HEAT_STOPS, heatPosition } from "../engine/materials";
import type { CameraMode, CameraPose } from "../engine/cameraRig";
import { StudioEngine, type DisplayMode, type EngineStatus, type Quality } from "../engine/studioEngine";
import { StudioTools, type Tool } from "../engine/tools";
import { isFurniture } from "../model/emptyRooms";
import { newId } from "../model/operations";
import type { SavedView, StudioDocument } from "../model/types";
import { formatIlluminance, formatLength, LUX_PER_FOOTCANDLE } from "../model/units";
import { inSentence } from "../model/zones";
import { lookOver } from "../scene/roomView";
import { hasPlan, shellOf } from "../scene/shell";
import { useRoom, useStudio, useStudioState } from "./context";
import { Button, CommitInput, Field, IconButton, Menu, MenuItem, Segmented, Select, Slider, Toggle } from "./controls";
import { DaylightMenu } from "./DaylightMenu";
import { Icon, type IconName } from "./icons";
import { SceneKeypad } from "./SceneKeypad";
import { readPlane, type PlaneReading } from "./workPlane";

const CAMERA_MODES: ReadonlyArray<{ value: CameraMode; label: string; icon: IconName; title: string }> = [
  { value: "orbit", label: "", icon: "orbit", title: "Orbit around the room" },
  { value: "walk", label: "", icon: "walk", title: "Walk through the room" },
  { value: "plan", label: "", icon: "plan", title: "Look down at the plan (P)" },
];

const DISPLAYS: ReadonlyArray<{ value: DisplayMode; label: string; icon: IconName; title: string }> = [
  { value: "picture", label: "Picture", icon: "eye", title: "The room as you work on it" },
  { value: "traced", label: "Ray traced", icon: "rays", title: "Follow every ray of light: real reflections, soft shadows and glass. Gets better for as long as you look." },
  { value: "lux", label: "Light levels", icon: "heat", title: "Show light levels in false color" },
];

const IDLE: EngineStatus = { progress: 0, busy: true, error: null, loading: 0, missing: [], ready: false, light: 0 };

/** First saved view; without one a corner of the room, or a whole home from above, to fit a picture of this shape. */
export function openingView({ room, views }: Pick<StudioDocument, "room" | "views">, aspect?: number): SavedView {
  const { width, depth, height } = room;
  if (!views?.[0] && hasPlan(room)) return { id: "home", name: "Whole floor", ...lookOver(room, aspect) };
  return views?.[0] ?? { id: "corner", name: "Corner", position: [width * 0.36, 1.55, depth * 0.38], target: [-width * 0.12, height * 0.42, -depth * 0.3], fov: 58 };
}

export type ViewportProps = {
  quality: Quality;
  cameraMode: CameraMode;
  onCameraMode(mode: CameraMode): void;
  onReady(engine: StudioEngine | null, tools: StudioTools | null): void;
  /** Picture to show until the first light arrives. */
  poster?: string;
};

export function Viewport({ quality, cameraMode, onCameraMode, onReady, poster }: ViewportProps) {
  const { store, catalog, engine, tools, base, notify } = useStudio();
  const { document, selection, interacting } = useStudioState();
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<EngineStatus>(IDLE);
  const [failure, setFailure] = useState<"start" | "lost" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [display, setDisplay] = useState<DisplayMode>("picture");
  /** How much of the ray-traced picture is done. */
  const [traced, setTraced] = useState<number | null>(null);
  const [labels, setLabels] = useState(false);
  const hud = useRef<HTMLDivElement>(null);
  /** Where the camera was when the engine was replaced. */
  const left = useRef<CameraPose | null>(null);

  useEffect(() => {
    let live: StudioEngine;
    setStatus(IDLE);
    try {
      live = new StudioEngine(host.current!, { base, quality });
    } catch {
      setFailure("start");
      return;
    }
    setFailure(null);
    const liveTools = new StudioTools(live, store, () => catalog);
    live.onStatus = setStatus;
    live.onTrace = setTraced;
    live.onTraceError = () => {
      setDisplay("picture");
      notify("Ray tracing stopped, probably because the computer ran out of memory. Close other tabs and try again.");
    };
    live.onContextLost = () => setFailure("lost");
    onReady(live, liveTools);
    return () => {
      left.current = live.rig.pose();
      onReady(null, null);
      liveTools.dispose();
      live.dispose();
    };
    // The engine lives as long as its settings; everything else reaches it through updates.
  }, [base, quality, attempt]);

  const shown = useRef<{ engine: StudioEngine; id: string } | null>(null);
  useEffect(() => {
    if (!engine) return;
    engine.update(document, catalog, interacting);
    const before = shown.current;
    if (before?.engine === engine && before.id === document.id) return;
    shown.current = { engine, id: document.id };
    // A new engine for the same room, for another quality, goes on from the same place and in the same way.
    if (before?.id === document.id && left.current) return engine.showView(left.current, false);
    engine.showView(openingView(document, engine.aspect), false);
    onCameraMode("orbit");
  }, [engine, document, catalog, interacting, onCameraMode]);
  useEffect(() => tools?.setLabels(labels), [tools, labels]);
  useEffect(() => engine?.setMode(cameraMode), [engine, cameraMode]);
  useEffect(() => tools?.refresh(), [tools, document, selection, cameraMode]);

  // The inspector starts below these buttons, which take two rows where the picture is narrow.
  useEffect(() => {
    const row = hud.current!;
    const measured = new ResizeObserver(() => row.closest<HTMLElement>(".st-stage")?.style.setProperty("--hud", `${row.offsetHeight}px`));
    measured.observe(row);
    return () => measured.disconnect();
  }, []);

  const { missing } = status;
  useEffect(() => {
    if (missing.length > 0) notify(`${missing.length === 1 ? "One piece" : `${missing.length} pieces`} of furniture couldn't be loaded. Check the connection and reload.`);
  }, [missing.length, notify]);

  const showView = (view: SavedView) => {
    onCameraMode("orbit");
    engine?.showView(view);
  };

  return (
    <div className="st-viewport">
      <div className="st-canvas" ref={host} />
      {poster && !status.ready && !failure ? <div className="st-poster" style={{ backgroundImage: `url("${poster}")` }} /> : null}

      <div className="st-over">
        <div className="st-hud" ref={hud}>
          <div>
            {hasPlan(document.room) ? <Rooms /> : null}
            <Views onShow={showView} />
            <Segmented value={cameraMode} options={CAMERA_MODES} onChange={onCameraMode} label="Camera" />
          </div>
          <div>
            <Segmented<DisplayMode> value={display} options={DISPLAYS} onChange={setDisplay} label="Display" />
            <DaylightMenu />
            <Look labels={labels} onLabels={setLabels} />
          </div>
        </div>
        <Hint />
        {display === "lux" ? <Levels status={status} /> : <Shown display={display} />}
      </div>
      {cameraMode === "walk" ? <WalkPad /> : null}
      <SceneKeypad />
      <Progress status={status} traced={display === "traced" ? traced : null} />

      {failure ? (
        <div className="st-failure" role="alert">
          <h2>{failure === "start" ? "This browser can't show 3D" : "The 3D view stopped"}</h2>
          <p>
            {failure === "start"
              ? "Light Studio needs WebGL 2. Turn on hardware acceleration in the browser's settings, or open the page in a current version of Chrome, Edge, Safari or Firefox."
              : "The graphics card took back its memory, usually because another program needed it. Your room is safe."}
          </p>
          <Button primary onClick={() => setAttempt((count) => count + 1)}>
            {failure === "start" ? "Try again" : "Start the view again"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Progress({ status, traced }: { status: EngineStatus; traced: number | null }) {
  const percent = Math.round(status.progress * 100);
  if (status.error) return <p className="st-progress is-error" role="alert">{status.error}</p>;
  if (!status.busy && status.loading === 0) {
    if (traced === null || traced >= 1) return null;
    return (
      <p className="st-progress" role="status">
        <i style={{ width: `${Math.max(4, traced * 100)}%` }} />
        Ray tracing {Math.round(traced * 100)}%
      </p>
    );
  }
  const text = status.loading > 0 ? "Loading furniture" : status.ready && percent > 0 ? `Refining light ${percent}%` : "Calculating light";
  return (
    <p className="st-progress" role="status">
      <i style={{ width: `${status.loading > 0 ? 4 : Math.max(4, percent)}%` }} />
      {text}
    </p>
  );
}

/** Where in the home the camera is, and the way to its other rooms. */
function Rooms() {
  const { goTo, outside } = useStudio();
  const { room } = useStudioState().document;
  const here = useRoom();
  return (
    <Menu
      label="Rooms"
      align="left"
      button={
        <>
          <Icon name="room" />
          <span>{outside ? "Whole floor" : here.name}</span>
          <Icon name="down" size={12} />
        </>
      }
    >
      {(close) => {
        const to = (id: string | null) => () => {
          goTo(id);
          close();
        };
        return (
          <>
            <MenuItem label="Whole floor" checked={outside} onClick={to(null)} />
            <hr />
            {shellOf(room).spaces.map(({ id, name }) => (
              <MenuItem key={id} label={name} checked={!outside && id === here.id} onClick={to(id)} />
            ))}
          </>
        );
      }}
    </Menu>
  );
}

function Views({ onShow }: { onShow(view: SavedView): void }) {
  const { store, engine } = useStudio();
  const { document } = useStudioState();
  const views = document.views ?? [];
  const save = (name: string) => {
    if (!engine) return;
    const { position, target, fov } = engine.rig.pose();
    store.change((doc) => ({ ...doc, views: [...(doc.views ?? []), { id: newId("v"), name, position, target, fov }] }));
  };
  return (
    <Menu
      label="Saved views"
      align="left"
      button={
        <>
          <Icon name="camera" />
          <span>Views</span>
          <Icon name="down" size={12} />
        </>
      }
    >
      {(close) => (
        <>
          {views.map((view) => (
            <div className="st-menu-row" key={view.id}>
              <MenuItem
                label={view.name}
                onClick={() => {
                  onShow(view);
                  close();
                }}
              />
              <IconButton icon="trash" label={`Delete ${view.name}`} onClick={() => store.change((doc) => ({ ...doc, views: (doc.views ?? []).filter((item) => item.id !== view.id) }))} />
            </div>
          ))}
          <div className="st-menu-form">
            <CommitInput
              value=""
              label="Name for this view"
              placeholder="Name this view to save it"
              onCommit={(text) => {
                if (!text.trim()) return false;
                save(text.trim());
                close();
              }}
            />
          </div>
        </>
      )}
    </Menu>
  );
}

const WHITE_BALANCES = [2400, 2700, 3000, 3500, 4000, 5000, 6500];

function Look({ labels, onLabels }: { labels: boolean; onLabels(on: boolean): void }) {
  const { store, engine } = useStudio();
  const { view } = useStudioState().document;
  const set = (patch: Partial<StudioDocument["view"]>) => store.adjust((doc) => ({ ...doc, view: { ...doc.view, ...patch } }));
  return (
    <Menu panel label="Exposure and white balance" button={<Icon name="exposure" />}>
      {() => (
        <>
          <div className="st-field">
            <span>
              Exposure <b>{view.exposure === 0 ? "automatic" : `${view.exposure > 0 ? "+" : ""}${view.exposure.toFixed(1)}`}</b>
            </span>
            <Slider value={view.exposure} min={-2} max={2} step={0.1} onChange={(exposure) => set({ exposure: Math.abs(exposure) < 0.05 ? 0 : exposure })} label="Exposure" />
          </div>
          <Field label="White balance">
            <Select value={String(view.whiteBalanceK ?? "auto")} onChange={(value) => set({ whiteBalanceK: value === "auto" ? null : Number(value) })}>
              <option value="auto">Automatic{view.whiteBalanceK === null && engine ? `, ${Math.round(engine.whiteBalance / 50) * 50} K` : ""}</option>
              {WHITE_BALANCES.map((kelvin) => (
                <option key={kelvin} value={kelvin}>
                  {kelvin} K
                </option>
              ))}
            </Select>
          </Field>
          <Toggle checked={labels} onChange={onLabels} label="Show marks next to the lights" />
        </>
      )}
    </Menu>
  );
}

const PLACES: Record<Extract<Tool, { kind: "element" }>["mount"], string> = { wall: "a wall", floor: "the floor", ceiling: "the ceiling", surface: "a table, a shelf or the floor" };

/** What a click does while a placing or measuring tool is active. */
function Hint() {
  const { tool, setTool, tools, catalog, openDialog } = useStudio();
  const { document, selection } = useStudioState();
  if (tool.kind === "select") {
    // The inspector would cover it.
    if (document.fixtures.length + document.runs.length > 0 || selection) return null;
    const home = hasPlan(document.room);
    const bare = !document.elements.some(isFurniture);
    return (
      <div className="st-hint" role="status">
        <span>{bare ? `Nothing in the ${home ? "home" : "room"} yet. Furnish it first, or light it as it is.` : "No lights yet. Pick one to place, or start from a full layout."}</span>
        {bare ? (
          <Button icon="sofa" onClick={() => openDialog("furnish")}>
            {home ? "Furnish every room" : "Furnish this room"}
          </Button>
        ) : null}
        <Button icon="wand" onClick={() => openDialog("auto")}>
          {home ? "Light every room" : "Light this room"}
        </Button>
      </div>
    );
  }
  let text: ReactNode;
  if (tool.kind === "meter") text = "Click any surface to read the light on it";
  else if (tool.kind === "element") text = `Click ${PLACES[tool.mount]} to place the ${inSentence(tool.element.name)}`;
  else {
    const family = catalog.get(tool.product.familyId);
    const option = chosenVersion(catalog, tool.product)?.option;
    const name = family ? `${family.review === "generic" ? "" : `${family.brand} `}${family.name}` : "the light";
    if (option && isHangingLine(option)) text = `${name}: click where it starts, on the ceiling or on what it hangs over, then where it ends`;
    else if (tool.kind === "run") text = `${name}: click a blue edge, or click twice to draw your own run`;
    else {
      text = `${name}: click ${option ? FORMS[option.form].place : "the ceiling"} to place one, again for more`;
    }
  }
  return (
    <div className="st-hint" role="status">
      <span>{text}</span>
      {tool.kind === "meter" ? <Button onClick={() => tools?.clearReadings()}>Clear</Button> : null}
      <Button onClick={() => setTool({ kind: "select" })}>Done</Button>
    </div>
  );
}

const TOPS = { imperial: [5, 10, 20, 50, 100, 200], metric: [50, 100, 200, 500, 1000, 2000] };

/** Round numbers under the scale, from the top down, skipping those that would touch. */
function scaleMarks(top: number, perUnit: number) {
  const marks: Array<{ value: number; at: number }> = [];
  for (const value of [2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0]) {
    if (value > top) continue;
    const at = heatPosition(value * perUnit, top * perUnit);
    if (marks.length === 0 || marks[marks.length - 1].at - at > 0.12) marks.push({ value, at });
  }
  return marks;
}

/** Legend for the false-color view, with the scale and the reading at table height. */
function Levels({ status }: { status: EngineStatus }) {
  const { engine } = useStudio();
  const { document } = useStudioState();
  const space = useRoom();
  const { units, workPlane } = document.view;
  const [step, setStep] = useState(3);
  /** Undefined while measuring, null when there is no light to speak of. */
  const [plane, setPlane] = useState<PlaneReading | null | undefined>(undefined);
  const top = TOPS[units][step];
  const topLux = units === "imperial" ? top * LUX_PER_FOOTCANDLE : top;
  useEffect(() => engine?.setDisplay("lux", topLux), [engine, topLux]);

  const settled = status.ready && !status.busy;
  const { activeSceneId, scenes, site, view } = document;
  useEffect(() => {
    setPlane(undefined);
    if (!engine || !settled) return;
    let current = true;
    // After the fade between scenes, which measuring would catch halfway.
    const timer = window.setTimeout(() => void readPlane(engine, document, space).then((reading) => current && setPlane(reading)), 700);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
    // Only what changes the light at the table counts.
  }, [engine, settled, status.light, activeSceneId, scenes, site, view.outdoors, workPlane, space.id]);

  return (
    <div className="st-levels">
      <div className="st-levels-scale">
        <div>
          <i style={{ background: `linear-gradient(90deg, ${HEAT_STOPS.map(([at, color]) => `${color} ${at * 100}%`).join(", ")})` }} />
          {scaleMarks(top, topLux / top).map(({ value, at }) => (
            <span key={value} style={{ left: `${at * 100}%` }}>
              {value}
            </span>
          ))}
        </div>
        <Select value={String(step)} onChange={(value) => setStep(Number(value))} label="Top of the scale">
          {TOPS[units].map((value, index) => (
            <option key={value} value={index}>
              {value} {units === "imperial" ? "fc" : "lx"}
            </option>
          ))}
        </Select>
      </div>
      <p>
        {space.name ? `${space.name}, at` : "At"} table height ({formatLength(workPlane, units)}):{" "}
        {plane ? (
          <>
            <b>{formatIlluminance(plane.average, units)}</b> average, {formatIlluminance(plane.low, units)} to {formatIlluminance(plane.high, units)}
          </>
        ) : plane === null ? (
          "no light yet"
        ) : (
          "measuring"
        )}
      </p>
    </div>
  );
}

function Shown({ display }: { display: DisplayMode }) {
  const { engine } = useStudio();
  useEffect(() => engine?.setDisplay(display), [engine, display]);
  return null;
}

/** Thumb control for walking on touch screens; hidden where there is a mouse. */
function WalkPad() {
  const { engine } = useStudio();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 2 - 1;
    const y = ((event.clientY - box.top) / box.height) * 2 - 1;
    const length = Math.max(1, Math.hypot(x, y));
    setAt({ x: x / length, y: y / length });
    engine?.rig.setPad(x / length, -y / length);
  };
  const stop = () => {
    setAt(null);
    engine?.rig.setPad(0, 0);
  };
  useEffect(() => () => engine?.rig.setPad(0, 0), [engine]);
  return (
    <>
      <p className="st-walk-keys">W A S D to walk, drag to look around</p>
      <div
        className="st-walkpad"
        aria-label="Walk"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          move(event);
        }}
        onPointerMove={(event) => at && move(event)}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        <i style={{ transform: `translate(${(at?.x ?? 0) * 26}px, ${(at?.y ?? 0) * 26}px)` }} />
      </div>
    </>
  );
}
