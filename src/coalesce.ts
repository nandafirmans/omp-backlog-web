/**
 * Wraps `load` so overlapping calls share work. A call made while a load is running waits for one
 * follow-up load that starts after it, so every caller still sees data at least as new as its call.
 */
export function coalesce(load: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  const start = () => {
    running = load().finally(() => { running = null; });
    return running;
  };
  return () => {
    if (queued) return queued;
    if (!running) return start();
    queued = running.catch(() => undefined).then(() => { queued = null; return start(); });
    return queued;
  };
}
