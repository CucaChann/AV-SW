import { SolverCore, type SolverRequest } from "./workerCore";

const core = new SolverCore();

self.onmessage = (event: MessageEvent<{ id: number; request: SolverRequest }>) => {
  const { id, request } = event.data;
  try {
    const { result, transfer } = core.handle(request);
    self.postMessage({ id, result }, { transfer });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
