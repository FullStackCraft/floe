// Floe also builds for Node without the DOM library. Only the browser scheduler
// needs these APIs, and none of them are required at module load time.
interface ClockWorker {
  onmessage: (() => void) | null;
  onerror: ((event: { preventDefault(): void }) => void) | null;
  terminate(): void;
}

interface Lifecycle {
  addEventListener(name: string, listener: () => void): void;
  removeEventListener(name: string, listener: () => void): void;
}

/** Schedule a heartbeat without giving a worker access to the socket or tokens. */
export function startHeartbeatClock(interval: number, tick: () => void, resume: () => void): () => void {
  const { document, window, Worker } = globalThis as typeof globalThis & {
    document?: Lifecycle & { hidden: boolean };
    window?: Lifecycle;
    Worker?: new (url: string) => ClockWorker;
  };
  let worker: ClockWorker | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;

  function stopWorker() {
    if (!worker) return;
    worker.onmessage = worker.onerror = null;
    worker.terminate();
    worker = undefined;
  }

  function fallback() {
    if (stopped || timer !== undefined) return;
    stopWorker();
    timer = setInterval(tick, interval);
  }

  if (document && Worker) {
    // Chrome may batch chained page timers at one-minute intervals in hidden tabs.
    // A dedicated clock posts a wake-up only. Frozen pages still need resume recovery.
    try {
      // Check more frequently than the send interval so a slightly early
      // wake-up or a feed-triggered send cannot cost a full extra interval.
      const script = new Blob([`setInterval(() => postMessage(null), ${interval / 4})`], { type: 'text/javascript' });
      const url = URL.createObjectURL(script);
      try {
        worker = new Worker(url);
        worker.onmessage = tick;
        worker.onerror = (event) => {
          event.preventDefault();
          fallback();
        };
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      // Blob workers can be blocked by the host's Content Security Policy.
      fallback();
    }
  } else {
    fallback();
  }

  const visible = () => { if (!document?.hidden) resume(); };
  document?.addEventListener('visibilitychange', visible);
  document?.addEventListener('resume', resume);
  window?.addEventListener('pageshow', visible);
  return () => {
    stopped = true;
    stopWorker();
    if (timer !== undefined) clearInterval(timer);
    document?.removeEventListener('visibilitychange', visible);
    document?.removeEventListener('resume', resume);
    window?.removeEventListener('pageshow', visible);
  };
}
