/** Does one slow step of reading a drawing in the background. */
import { TASKS, type TaskName } from "./tasks";
import { DrawingError } from "./types";

export type Order = { task: TaskName; input: unknown };
export type Answer = { result: unknown } | { advice: string | null; error: string };

/** The part of a worker's surroundings that is needed here; the project's types are those of a page. */
const port = self as unknown as { onmessage: (event: MessageEvent<Order>) => void; postMessage(answer: Answer, give?: Transferable[]): void };

port.onmessage = async ({ data: { task, input } }) => {
  try {
    const result = await (TASKS[task] as (input: unknown) => Promise<object>)(input);
    port.postMessage({ result }, Object.values(result).flatMap((value) => (value instanceof Float64Array ? [value.buffer as ArrayBuffer] : [])));
  } catch (error) {
    port.postMessage({ advice: error instanceof DrawingError ? error.message : null, error: String(error) });
  }
};
