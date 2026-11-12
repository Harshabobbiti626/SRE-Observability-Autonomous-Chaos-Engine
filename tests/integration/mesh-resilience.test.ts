import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { startApiGatewayApp } from "../../services/api-gateway/dist/app.js";
import { startOrderApp } from "../../services/order-service/dist/app.js";
import { startPaymentApp } from "../../services/payment-service/dist/app.js";

test("End-to-end mesh trips circuit breaker on payment latency chaos and recovers cleanly", async () => {
  const payment = await startPaymentApp({
    baseLatencyMs: 10,
    enableChaosAdmin: true,
    logSink: () => {},
  });
  const order = await startOrderApp({
    paymentServiceUrl: payment.baseUrl,
    cbFailureThreshold: 3,
    cbSuccessThreshold: 2,
    cbTimeoutMs: 120,
    cbResetTimeoutMs: 400,
    logSink: () => {},
  });
  const gateway = await startApiGatewayApp({
    orderServiceUrl: order.baseUrl,
    cbFailureThreshold: 5,
    cbTimeoutMs: 500,
    logSink: () => {},
  });

  try {
    // 1. Baseline healthy request
    const healthyRes = await fetch(`${gateway.baseUrl}/api/v1/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amountCents: 1999 }),
    });
    assert.equal(healthyRes.status, 201);
    const healthyBody = (await healthyRes.json()) as { status: string; fromFallback: boolean };
    assert.equal(healthyBody.status, "CONFIRMED");
    assert.equal(healthyBody.fromFallback, false);

    // 2. Inject 400ms downstream latency (exceeds order-service 120ms timeout)
    const chaosRes = await fetch(`${payment.baseUrl}/admin/chaos`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ extraLatencyMs: 400 }),
    });
    assert.equal(chaosRes.status, 200);

    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${gateway.baseUrl}/api/v1/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amountCents: 3000 + i }),
      });
      assert.equal(res.status, 202);
    }

    assert.equal(order.breaker.getState(), "OPEN");

    // 3. Fast-fail verification while OPEN: gateway responds quickly without waiting 400ms
    const startMs = performance.now();
    const fastFailRes = await fetch(`${gateway.baseUrl}/api/v1/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amountCents: 3500 }),
    });
    const elapsedMs = performance.now() - startMs;
    assert.equal(fastFailRes.status, 202);
    const fastFailBody = (await fastFailRes.json()) as { status: string; fromFallback: boolean; circuitState: string };
    assert.equal(fastFailBody.status, "QUEUED_DEGRADED");
    assert.equal(fastFailBody.fromFallback, true);
    assert.equal(fastFailBody.circuitState, "OPEN");
    assert.ok(elapsedMs < 100, `Expected fast-fail < 100ms while OPEN, got ${elapsedMs.toFixed(1)}ms`);

    // 4. Verify Prometheus /metrics reflects OPEN state (1)
    const metricsRes = await fetch(`${order.baseUrl}/metrics`);
    const metricsText = await metricsRes.text();
    assert.match(metricsText, /circuit_breaker_state\{service="order-service",breaker="payment-service"\}\s+1/);

    // 5. Remove chaos and verify recovery CLOSED (0)
    payment.setExtraLatencyMs(0);
    await delay(450);

    for (let i = 0; i < 2; i++) {
      const recoverRes = await fetch(`${gateway.baseUrl}/api/v1/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amountCents: 4500 + i }),
      });
      assert.equal(recoverRes.status, 201);
    }

    assert.equal(order.breaker.getState(), "CLOSED");
  } finally {
    await gateway.close();
    await order.close();
    await payment.close();
  }
});

