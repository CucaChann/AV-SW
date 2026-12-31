/** Finds plans on another thread, so that the page stays usable. */
import { answer, type FindRequest } from "./findCore";

const scope = self as unknown as { onmessage: ((event: MessageEvent<FindRequest>) => void) | null; postMessage(message: unknown): void };

scope.onmessage = ({ data }) => {
  try {
    scope.postMessage({ result: answer(data) });
  } catch (error) {
    scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
