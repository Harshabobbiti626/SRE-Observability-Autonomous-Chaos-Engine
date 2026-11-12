import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "prom-client";

export interface ServiceMetrics {
  registry: Registry;
  httpRequestsTotal: Counter<"service" | "method" | "route" | "status_code">;
  httpRequestDurationSeconds: Histogram<"service" | "method" | "route" | "status_code">;
  inFlightRequests: Gauge<"service">;
  maxConcurrency: Gauge<"service">;
  saturationBreachesTotal: Counter<"service">;
  circuitBreakerState: Gauge<"service" | "breaker">;
  circuitBreakerTransitionsTotal: Counter<"service" | "breaker" | "from" | "to">;
  circuitBreakerCallsTotal: Counter<"service" | "breaker" | "outcome">;
}

/**
 * Creates an isolated Prometheus Registry exposing all Four Golden Signals
 * (Traffic, Errors, Latency, Saturation) plus Circuit Breaker state telemetry
 * consumed by Sloth SLO rules and the Autonomous Chaos Verifier.
 */
export function createServiceMetrics(serviceName: string, concurrencyLimit = 100): ServiceMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: serviceName });
  collectDefaultMetrics({ register: registry });

  const httpRequestsTotal = new Counter({
    name: "http_requests_total",
    help: "Total HTTP requests processed by the service",
    labelNames: ["service", "method", "route", "status_code"] as const,
    registers: [registry],
  });

  const httpRequestDurationSeconds = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request latency distribution in seconds",
    labelNames: ["service", "method", "route", "status_code"] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1.0, 2.5, 5.0],
    registers: [registry],
  });

  const inFlightRequests = new Gauge({
    name: "sre_in_flight_requests",
    help: "Current number of active in-flight HTTP requests",
    labelNames: ["service"] as const,
    registers: [registry],
  });

  const maxConcurrency = new Gauge({
    name: "sre_max_concurrency",
    help: "Configured concurrency capacity threshold for saturation tracking",
    labelNames: ["service"] as const,
    registers: [registry],
  });
  maxConcurrency.set({ service: serviceName }, concurrencyLimit);

  const saturationBreachesTotal = new Counter({
    name: "sre_saturation_breaches_total",
    help: "Requests arriving while concurrency saturation exceeded 80% threshold",
    labelNames: ["service"] as const,
    registers: [registry],
  });

  const circuitBreakerState = new Gauge({
    name: "circuit_breaker_state",
    help: "Circuit breaker state (0=CLOSED, 1=OPEN, 2=HALF_OPEN)",
    labelNames: ["service", "breaker"] as const,
    registers: [registry],
  });

  const circuitBreakerTransitionsTotal = new Counter({
    name: "circuit_breaker_transitions_total",
    help: "Total circuit breaker state transitions",
    labelNames: ["service", "breaker", "from", "to"] as const,
    registers: [registry],
  });

  const circuitBreakerCallsTotal = new Counter({
    name: "circuit_breaker_calls_total",
    help: "Total calls executed through a circuit breaker by outcome",
    labelNames: ["service", "breaker", "outcome"] as const,
    registers: [registry],
  });

  return {
    registry,
    httpRequestsTotal,
    httpRequestDurationSeconds,
    inFlightRequests,
    maxConcurrency,
    saturationBreachesTotal,
    circuitBreakerState,
    circuitBreakerTransitionsTotal,
    circuitBreakerCallsTotal,
  };
}

