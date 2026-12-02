/** Fixed-window rate limiter, per key, in memory. */
export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string): boolean => {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start >= windowMs) {
      windows.set(key, { start: t, count: 1 });
      if (windows.size > 5000) for (const [k, v] of windows) if (t - v.start >= windowMs) windows.delete(k);
      return true;
    }
    w.count += 1;
    return w.count <= limit;
  };
}

/** Caps how many runs execute at once in this server instance. */
export function createSlots(max: number) {
  let active = 0;
  return {
    acquire(): (() => void) | null {
      if (active >= max) return null;
      active += 1;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          active -= 1;
        }
      };
    },
    get active() {
      return active;
    },
  };
}
