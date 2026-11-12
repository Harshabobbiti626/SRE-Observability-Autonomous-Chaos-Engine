import { initTelemetry } from "@sre/core";
import { startOrderApp } from "./app.js";

const serviceName = process.env.SERVICE_NAME ?? "order-service";
const port = Number(process.env.PORT ?? "8080");
const paymentServiceUrl =
  process.env.PAYMENT_SERVICE_URL ?? "http://payment-service.chaos-demo.svc.cluster.local:8080";

const telemetry = initTelemetry(serviceName);
const app = await startOrderApp({
  port,
  paymentServiceUrl,
  cbFailureThreshold: Number(process.env.CB_FAILURE_THRESHOLD ?? "5"),
  cbSuccessThreshold: Number(process.env.CB_SUCCESS_THRESHOLD ?? "2"),
  cbTimeoutMs: Number(process.env.CB_TIMEOUT_MS ?? "250"),
  cbResetTimeoutMs: Number(process.env.CB_RESET_TIMEOUT_MS ?? "15000"),
});

async function shutdown(signal: string): Promise<void> {
  process.stdout.write(JSON.stringify({ level: "info", service: serviceName, message: `Shutting down on ${signal}` }) + "\n");
  await app.close();
  await telemetry.shutdown();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

