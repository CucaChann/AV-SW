/** Asks for the size and the plan in a drawing, on another thread where that is possible. */
import type { FindOptions, Found, ScaleGuess } from "../../plan/detect";
import type { Sheet } from "../../plan/read";
import { answer, type FindRequest } from "./findCore";

export type Asked<T> = { answer: Promise<T>; /** Stops the work; the answer never comes. */ stop(): void };

function ask<T extends Found | ScaleGuess[]>(request: FindRequest): Asked<T> {
  // The picture isn't needed for this, and it is by far the largest part.
  const light: FindRequest = { ...request, sheet: { ...request.sheet, picture: null } };
  let worker: Worker | null = null;
  let stopped = false;
  const here = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    return stopped ? new Promise<T>(() => {}) : (answer(light) as T);
  };
  const there = () =>
    new Promise<T>((resolve, reject) => {
      worker = new Worker(new URL("./findWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<{ result?: T; error?: string }>) => {
        worker?.terminate();
        if (data.result) resolve(data.result);
        else reject(new Error(data.error));
      };
      // Its script didn't load: the page does the work itself.
      worker.onerror = (event) => {
        event.preventDefault();
        worker?.terminate();
        here().then(resolve, reject);
      };
      worker.postMessage(light);
    });
  return {
    answer: typeof Worker === "undefined" ? here() : there().catch((error: unknown) => (worker ? Promise.reject(error) : here())),
    stop() {
      stopped = true;
      worker?.terminate();
    },
  };
}

export const askSize = (sheet: Sheet) => ask<ScaleGuess[]>({ sheet });
export const askPlan = (sheet: Sheet, options: FindOptions) => ask<Found>({ sheet, options });
