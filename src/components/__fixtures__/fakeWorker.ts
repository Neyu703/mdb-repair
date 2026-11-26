import { vi } from "vitest";
import type { WorkerResult } from "../../core/diagnosis.worker";

/** Stand-in for the diagnosis worker: tests answer through reply() and fail(). */
export class FakeWorker {
  onmessage: ((event: MessageEvent<WorkerResult>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  reply(data: WorkerResult): void {
    this.onmessage?.({ data } as MessageEvent<WorkerResult>);
  }

  fail(): void {
    this.onerror?.({} as ErrorEvent);
  }
}

/** Factory for useDiagnosis that records every worker it creates. */
export function workerFactory(): { create: () => Worker; workers: FakeWorker[] } {
  const workers: FakeWorker[] = [];
  const create = vi.fn(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  return { create, workers };
}
