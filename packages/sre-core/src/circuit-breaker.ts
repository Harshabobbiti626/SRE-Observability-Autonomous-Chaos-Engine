import type { StructuredLogger } from "./logger.js";
import type { ServiceMetrics } from "./metrics.js";

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

const STATE_CODE: Record<CircuitState, number> = {
  CLOSED: 0,
  OPEN: 1,
  HALF_OPEN: 2,
};

export interface CircuitBreakerOptions {
  name: string;
  serviceName: string;
  failureThreshold: number;
  successThreshold: number;
  timeoutMs: number;
  resetTimeoutMs: number;
  metrics?: ServiceMetrics;
  logger?: StructuredLogger;
  now?: () => number;
}

export interface CircuitExecutionResult<T> {
  value: T;
  fromFallback: boolean;
  state: CircuitState;
  durationMs: number;
}

export class CircuitOpenError extends Error {
  readonly breakerName: string;

  constructor(breakerName: string) {
    super(`Circuit breaker "${breakerName}" is OPEN; fast-failing request`);
    this.name = "CircuitOpenError";
    this.breakerName = breakerName;
  }
}

export class CircuitTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(breakerName: string, timeoutMs: number) {
    super(`Circuit breaker "${breakerName}" call timed out after ${timeoutMs}ms`);
    this.name = "CircuitTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Deterministic SRE Circuit Breaker implementing CLOSED -> OPEN -> HALF_OPEN -> CLOSED
 * state transitions with per-call timeout enforcement, Prometheus telemetry, and
 * fast-fail fallback execution to prevent cascading thread/connection exhaustion.
 */
export class CircuitBreaker {
  private state: CircuitState = "CLOSED";
  private consecutiveFailures = 0;
  private halfOpenSuccesses = 0;
  private openedAtMs = 0;
  private halfOpenProbeInFlight = false;

  private readonly opts: Required<Omit<CircuitBreakerOptions, "metrics" | "logger">> & {
    metrics?: ServiceMetrics;
    logger?: StructuredLogger;
  };

  constructor(options: CircuitBreakerOptions) {
    if (options.failureThreshold < 1) {
      throw new Error("failureThreshold must be >= 1");
    }
    if (options.successThreshold < 1) {
      throw new Error("successThreshold must be >= 1");
    }
    if (options.timeoutMs < 1) {
      throw new Error("timeoutMs must be >= 1");
    }
    if (options.resetTimeoutMs < 1) {
      throw new Error("resetTimeoutMs must be >= 1");
    }

    this.opts = {
      ...options,
      now: options.now ?? (() => Date.now()),
    };

    this.opts.metrics?.circuitBreakerState.set(
      { service: this.opts.serviceName, breaker: this.opts.name },
      STATE_CODE[this.state],
    );
  }

  getState(): CircuitState {
    if (this.state === "OPEN" && this.opts.now() - this.openedAtMs >= this.opts.resetTimeoutMs) {
      this.transitionTo("HALF_OPEN", "reset_timeout_elapsed");
    }
    return this.state;
  }

  getSnapshot(): {
    name: string;
    state: CircuitState;
    consecutiveFailures: number;
    halfOpenSuccesses: number;
  } {
    return {
      name: this.opts.name,
      state: this.getState(),
      consecutiveFailures: this.consecutiveFailures,
      halfOpenSuccesses: this.halfOpenSuccesses,
    };
  }

  async execute<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    fallback?: (error: Error) => Promise<T> | T,
  ): Promise<CircuitExecutionResult<T>> {
    const startMs = this.opts.now();
    const currentState = this.getState();

    // Reject immediately when OPEN, or when a HALF_OPEN probe is already testing recovery.
    if (currentState === "OPEN" || (currentState === "HALF_OPEN" && this.halfOpenProbeInFlight)) {
      const openErr = new CircuitOpenError(this.opts.name);
      this.opts.metrics?.circuitBreakerCallsTotal.inc({
        service: this.opts.serviceName,
        breaker: this.opts.name,
        outcome: "short_circuited",
      });
      if (fallback) {
        const fallbackValue = await fallback(openErr);
        return {
          value: fallbackValue,
          fromFallback: true,
          state: this.state,
          durationMs: this.opts.now() - startMs,
        };
      }
      throw openErr;
    }

    const isHalfOpenProbe = currentState === "HALF_OPEN";
    if (isHalfOpenProbe) {
      this.halfOpenProbeInFlight = true;
    }

    try {
      const result = await this.runWithTimeout(operation);
      this.onSuccess();
      this.opts.metrics?.circuitBreakerCallsTotal.inc({
        service: this.opts.serviceName,
        breaker: this.opts.name,
        outcome: "success",
      });
      return {
        value: result,
        fromFallback: false,
        state: this.state,
        durationMs: this.opts.now() - startMs,
      };
    } catch (rawError) {
      const err = rawError instanceof Error ? rawError : new Error(String(rawError));
      this.onFailure(err);
      this.opts.metrics?.circuitBreakerCallsTotal.inc({
        service: this.opts.serviceName,
        breaker: this.opts.name,
        outcome: err instanceof CircuitTimeoutError ? "timeout" : "failure",
      });

      if (fallback) {
        const fallbackValue = await fallback(err);
        return {
          value: fallbackValue,
          fromFallback: true,
          state: this.state,
          durationMs: this.opts.now() - startMs,
        };
      }
      throw err;
    } finally {
      if (isHalfOpenProbe) {
        this.halfOpenProbeInFlight = false;
      }
    }
  }

  private async runWithTimeout<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new CircuitTimeoutError(this.opts.name, this.opts.timeoutMs));
      }, this.opts.timeoutMs);
    });

    try {
      return await Promise.race([operation(controller.signal), timeoutPromise]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  private onSuccess(): void {
    if (this.state === "HALF_OPEN") {
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.opts.successThreshold) {
        this.consecutiveFailures = 0;
        this.halfOpenSuccesses = 0;
        this.transitionTo("CLOSED", "half_open_probe_succeeded");
      }
      return;
    }

    this.consecutiveFailures = 0;
  }

  private onFailure(err: Error): void {
    if (this.state === "HALF_OPEN") {
      this.halfOpenSuccesses = 0;
      this.openedAtMs = this.opts.now();
      this.transitionTo("OPEN", `half_open_probe_failed:${err.name}`);
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.opts.failureThreshold) {
      this.openedAtMs = this.opts.now();
      this.transitionTo("OPEN", `failure_threshold_reached:${this.consecutiveFailures}`);
    }
  }

  private transitionTo(nextState: CircuitState, reason: string): void {
    const prevState = this.state;
    if (prevState === nextState) {
      return;
    }
    this.state = nextState;

    this.opts.metrics?.circuitBreakerState.set(
      { service: this.opts.serviceName, breaker: this.opts.name },
      STATE_CODE[nextState],
    );
    this.opts.metrics?.circuitBreakerTransitionsTotal.inc({
      service: this.opts.serviceName,
      breaker: this.opts.name,
      from: prevState,
      to: nextState,
    });

    this.opts.logger?.warn("Circuit breaker state transition", {
      breaker: this.opts.name,
      from: prevState,
      to: nextState,
      reason,
      consecutive_failures: this.consecutiveFailures,
    });
  }
}

