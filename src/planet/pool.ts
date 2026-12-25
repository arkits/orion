import type { WorkerRequest } from './worker.ts';

type Job = { resolve: (value: never) => void; worker: Worker };

/** Mesh workers. Jobs go to the least busy worker; callers keep the queue short. */
export class WorkerPool {
  private workers: { worker: Worker; load: number }[] = [];
  private jobs = new Map<number, Job>();
  private nextId = 1;

  constructor(size = Math.min(8, Math.max(2, (navigator.hardwareConcurrency || 4) - 2))) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      const entry = { worker, load: 0 };
      worker.onmessage = (event: MessageEvent<{ id: number; result: never }>) => {
        entry.load--;
        const job = this.jobs.get(event.data.id);
        this.jobs.delete(event.data.id);
        job?.resolve(event.data.result);
      };
      this.workers.push(entry);
    }
  }

  get size(): number {
    return this.workers.length;
  }

  get pending(): number {
    return this.jobs.size;
  }

  broadcast(message: WorkerRequest): void {
    for (const { worker } of this.workers) worker.postMessage(message);
  }

  run<T>(message: { type: WorkerRequest['type'] } & Record<string, unknown>): Promise<T> {
    const id = this.nextId++;
    const entry = this.workers.reduce((a, b) => (b.load < a.load ? b : a));
    entry.load++;
    return new Promise<T>((resolve) => {
      this.jobs.set(id, { resolve: resolve as (value: never) => void, worker: entry.worker });
      entry.worker.postMessage({ ...message, id });
    });
  }
}
