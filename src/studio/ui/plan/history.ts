/** Steps to undo. Changes with the same mark, one right after the other, are one step: an arrow key that is held. */
export type History<T> = { past: T[]; now: T; future: T[]; mark: string | null };

const DEEPEST = 200;

export const begin = <T>(now: T): History<T> => ({ past: [], now, future: [], mark: null });

export function record<T>(history: History<T>, next: T, mark: string | null = null): History<T> {
  if (next === history.now) return history;
  if (mark !== null && mark === history.mark) return { ...history, now: next, future: [] };
  return { past: [...history.past, history.now].slice(-DEEPEST), now: next, future: [], mark };
}

/** The next change is a step of its own. */
export const rest = <T>(history: History<T>): History<T> => (history.mark === null ? history : { ...history, mark: null });

export function undo<T>(history: History<T>): History<T> {
  const last = history.past[history.past.length - 1];
  return last === undefined ? history : { past: history.past.slice(0, -1), now: last, future: [history.now, ...history.future], mark: null };
}

export function redo<T>(history: History<T>): History<T> {
  const [next, ...future] = history.future;
  return next === undefined ? history : { past: [...history.past, history.now], now: next, future, mark: null };
}
