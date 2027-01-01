/** Traces pictures on a background thread, so that the page stays alive. */
import type { Pixels } from "./ink";
import { traceSquare, type Found } from "./square";

type Answer = Found | { error: string };

export async function traceAside(pixels: Pixels): Promise<Found> {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  } catch {
    // Some embedded pages forbid workers; the page stands still for a moment, but it works.
    return traceSquare(pixels);
  }
  try {
    const answer = await new Promise<Answer>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<Answer>) => resolve(event.data);
      worker.onerror = worker.onmessageerror = () => reject(new Error("The tracing worker stopped."));
      worker.postMessage(pixels);
    });
    if ("error" in answer) throw new Error(answer.error);
    return answer;
  } finally {
    worker.terminate();
  }
}
