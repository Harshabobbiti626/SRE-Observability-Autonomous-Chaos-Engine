import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import {
  CircuitBreaker,
  CircuitOpenError,
  CircuitTimeoutError,
  createServiceMetrics,
} from "../../packages/sre-core/dist/index.js";

test("CircuitBreaker transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED", async () => {
  let currentTime = 1_000;
  const metrics = createServiceMetrics("order-service");

  const breaker = new CircuitBreaker({
    name: "payment-service",
    serviceName: "order-service",
    failureThreshold: 3,
    successThreshold: 2,
    timeoutMs: 100,
    resetTimeoutMs: 5_000,
    metrics,
    now: () => currentTime,
  });

  assert.equal(breaker.getState(), "CLOSED");

  // 3 consecutive failures trip the circuit OPEN
  for (let i = 0; i < 3; i++) {
    await assert.rejects(
      () => breaker.execute(async () => { throw new Error("downstream 503"); }),
      /downstream 503/,
    );
  }

  assert.equal(breaker.getState(), "OPEN");

  // Short-circuited without calling operation
  let invokedWhileOpen = false;
  await assert.rejects(
    () =>
      breaker.execute(async () => {
        invokedWhileOpen = true;
        return "ok";
      }),
    CircuitOpenError,
  );
  assert.equal(invokedWhileOpen, false);

  // Fallback executes cleanly while OPEN
  const fallbackRes = await breaker.execute(
    async () => "ok",
    () => "degraded-fallback",
  );
  assert.equal(fallbackRes.fromFallback, true);
  assert.equal(fallbackRes.value, "degraded-fallback");

  // Advance clock past resetTimeoutMs -> HALF_OPEN
  currentTime += 5_001;
  assert.equal(breaker.getState(), "HALF_OPEN");

  // 2 successful probes close the circuit
  const p1 = await breaker.execute(async () => "ok-1");
  assert.equal(p1.state, "HALF_OPEN");
  const p2 = await breaker.execute(async () => "ok-2");
  assert.equal(p2.state, "CLOSED");

  const promText = await metrics.registry.metrics();
  assert.match(promText, /circuit_breaker_state\{service="order-service",breaker="payment-service"\}\s+0/);
  assert.match(promText, /circuit_breaker_transitions_total\{.*from="CLOSED",to="OPEN".*\}\s+1/);
});

test("CircuitBreaker enforces timeoutMs and re-opens if HALF_OPEN probe fails", async () => {
  let currentTime = 10_000;
  const breaker = new CircuitBreaker({
    name: "payment-service",
    serviceName: "order-service",
    failureThreshold: 1,
    successThreshold: 1,
    timeoutMs: 30,
    resetTimeoutMs: 1_000,
    now: () => currentTime,
  });

  await assert.rejects(
    () =>
      breaker.execute(async () => {
        await delay(120);
        return "too-late";
      }),
    CircuitTimeoutError,
  );
  assert.equal(breaker.getState(), "OPEN");

  currentTime += 1_001;
  assert.equal(breaker.getState(), "HALF_OPEN");

  await assert.rejects(
    () => breaker.execute(async () => { throw new Error("still failing"); }),
    /still failing/,
  );
  assert.equal(breaker.getState(), "OPEN");
});

