import { setTimeout as delay } from "node:timers/promises";
import { startPaymentApp } from "../services/payment-service/dist/app.js";
import { startOrderApp } from "../services/order-service/dist/app.js";
import { startApiGatewayApp } from "../services/api-gateway/dist/app.js";

async function postOrder(gatewayUrl, amountCents) {
  const start = performance.now();
  const res = await fetch(`${gatewayUrl}/api/v1/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amountCents }),
  });
  const body = await res.json();
  return { status: res.status, durationMs: Math.round(performance.now() - start), body };
}

async function runSimulation() {
  const payment = await startPaymentApp({ baseLatencyMs: 20, enableChaosAdmin: true, logSink: () => {} });
  const order = await startOrderApp({
    paymentServiceUrl: payment.baseUrl,
    cbFailureThreshold: 3,
    cbSuccessThreshold: 2,
    cbTimeoutMs: 180,
    cbResetTimeoutMs: 1200,
    logSink: () => {},
  });
  const gateway = await startApiGatewayApp({
    orderServiceUrl: order.baseUrl,
    cbFailureThreshold: 5,
    cbTimeoutMs: 500,
    logSink: () => {},
  });

  try {
    console.log("1. [Baseline] Sending 5 healthy orders...");
    for (let i = 0; i < 5; i++) {
      const r = await postOrder(gateway.baseUrl, 2500 + i);
      console.log(`   Order #${i + 1}: HTTP ${r.status}, status=${r.body.status}, cb=${r.body.circuitState}, ${r.durationMs}ms`);
    }

    console.log("\n2. [Chaos Injected] Injecting +650ms network latency into payment-service...");
    payment.setExtraLatencyMs(650);

    for (let i = 0; i < 6; i++) {
      const r = await postOrder(gateway.baseUrl, 4000 + i);
      console.log(`   Chaos Order #${i + 1}: HTTP ${r.status}, status=${r.body.status}, fallback=${r.body.fromFallback}, cb=${r.body.circuitState}, ${r.durationMs}ms`);
    }

    console.log(`\n   Verified order-service Circuit Breaker state: ${order.breaker.getState()}`);

    console.log("\n3. [Recovery] Removing payment-service latency & waiting 1300ms for HALF_OPEN...");
    payment.setExtraLatencyMs(0);
    await delay(1300);

    for (let i = 0; i < 3; i++) {
      const r = await postOrder(gateway.baseUrl, 5000 + i);
      console.log(`   Recovery Order #${i + 1}: HTTP ${r.status}, status=${r.body.status}, cb=${r.body.circuitState}, ${r.durationMs}ms`);
    }

    const metricsRes = await fetch(`${order.baseUrl}/metrics`);
    const metricsText = await metricsRes.text();
    const cbStateLine = metricsText.split("\n").find((l) => l.startsWith("circuit_breaker_state{"));
    console.log(`\n4. [Telemetry Snapshot] ${cbStateLine ?? "circuit_breaker_state missing"}`);
    console.log("Autonomous local chaos simulation completed successfully.");
  } finally {
    await gateway.close();
    await order.close();
    await payment.close();
  }
}

runSimulation().catch((err) => {
  console.error(err);
  process.exit(1);
});

