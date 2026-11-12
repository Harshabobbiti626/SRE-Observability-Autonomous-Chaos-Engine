import { initTelemetry } from "@sre/core";
import { startPaymentApp } from "./app.js";

const serviceName = process.env.SERVICE_NAME ?? "payment-service";
const port = Number(process.env.PORT ?? "8080");
const baseLatencyMs = Number(process.env.BASE_LATENCY_MS ?? "25");
const enableChaosAdmin = process.env.ENABLE_CHAOS_ADMIN === "true";

const telemetry = initTelemetry(serviceName);
const app = await startPaymentApp({ port, baseLatencyMs, enableChaosAdmin });

async function shutdown(signal: string): Promise<void> {
  process.stdout.write(JSON.stringify({ level: "info", service: serviceName, message: `Shutting down on ${signal}` }) + "\n");
  await app.close();
  await telemetry.shutdown();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

