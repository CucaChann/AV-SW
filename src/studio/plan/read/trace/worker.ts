import type { Pixels } from "./ink";
import { trace } from "./trace";

self.onmessage = (event: MessageEvent<Pixels>) => {
  try {
    self.postMessage({ traced: trace(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
