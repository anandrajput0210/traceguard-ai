// Simulated database connection pool for payment-service. It behaves like a real bounded pool
// (fixed max, FIFO wait queue, acquire timeout) so lowering payment.db.pool_max causes real
// queueing, timeouts and cascading failures, but there is no actual database behind it.
export class PoolTimeoutError extends Error {
  constructor(details) {
    super('pool acquire timeout');
    this.details = details; // { poolMax, active, waiting }
  }
}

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

  /** Hand connections to waiting callers while there is room (also called when pool_max is raised). */
  drain() {
    while (this.queue.length > 0 && this.active < this.getMax()) {
      const waiter = this.queue.shift();
      clearTimeout(waiter.timer);
      waiter.grant();
    }
  }
}
