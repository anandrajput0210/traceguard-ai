export const paymentFaultDefaults = {
  'payment.db.pool_max': 20,
  'payment.db.acquire_timeout_ms': 5000,
  'payment.gateway.latency_ms': 0,
};

/**
 * Error thrown when waiting for a connection from the bounded payment DB pool times out.
 */
export class PoolTimeoutError extends Error {
  constructor(details) {
    super('pool acquire timeout');
    this.details = details;
  }
}

/**
 * Simulated bounded DB connection pool (fixed max, FIFO wait queue, acquire timeout).
 * Lowering `payment.db.pool_max` causes real queueing, timeouts, and cascading failures.
 */
export class Pool {
  constructor(getMax) {
    this.getMax = getMax;
    this.active = 0;
    this.queue = [];
  }

  get waiting() {
    return this.queue.length;
  }

  utilization() {
    return Math.min(100, Math.round((this.active / this.getMax()) * 100));
  }

  acquire(timeoutMs) {
    return new Promise((resolve, reject) => {
      const grant = () => {
        this.active += 1;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.active -= 1;
          this.drain();
        });
      };
      if (this.queue.length === 0 && this.active < this.getMax()) return grant();

      const waiter = { grant };
      waiter.timer = setTimeout(() => {
        const details = { poolMax: this.getMax(), active: this.active, waiting: this.queue.length };
        const i = this.queue.indexOf(waiter);
        if (i >= 0) this.queue.splice(i, 1);
        reject(new PoolTimeoutError(details));
      }, timeoutMs);
      this.queue.push(waiter);
    });
  }

  /**
   * Grants connections to waiting callers while pool capacity allows.
   */
  drain() {
    while (this.queue.length > 0 && this.active < this.getMax()) {
      const waiter = this.queue.shift();
      clearTimeout(waiter.timer);
      waiter.grant();
    }
  }
}
