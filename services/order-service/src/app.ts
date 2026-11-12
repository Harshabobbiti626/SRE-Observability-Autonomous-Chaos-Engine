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

const CreateOrderSchema = z.object({
  orderId: z.string().min(1).optional(),
  amountCents: z.number().int().positive(),
});

const PaymentResponseSchema = z.object({
  authorized: z.boolean(),
  transactionId: z.string(),
});

export interface OrderAppOptions {
  port?: number;
  paymentServiceUrl: string;
  cbFailureThreshold?: number;
  cbSuccessThreshold?: number;
  cbTimeoutMs?: number;
  cbResetTimeoutMs?: number;
  now?: () => number;
  logSink?: (line: string) => void;
}

export async function startOrderApp(
  options: OrderAppOptions,
): Promise<RunningHttpServer & { breaker: CircuitBreaker }> {
  const serviceName = "order-service";
  const logger = new StructuredLogger(serviceName, options.logSink);
  const metrics = createServiceMetrics(serviceName);

  const breaker = new CircuitBreaker({
    name: "payment-service",
    serviceName,
    failureThreshold: options.cbFailureThreshold ?? 5,
    successThreshold: options.cbSuccessThreshold ?? 2,
    timeoutMs: options.cbTimeoutMs ?? 250,
    resetTimeoutMs: options.cbResetTimeoutMs ?? 15000,
    metrics,
    logger,
    ...(options.now ? { now: options.now } : {}),
  });

  const server = await startServiceHttpServer(
    {
      serviceName,
      logger,
      metrics,
      routes: {
        "GET /orders/status": ({ sendJson }) => {
          sendJson(200, {
            service: serviceName,
            circuitBreaker: breaker.getSnapshot(),
          });
        },

        "POST /orders": async ({ readJsonBody, sendJson, sendProblem }) => {
          await withSpan(serviceName, "order.create", async (span) => {
            const raw = await readJsonBody();
            const parsed = CreateOrderSchema.safeParse(raw);
            if (!parsed.success) {
              sendProblem(400, "Invalid Order Payload", parsed.error.message);
              return;
            }

            const orderId = parsed.data.orderId ?? randomUUID();
            span.setAttribute("order.id", orderId);

            type OrderExecutionPayload = {
              orderId: string;
              status: "CONFIRMED" | "QUEUED_DEGRADED";
              paymentMode: "synchronous" | "async_fallback";
              transactionId: string | null;
            };

            const execution = await breaker.execute<OrderExecutionPayload>(
              async (signal) => {
                const response = await fetch(`${options.paymentServiceUrl}/payments/authorize`, {
                  method: "POST",
                  headers: injectTraceHeaders({ "content-type": "application/json" }),
                  body: JSON.stringify({ orderId, amountCents: parsed.data.amountCents }),
                  signal,
                });

                if (!response.ok) {
                  throw new Error(`payment-service returned HTTP ${response.status}`);
                }

                const json = await response.json();
                const validated = PaymentResponseSchema.parse(json);
                return {
                  orderId,
                  status: "CONFIRMED" as const,
                  paymentMode: "synchronous" as const,
                  transactionId: validated.transactionId,
                };
              },
              (err) => {
                logger.warn("Payment circuit fallback activated; queueing async capture", {
                  order_id: orderId,
                  reason: err.message,
                  circuit_state: breaker.getState(),
                });
                return {
                  orderId,
                  status: "QUEUED_DEGRADED" as const,
                  paymentMode: "async_fallback" as const,
                  transactionId: null,
                };
              },
            );

            const statusCode = execution.fromFallback ? 202 : 201;
            sendJson(statusCode, {
              ...execution.value,
              fromFallback: execution.fromFallback,
              circuitState: execution.state,
              downstreamDurationMs: execution.durationMs,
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

