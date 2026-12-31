import { TraceCore, type TraceRequest } from "./core";

const core = new TraceCore();

self.onmessage = (event: MessageEvent<{ id: number; request: TraceRequest }>) => {
  const { id, request } = event.data;
  try {
    const { result, transfer } = core.handle(request);
    self.postMessage({ id, result }, { transfer });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
