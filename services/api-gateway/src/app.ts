import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  CircuitBreaker,
  StructuredLogger,
  createServiceMetrics,
  injectTraceHeaders,
  startServiceHttpServer,
  withSpan,
  type RunningHttpServer,
} from "@sre/core";

const GatewayOrderRequestSchema = z.object({
  amountCents: z.number().int().positive(),
});

const OrderResponseSchema = z.object({
  orderId: z.string(),
  status: z.enum(["CONFIRMED", "QUEUED_DEGRADED"]),
  paymentMode: z.enum(["synchronous", "async_fallback"]),
  fromFallback: z.boolean(),
  circuitState: z.enum(["CLOSED", "OPEN", "HALF_OPEN"]),
});

export interface ApiGatewayOptions {
  port?: number;
  orderServiceUrl: string;
  cbFailureThreshold?: number;
  cbSuccessThreshold?: number;
  cbTimeoutMs?: number;
  cbResetTimeoutMs?: number;
  logSink?: (line: string) => void;
}

export async function startApiGatewayApp(
  options: ApiGatewayOptions,
): Promise<RunningHttpServer & { breaker: CircuitBreaker }> {
  const serviceName = "api-gateway";
  const logger = new StructuredLogger(serviceName, options.logSink);
  const metrics = createServiceMetrics(serviceName);

  const breaker = new CircuitBreaker({
    name: "order-service",
    serviceName,
    failureThreshold: options.cbFailureThreshold ?? 5,
    successThreshold: options.cbSuccessThreshold ?? 2,
    timeoutMs: options.cbTimeoutMs ?? 400,
    resetTimeoutMs: options.cbResetTimeoutMs ?? 15000,
    metrics,
    logger,
  });

  const server = await startServiceHttpServer(
    {
      serviceName,
      logger,
      metrics,
      routes: {
        "GET /api/v1/orders/status": ({ sendJson }) => {
          sendJson(200, {
            service: serviceName,
            circuitBreaker: breaker.getSnapshot(),
          });
        },

        "POST /api/v1/orders": async ({ readJsonBody, sendJson, sendProblem }) => {
          await withSpan(serviceName, "gateway.submit_order", async (span) => {
            const raw = await readJsonBody();
            const parsed = GatewayOrderRequestSchema.safeParse(raw);
            if (!parsed.success) {
              sendProblem(400, "Bad Request", parsed.error.message);
              return;
            }

            const orderId = randomUUID();
            span.setAttribute("order.id", orderId);

            const execution = await breaker.execute(
              async (signal) => {
                const response = await fetch(`${options.orderServiceUrl}/orders`, {
                  method: "POST",
                  headers: injectTraceHeaders({ "content-type": "application/json" }),
                  body: JSON.stringify({ orderId, amountCents: parsed.data.amountCents }),
                  signal,
                });

                if (!response.ok) {
                  throw new Error(`order-service returned HTTP ${response.status}`);
                }

                const json = await response.json();
                return OrderResponseSchema.parse(json);
              },
              (err) => {
                logger.warn("Gateway circuit fallback triggered", {
                  order_id: orderId,
                  reason: err.message,
                });
                return {
                  orderId,
                  status: "QUEUED_DEGRADED" as const,
                  paymentMode: "async_fallback" as const,
                  fromFallback: true,
                  circuitState: breaker.getState(),
                };
              },
            );

            const statusCode = execution.value.fromFallback ? 202 : 201;
            sendJson(statusCode, {
              ...execution.value,
              gatewayCircuitState: execution.state,
            });
          });
        },
      },
    },
    options.port ?? 0,
  );

  return {
    ...server,
    breaker,
  };
}

