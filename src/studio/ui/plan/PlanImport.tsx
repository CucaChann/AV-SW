/** From a file to a plan that can be built: open it, choose the page, set the size, correct what was found. */
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { UnitSystem } from "../../model/units";
import type { ScaleGuess } from "../../plan/detect";
import { emptyDraft } from "../../plan/edit";
import { underlayOf } from "../../plan/lay";
import { DRAWING_FILES, DrawingError, openDrawing, type Drawing, type Sheet } from "../../plan/read";
import type { PlanDraft } from "../../plan/types";
import { Button, IconButton } from "../controls";
import { Lamp } from "../StartScreen";
import { arrive } from "./arrive";
import { askPlan, askSize } from "./find";
import { PlanIcon } from "./icons";
import { smallPicture } from "./picture";
import { PlanEditor, type DrawnLines, type FinishedPlan } from "./PlanEditor";
import { SizeStep, type Choices, type Sized } from "./SizeStep";
import "./plan.css";

export type PlanImportProps = {
  /** Opens right away; without it an empty sheet is drawn on. */
  file: File | null;
  units?: UnitSystem;
  onUnits?(units: UnitSystem): void;
  onDone(plan: FinishedPlan): void;
  onCancel(): void;
};

/** Asks for a drawing; null when the person cancels. */
export function pickDrawing(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = DRAWING_FILES;
    input.addEventListener("cancel", () => resolve(null));
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.click();
  });
}

/** Files that plans come in too: the readers say what to do with those they can't open. */
const TRIED = ".dwg,.dgn,.skp,.rvt,.ifc,.tif,.tiff,.heic,.heif,.gif,.bmp,.avif,.svg,.zip";

export const isDrawing = ({ name }: Pick<File, "name">) => `${DRAWING_FILES},${TRIED}`.split(",").some((ending) => name.toLowerCase().endsWith(ending));

type Editing = { draft: PlanDraft; name: string; notes: readonly string[]; picture?: string; lines?: DrawnLines };
type Step =
  | { at: "problem"; text: string }
  | { at: "busy"; text: string }
  | { at: "pages"; drawing: Drawing }
  | { at: "size"; sheet: Sheet; guesses: ScaleGuess[]; choices?: Choices }
  | { at: "edit"; editing: Editing };

/** "Lake house_A-101.pdf" -> "Lake house A-101". */
const titleOf = (name: string) => name.replace(/\.(pdf|dxf|png|jpe?g|webp)$/i, "").replace(/[_\s]+/g, " ").trim().slice(0, 60) || "Floor plan";

export function PlanImport({ file, units: givenUnits = "imperial", onUnits, onDone, onCancel }: PlanImportProps) {
  const [step, setStep] = useState<Step>(() => (file ? { at: "busy", text: `Opening ${file.name}` } : { at: "edit", editing: { draft: emptyDraft(), name: "Floor plan", notes: [] } }));
  const [units, showUnits] = useState(givenUnits);
  const drawing = useRef<Drawing | null>(null);
  const title = useRef("");
  const small = useRef<Promise<string | null>>(Promise.resolve(null));
  /** Where "Back" and "Cancel" lead; null leaves the import. */
  const back = useRef<Step | null>(null);
  /** Counts up with everything that is started; what belongs to an older number is no longer wanted. */
  const turn = useRef(0);
  const stop = useRef<() => void>(() => {});

  const setUnits = (next: UnitSystem) => {
    showUnits(next);
    onUnits?.(next);
  };
  /** Runs a job that can be left at any time. */
  const run = async (text: string, job: (wanted: () => boolean) => Promise<Step | null>) => {
    turn.current += 1;
    const mine = turn.current;
    const wanted = () => mine === turn.current;
    setStep({ at: "busy", text });
    try {
      const next = await job(wanted);
      if (next && wanted()) setStep(next);
    } catch (error) {
      if (wanted()) setStep({ at: "problem", text: error instanceof DrawingError ? error.message : "This file can't be read. Try another one, or save it again as a PDF." });
    }
  };
  const readPage = (from: Drawing, page: number) => {
    const several = from.pages.length > 1;
    title.current = titleOf(several ? from.pages[page].name : from.name);
    back.current = several ? { at: "pages", drawing: from } : null;
    return run(several ? `Reading ${from.pages[page].name}` : "Reading the drawing", async (wanted) => {
      const sheet = await from.read(page);
      if (!wanted()) return null;
      small.current = sheet.picture ? smallPicture(sheet.picture.image).catch(() => null) : Promise.resolve(null);
      const asked = askSize(sheet);
      stop.current = asked.stop;
      return { at: "size", sheet, guesses: await asked.answer };
    });
  };
  const open = (chosen: File) =>
    run(`Opening ${chosen.name}`, async (wanted) => {
      drawing.current?.close();
      drawing.current = null;
      back.current = null;
      const opened = await openDrawing(chosen);
      if (!wanted()) {
        opened.close();
        return null;
      }
      drawing.current = opened;
      if (opened.pages.length > 1) return { at: "pages", drawing: opened };
      void readPage(opened, 0);
      return null;
    });
  const use = (sheet: Sheet, { meters, within, found: known }: Sized) =>
    run("Looking for walls, doors and rooms", async (wanted) => {
      const asked = known ? null : askPlan(sheet, { meters, ...(within ? { within } : {}) });
      stop.current = asked?.stop ?? (() => {});
      const { draft, laid, notes } = known ?? (await asked!.answer);
      const image = await small.current;
      if (!wanted()) return null;
      const placed = underlayOf(sheet, laid);
      const underlay = placed && image ? { ...placed, image } : undefined;
      const none = draft.plan.walls.length === 0 ? ["No walls were found. Draw them over the drawing with the wall tool."] : [];
      return {
        at: "edit",
        editing: {
          draft: { ...draft, plan: { ...draft.plan, ...(underlay ? { underlay } : {}) } },
          name: title.current,
          notes: [...none, ...notes],
          picture: sheet.picture?.image,
          lines: { segments: sheet.lines.map(({ a, b }) => [a, b] as const), arcs: sheet.arcs, bounds: sheet.bounds, laid },
        },
      };
    });

  useEffect(() => {
    if (file) void open(file);
    return () => {
      turn.current += 1;
      stop.current();
      drawing.current?.close();
      drawing.current = null;
    };
    // Another file is another import: the caller gives it a new key.
  }, []);

  const cancel = () => {
    turn.current += 1;
    stop.current();
    if (back.current) setStep(back.current);
    else onCancel();
  };
  const drop = {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const [dropped] = event.dataTransfer.files;
      if (dropped && step.at !== "edit") void open(dropped);
    },
  };

  if (step.at === "edit") {
    const { editing } = step;
    return (
      <div {...drop}>
        <PlanEditor {...editing} units={units} onUnits={setUnits} onDone={onDone} onCancel={() => (back.current ? setStep(back.current) : onCancel())} />
      </div>
    );
  }
  if (step.at === "size") {
    return (
      <div {...drop}>
        <SizeStep
          sheet={step.sheet}
          guesses={step.guesses}
          choices={step.choices}
          units={units}
          onUnits={setUnits}
          onUse={(sized, choices) => {
            back.current = { ...step, choices };
            void use(step.sheet, sized);
          }}
          onBack={() => {
            const { current } = drawing;
            back.current = null;
            if (current && current.pages.length > 1) setStep({ at: "pages", drawing: current });
            else onCancel();
          }}
        />
      </div>
    );
  }
  return (
    <section className="pl-steps pl-simple" aria-label="Floor plan" {...drop}>
      <header className="st-topbar pl-top">
        <IconButton icon="back" label="Back" onClick={cancel} />
        <h1 ref={arrive} tabIndex={-1} key={step.at}>
          {step.at === "pages" ? "Which page is the plan?" : "Floor plan"}
        </h1>
      </header>
      {step.at === "busy" ? (
        <div className="pl-busy" role="status">
          <Lamp />
          <p>{step.text}</p>
          <i />
          <Button onClick={cancel}>Cancel</Button>
        </div>
      ) : step.at === "problem" ? (
        <div className="pl-busy">
          <p className="st-problem" role="alert">
            {step.text}
          </p>
          <div className="pl-buttons">
            <Button primary icon="open" onClick={() => void pickDrawing().then((chosen) => chosen && open(chosen))}>
              Choose another file
            </Button>
            <button type="button" className="st-button" onClick={() => setStep({ at: "edit", editing: { draft: emptyDraft(), name: "Floor plan", notes: [] } })}>
              <PlanIcon name="pencil" size={16} />
              Draw one yourself
            </button>
          </div>
        </div>
      ) : (
        <ul className="pl-pages">
          {step.drawing.pages.map((page, i) => (
            <li key={i}>
              <button type="button" onClick={() => void readPage(step.drawing, i)}>
                <span style={{ aspectRatio: Math.min(2.4, Math.max(0.5, page.aspect)) }}>{page.preview ? <img src={page.preview} alt="" /> : <PlanIcon name="fit" size={28} />}</span>
                <b>{page.name}</b>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
