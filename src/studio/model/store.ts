/** Holds the open document, the selection and the undo history. */
import { standOnRugs } from "./operations";
import type { Selection, StudioDocument } from "./types";

export type StudioState = {
  document: StudioDocument;
  selection: Selection;
  canUndo: boolean;
  canRedo: boolean;
  /** A drag or slider move is in progress. */
  interacting: boolean;
};

const HISTORY_LIMIT = 200;

export class StudioStore {
  private state: StudioState;
  private past: StudioDocument[] = [];
  private future: StudioDocument[] = [];
  private listeners = new Set<() => void>();
  /** Changes with the same key join one undo step until `settle` is called. */
  private openKey: string | null = null;

  constructor(opened: StudioDocument) {
    const document = standOnRugs(opened);
    this.state = { document, selection: null, canUndo: false, canRedo: false, interacting: false };
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getState = () => this.state;

  get document() {
    return this.state.document;
  }

  private set(patch: Partial<StudioState>) {
    this.state = { ...this.state, ...patch, canUndo: this.past.length > 0, canRedo: this.future.length > 0 };
    for (const listener of this.listeners) listener();
  }

  /**
   * Applies an edit. Pass `key` for continuous edits (drags, sliders): the whole
   * gesture becomes one undo step.
   */
  change(update: (document: StudioDocument) => StudioDocument, options: { key?: string; selection?: Selection } = {}) {
    const before = this.state.document;
    const changed = update(before);
    const document = changed.elements === before.elements && changed.fixtures === before.fixtures ? changed : standOnRugs(changed);
    const selection = options.selection === undefined ? this.state.selection : options.selection;
    if (document === before) {
      if (selection !== this.state.selection) this.set({ selection });
      return;
    }
    const joined = options.key !== undefined && options.key === this.openKey;
    if (!joined) {
      this.past.push(before);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
    }
    this.future = [];
    this.openKey = options.key ?? null;
    this.set({ document, selection: stillThere(document, selection), interacting: options.key !== undefined });
  }

  /** Changes that aren't worth an undo step: the active scene, the time of day, exposure, units. `dragging` until `settle` is called. */
  adjust(update: (document: StudioDocument) => StudioDocument, dragging = false) {
    const document = update(this.state.document);
    if (document !== this.state.document) this.set(dragging ? { document, interacting: true } : { document });
  }

  /** Ends a continuous edit. */
  settle() {
    this.openKey = null;
    if (this.state.interacting) this.set({ interacting: false });
  }

  select(selection: Selection) {
    const { selection: current } = this.state;
    if (current?.kind === selection?.kind && current?.id === selection?.id) return;
    this.set({ selection });
  }

  undo() {
    const document = this.past.pop();
    if (!document) return;
    this.future.push(this.state.document);
    this.openKey = null;
    this.set({ document: keepView(document, this.state.document), selection: stillThere(document, this.state.selection), interacting: false });
  }

  redo() {
    const document = this.future.pop();
    if (!document) return;
    this.past.push(this.state.document);
    this.openKey = null;
    this.set({ document: keepView(document, this.state.document), selection: stillThere(document, this.state.selection), interacting: false });
  }

  /** Opens another document and forgets the history. */
  open(document: StudioDocument) {
    this.past = [];
    this.future = [];
    this.openKey = null;
    this.set({ document: standOnRugs(document), selection: null, interacting: false });
  }
}

/** Undo changes the design, not what the user is looking at or the files they loaded. */
function keepView(document: StudioDocument, current: StudioDocument): StudioDocument {
  const activeSceneId = document.scenes.some((scene) => scene.id === current.activeSceneId) ? current.activeSceneId : document.activeSceneId;
  const loaded = current.ies.filter((file) => !document.ies.some((item) => item.id === file.id));
  return { ...document, view: current.view, activeSceneId, ies: loaded.length > 0 ? [...document.ies, ...loaded] : document.ies };
}

function stillThere(document: StudioDocument, selection: Selection): Selection {
  if (!selection || selection.kind === "surface") return selection;
  const items: Array<{ id: string }> =
    selection.kind === "fixture" ? document.fixtures : selection.kind === "run" ? document.runs : document.elements;
  return items.some((item) => item.id === selection.id) ? selection : null;
}
