/** Traces pictures on a background thread, so that the page stays alive. */
import type { Pixels } from "./ink";
import { trace, type Traced } from "./trace";

type Answer = { traced?: Traced; error?: string };

export async function traceAside(pixels: Pixels): Promise<Traced> {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  } catch {
    // Some embedded pages forbid workers; the page stands still for a moment, but it works.
    return trace(pixels);
  }
  try {
    const { traced, error } = await new Promise<Answer>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<Answer>) => resolve(event.data);
      worker.onerror = worker.onmessageerror = () => reject(new Error("The tracing worker stopped."));
      worker.postMessage(pixels);
    });
    if (!traced) throw new Error(error);
    return traced;
  } finally {
    worker.terminate();
  }
}
