import type { Pixels } from "./ink";
import { traceSquare } from "./square";

self.onmessage = (event: MessageEvent<Pixels>) => {
  try {
    const found = traceSquare(event.data);
    self.postMessage(found, { transfer: found.square ? [found.square.data.buffer] : [] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
