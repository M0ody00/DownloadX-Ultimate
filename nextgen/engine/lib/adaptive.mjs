// DownloadX NextGen v4: bounded AIMD concurrency, server back-pressure and progress sampling.
// All adaptive controls affect requests for one download only, never global user network settings.
export function retryAfterMs(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const s = String(Array.isArray(value) ? value[0] : value).trim();
  if (/^\d{1,10}$/.test(s)) return Math.min(30_000, Number(s) * 1000);
  const date = Date.parse(s);
  return Number.isFinite(date) ? Math.max(0, Math.min(30_000, date - now)) : null;
}

export function autoChunkBytes(size, workers = 6) {
  if (!Number.isSafeInteger(size) || size < 1) return 2 * 1024 * 1024;
  if (!Number.isInteger(workers) || workers < 1 || workers > 12) throw new Error('Workers outside safe bounds');
  const sizeTargets = [256 * 1024, 1024 * 1024, 2 * 1024 * 1024, 4 * 1024 * 1024, 8 * 1024 * 1024, 16 * 1024 * 1024, 32 * 1024 * 1024];
  // Generate enough pieces to load-balance across workers without excessive checkpoint writes.
  const desiredPieces = Math.max(workers * 8, Math.min(1024, Math.ceil(size / (1024 * 1024))));
  const min = Math.max(16 * 1024, Math.ceil(size / 12_000));
  return sizeTargets.find(n => n >= min && n >= size / desiredPieces) ?? 32 * 1024 * 1024;
}

export class AdaptiveTransferGate {
  constructor(max, { enabled = true, clock = () => Date.now(), onChange = () => {} } = {}) {
    if (!Number.isInteger(max) || max < 1 || max > 12) throw new Error('Invalid concurrency limit');
    this.max = max;
    this.enabled = enabled && max > 1;
    this.limit = this.enabled ? Math.min(max, 4) : max;
    this.active = 0;
    this.successes = 0;
    this.cooldownUntil = 0;
    this.clock = clock;
    this.onChange = onChange;
    this.reductions = 0;
    this.increases = 0;
    this.waiters = new Set();
  }
  async acquire(signal) {
    while (true) {
      if (signal?.aborted) throw new Error('Canceled');
      const now = this.clock();
      if (this.active < this.limit && now >= this.cooldownUntil) {
        this.active++;
        return;
      }
      await new Promise((resolve, reject) => {
        let timer;
        let settled = false;
        const finish = error => {
          if (settled) return;
          settled = true;
          if (timer !== undefined) clearTimeout(timer);
          this.waiters.delete(wake);
          signal?.removeEventListener('abort', abort);
          if (error) reject(error); else resolve();
        };
        const wake = () => finish();
        const abort = () => finish(new Error('Canceled'));
        this.waiters.add(wake);
        if (this.cooldownUntil > now) timer = setTimeout(wake, this.cooldownUntil - now);
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    }
  }
  wakeWaiters() { for (const wake of [...this.waiters]) wake(); }
  release() {
    if (this.active < 1) throw new Error('Adaptive gate released without active request');
    this.active--;
    this.wakeWaiters();
  }
  success() {
    if (!this.enabled || this.limit >= this.max || this.clock() < this.cooldownUntil) return;
    this.successes++;
    if (this.successes >= this.limit * 2) {
      this.limit++; this.increases++; this.successes = 0;
      this.wakeWaiters();
      this.onChange({ type: 'increase', workers: this.limit });
    }
  }
  throttle(ms = 0, { status } = {}) {
    if (!this.enabled) return;
    const before = this.limit;
    this.limit = Math.max(1, Math.floor(this.limit / 2));
    this.successes = 0;
    const cooldown = Math.max(100, Math.min(30_000, Number(ms) || 0));
    this.cooldownUntil = Math.max(this.cooldownUntil, this.clock() + cooldown);
    this.reductions++;
    this.wakeWaiters();
    this.onChange({ type: 'backpressure', status: status ?? null, workers: this.limit, cooldownMs: cooldown, reduced: this.limit < before });
  }
}

export class TransferSpeedEstimator {
  constructor({ alpha = 0.25, clock = () => Date.now() } = {}) {
    if (!(alpha > 0 && alpha <= 1)) throw new Error('Invalid smoothing alpha');
    this.clock = clock; this.alpha = alpha; this.previous = null; this.ema = 0;
  }
  record(bytes) {
    const now = this.clock();
    if (!Number.isFinite(bytes) || bytes < 0) throw new Error('Invalid bytes count');
    if (this.previous === null) { this.previous = { at: now, bytes }; return this.ema; }
    const dt = now - this.previous.at;
    if (dt >= 250) {
      const delta = Math.max(0, bytes - this.previous.bytes);
      const instantaneous = Math.round(1000 * delta / dt);
      this.ema = this.ema === 0 ? instantaneous : Math.round(this.alpha * instantaneous + (1 - this.alpha) * this.ema);
      this.previous = { at: now, bytes };
    }
    return this.ema;
  }
}
