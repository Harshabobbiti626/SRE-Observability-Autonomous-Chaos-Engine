import assert from "node:assert/strict";
import test from "node:test";
import { initInMemoryTelemetry } from "../../packages/sre-core/dist/index.js";
import { startApiGatewayApp } from "../../services/api-gateway/dist/app.js";
import { startOrderApp } from "../../services/order-service/dist/app.js";
import { startPaymentApp } from "../../services/payment-service/dist/app.js";

interface ParsedLog {
  service: string;
  message: string;
  trace_id?: string;
  span_id?: string;
}

test("Distributed trace_id correlates across api-gateway -> order-service -> payment-service logs, spans, and Golden Signal metrics", async () => {
  const telemetry = initInMemoryTelemetry();
  const capturedLogs: ParsedLog[] = [];
  const logSink = (line: string) => {
    capturedLogs.push(JSON.parse(line) as ParsedLog);
  };

  const payment = await startPaymentApp({ baseLatencyMs: 5, logSink });
  const order = await startOrderApp({ paymentServiceUrl: payment.baseUrl, logSink });
  const gateway = await startApiGatewayApp({ orderServiceUrl: order.baseUrl, logSink });

  try {
    const res = await fetch(`${gateway.baseUrl}/api/v1/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amountCents: 4999 }),
    });
    assert.equal(res.status, 201);

    // 1. Assert all 3 spans share the exact same distributed traceId
    const spans = telemetry.getFinishedSpans();
    const spanNames = spans.map((s) => s.name);
    assert.ok(spanNames.includes("gateway.submit_order"));
    assert.ok(spanNames.includes("order.create"));
    assert.ok(spanNames.includes("payment.authorize"));

    const traceIds = new Set(spans.map((s) => s.spanContext().traceId));
    assert.equal(traceIds.size, 1, `Expected 1 shared traceId across all spans, got ${traceIds.size}`);
    const [sharedTraceId] = [...traceIds];
    assert.match(sharedTraceId ?? "", /^[0-9a-f]{32}$/);

    // 2. Assert structured JSON logs from payment-service carry the exact same trace_id
    const paymentLog = capturedLogs.find(
      (l) => l.service === "payment-service" && l.message === "Payment authorized",
    );
    assert.ok(paymentLog, "Expected Payment authorized structured JSON log");
    assert.equal(paymentLog.trace_id, sharedTraceId);
    assert.match(paymentLog.span_id ?? "", /^[0-9a-f]{16}$/);

    // 3. Assert Prometheus /metrics matches Sloth Golden Signal queries
    const gatewayMetrics = await (await fetch(`${gateway.baseUrl}/metrics`)).text();
    assert.match(gatewayMetrics, /http_requests_total\{.*service="api-gateway".*status_code="201".*\}\s+1/);
    assert.match(gatewayMetrics, /http_request_duration_seconds_bucket\{.*le="0\.3".*service="api-gateway".*\}/);
    assert.match(gatewayMetrics, /sre_in_flight_requests\{service="api-gateway"\}\s+0/);
    assert.match(gatewayMetrics, /sre_max_concurrency\{service="api-gateway"\}\s+100/);
  } finally {
    await gateway.close();
    await order.close();
    await payment.close();
    await telemetry.shutdown();
  }
});

