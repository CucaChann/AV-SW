/** From a file to a plan that can be built: open it, choose the page, set the size, correct what was found. */
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { UnitSystem } from "../../model/units";
import type { ScaleGuess } from "../../plan/detect";
import { emptyDraft, joinPieces } from "../../plan/edit";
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
import { Rescue } from "./Rescue";
import { edgesOf } from "./size";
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

type Editing = { draft: PlanDraft; name: string; height?: number; notes: readonly string[]; picture?: string; lines?: DrawnLines; /** Something was done on it already. */ worked?: boolean };
type Step =
  | { at: "problem"; text: string }
  | { at: "busy"; text: string }
  | { at: "pages"; drawing: Drawing }
  | { at: "size"; sheet: Sheet; guesses: ScaleGuess[]; choices?: Choices }
  | { at: "edit"; editing: Editing };

/** "Lake house_A-101.pdf" -> "Lake house A-101". */
const titleOf = (name: string) => name.replace(/\.(pdf|dxf|png|jpe?g|webp)$/i, "").replace(/[_\s]+/g, " ").trim().slice(0, 60).trim() || "Floor plan";
/** The name of a page counts when somebody gave it: "Page 2" says nothing about a floor. */
const titleOn = (file: string, page: string) => (/^Page \d+$/.test(page) || titleOf(file).includes(page) ? titleOf(file) : `${titleOf(file).slice(0, 40).trim()}, ${titleOf(page)}`);

export function PlanImport({ file, units: givenUnits = "imperial", onUnits, onDone, onCancel }: PlanImportProps) {
  const [step, setStep] = useState<Step>(() => (file ? { at: "busy", text: `Opening ${file.name}` } : { at: "edit", editing: { draft: emptyDraft(), name: "Floor plan", notes: [] } }));
  const [units, showUnits] = useState(givenUnits);
  const drawing = useRef<Drawing | null>(null);
  const title = useRef("");
  const small = useRef<Promise<string | null>>(Promise.resolve(null));
  /** The plan as it was shown last, to go on with after something failed. */
  const kept = useRef<FinishedPlan | null>(null);
  const keep = (plan: FinishedPlan) => {
    kept.current = plan;
  };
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
    title.current = several ? titleOn(from.name, from.pages[page].name) : titleOf(from.name);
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
      const { draft: found, laid, notes } = known ?? (await asked!.answer);
      const draft = joinPieces(found);
      const image = await small.current;
      if (!wanted()) return null;
      kept.current = null;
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
          lines: { segments: edgesOf(sheet), arcs: sheet.arcs, texts: sheet.texts, bounds: sheet.bounds, laid },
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
        <Rescue
          instead={(retry) => (
            <Simple title="Floor plan" onBack={onCancel}>
              <Problem text="Something went wrong here. Your plan is kept as it was before the last step.">
                <Button
                  primary
                  onClick={() => {
                    if (kept.current) setStep({ at: "edit", editing: { ...editing, ...kept.current, worked: true } });
                    retry();
                  }}
                >
                  Go on with the plan
                </Button>
                <Button onClick={onCancel}>Leave</Button>
              </Problem>
            </Simple>
          )}
        >
          <PlanEditor {...editing} units={units} onUnits={setUnits} onKeep={keep} onDone={onDone} onCancel={() => (back.current ? setStep(back.current) : onCancel())} />
        </Rescue>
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
    <div {...drop}>
      <Simple title={step.at === "pages" ? "Which page is the plan?" : "Floor plan"} onBack={cancel}>
        {step.at === "busy" ? (
          <div className="pl-busy" role="status">
            <Lamp />
            <p>{step.text}</p>
            <i />
            <Button onClick={cancel}>Cancel</Button>
          </div>
        ) : step.at === "problem" ? (
          <Problem text={step.text}>
            <Button primary icon="open" onClick={() => void pickDrawing().then((chosen) => chosen && open(chosen))}>
              Choose another file
            </Button>
            <button type="button" className="st-button" onClick={() => setStep({ at: "edit", editing: { draft: emptyDraft(), name: "Floor plan", notes: [] } })}>
              <PlanIcon name="pencil" size={16} />
              Draw one yourself
            </button>
          </Problem>
        ) : (
          <Pages drawing={step.drawing} onPick={(page) => void readPage(step.drawing, page)} />
        )}
      </Simple>
    </div>
  );
}

/** A screen with nothing but a title and what is under it. */
function Simple({ title, onBack, children }: { title: string; onBack(): void; children: ReactNode }) {
  return (
    <section className="pl-steps pl-simple" aria-label="Floor plan">
      <header className="st-topbar pl-top">
        <IconButton icon="back" label="Back" onClick={onBack} />
        <h1 ref={arrive} tabIndex={-1} key={title}>
          {title}
        </h1>
      </header>
      {children}
    </section>
  );
}

const Problem = ({ text, children }: { text: string; children: ReactNode }) => (
  <div className="pl-busy">
    <p className="st-problem" role="alert">
      {text}
    </p>
    <div className="pl-buttons">{children}</div>
  </div>
);

/** The pages of a drawing. Small pictures of the later ones come one after the other. */
function Pages({ drawing, onPick }: { drawing: Drawing; onPick(page: number): void }) {
  const [, draw] = useState(0);
  useEffect(() => {
    let gone = false;
    void (async () => {
      for (let i = 0; i < drawing.pages.length && !gone; i += 1) {
        if (drawing.pages[i].preview || !drawing.preview) continue;
        await drawing.preview(i).catch(() => null);
        if (!gone) draw(i + 1);
      }
    })();
    return () => {
      gone = true;
    };
  }, [drawing]);
  return (
    <ul className="pl-pages">
      {drawing.pages.map((page, i) => (
        <li key={i}>
          <button type="button" onClick={() => onPick(i)}>
            <span style={{ aspectRatio: Math.min(2.4, Math.max(0.5, page.aspect)) }}>{page.preview ? <img src={page.preview} alt="" /> : <PlanIcon name="fit" size={28} />}</span>
            <b>{page.name}</b>
          </button>
        </li>
      ))}
    </ul>
  );
}
