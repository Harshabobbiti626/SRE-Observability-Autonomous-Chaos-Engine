import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  StructuredLogger,
  createServiceMetrics,
  startServiceHttpServer,
  withSpan,
  type RunningHttpServer,
} from "@sre/core";

const AuthorizePaymentSchema = z.object({
  orderId: z.string().min(1),
  amountCents: z.number().int().positive(),
});

const ChaosAdminSchema = z.object({
  extraLatencyMs: z.number().int().min(0).max(30000),
});

export interface PaymentAppOptions {
  port?: number;
  baseLatencyMs?: number;
  enableChaosAdmin?: boolean;
  logSink?: (line: string) => void;
}

export async function startPaymentApp(
  options: PaymentAppOptions = {},
): Promise<RunningHttpServer & { setExtraLatencyMs: (ms: number) => void }> {
  const serviceName = "payment-service";
  const logger = new StructuredLogger(serviceName, options.logSink);
  const metrics = createServiceMetrics(serviceName);
  const baseLatencyMs = options.baseLatencyMs ?? 20;
  let extraLatencyMs = 0;

  const server = await startServiceHttpServer(
    {
      serviceName,
      logger,
      metrics,
      routes: {
        "POST /payments/authorize": async ({ readJsonBody, sendJson, sendProblem }) => {
          await withSpan(serviceName, "payment.authorize", async (span) => {
            const raw = await readJsonBody();
            const parsed = AuthorizePaymentSchema.safeParse(raw);
            if (!parsed.success) {
              sendProblem(400, "Invalid Payment Request", parsed.error.message);
              return;
            }

            const totalDelay = baseLatencyMs + extraLatencyMs;
            span.setAttribute("payment.order_id", parsed.data.orderId);
            span.setAttribute("payment.simulated_delay_ms", totalDelay);

            if (totalDelay > 0) {
              await delay(totalDelay);
            }

            const transactionId = randomUUID();
            logger.info("Payment authorized", {
              order_id: parsed.data.orderId,
              transaction_id: transactionId,
              latency_ms: totalDelay,
            });

            sendJson(200, {
              authorized: true,
              transactionId,
              orderId: parsed.data.orderId,
              amountCents: parsed.data.amountCents,
            });
          });
        },

        "POST /admin/chaos": async ({ readJsonBody, sendJson, sendProblem }) => {
          if (!options.enableChaosAdmin) {
            sendProblem(403, "Forbidden", "Local chaos admin endpoint is disabled");
            return;
          }
          const raw = await readJsonBody();
          const parsed = ChaosAdminSchema.safeParse(raw);
          if (!parsed.success) {
            sendProblem(400, "Invalid Chaos Config", parsed.error.message);
            return;
          }
          extraLatencyMs = parsed.data.extraLatencyMs;
          logger.warn("Updated payment-service simulated chaos latency", {
            extra_latency_ms: extraLatencyMs,
          });
          sendJson(200, { extraLatencyMs });
        },
      },
    },
    options.port ?? 0,
  );

  return {
    ...server,
    setExtraLatencyMs: (ms: number) => {
      extraLatencyMs = Math.max(0, ms);
    },
  };
}

