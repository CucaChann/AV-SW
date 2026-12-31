/** Runs slow steps in a worker, so that the page stays usable. */
import type { TaskInput, TaskName, TaskResult } from "./tasks";
import { DrawingError } from "./types";
import type { Answer, Order } from "./worker";

/** Where there are no workers, as in tests, and for `quick` work, the step runs right here. */
export async function aside<K extends TaskName>(task: K, input: TaskInput<K>, { quick = false, give = [] }: { quick?: boolean; give?: Transferable[] } = {}): Promise<TaskResult<K>> {
  if (quick || typeof Worker === "undefined") {
    const { TASKS } = await import("./tasks");
    return (TASKS[task] as (input: TaskInput<K>) => Promise<TaskResult<K>>)(input);
  }
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  return new Promise<TaskResult<K>>((done, fail) => {
    worker.onmessage = ({ data }: MessageEvent<Answer>) => ("result" in data ? done(data.result as TaskResult<K>) : fail(data.advice ? new DrawingError(data.advice) : new Error(data.error)));
    worker.onerror = (event) => fail(new Error(event.message || "The drawing could not be read."));
    worker.postMessage({ task, input } satisfies Order, give);
  }).finally(() => worker.terminate());
}
