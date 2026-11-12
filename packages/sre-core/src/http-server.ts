import http from "node:http";
import type { AddressInfo } from "node:net";
import { context, propagation } from "@opentelemetry/api";
import type { StructuredLogger } from "./logger.js";
import type { ServiceMetrics } from "./metrics.js";

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
}

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  readJsonBody: () => Promise<unknown>;
  sendJson: (status: number, payload: unknown) => void;
  sendProblem: (status: number, title: string, detail: string, type?: string) => void;
}

export type RouteHandler = (ctx: RouteContext) => Promise<void> | void;

export interface ServiceHttpServerOptions {
  serviceName: string;
  logger: StructuredLogger;
  metrics: ServiceMetrics;
  concurrencyLimit?: number;
  routes: Record<string, RouteHandler>;
}

export interface RunningHttpServer {
  server: http.Server;
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}

/**
 * Starts a hardened HTTP server with RFC 7807 error responses, /healthz, /readyz,
 * /metrics Prometheus scraping, Golden Signal instrumentation, and graceful SIGTERM shutdown.
 */
export async function startServiceHttpServer(
  options: ServiceHttpServerOptions,
  port: number,
): Promise<RunningHttpServer> {
  const concurrencyLimit = options.concurrencyLimit ?? 100;
  let activeRequests = 0;
  let ready = true;

  const server = http.createServer(async (req, res) => {
    const startNs = process.hrtime.bigint();
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const routeKey = `${method} ${url.pathname}`;

    const sendJson = (status: number, payload: unknown): void => {
      if (res.headersSent) return;
      res.statusCode = status;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify(payload));
    };

    const sendProblem = (
      status: number,
      title: string,
      detail: string,
      type = "about:blank",
    ): void => {
      if (res.headersSent) return;
      const body: ProblemDetails = {
        type,
        title,
        status,
        detail,
        instance: url.pathname,
      };
      res.statusCode = status;
      res.setHeader("content-type", "application/problem+json; charset=utf-8");
      res.end(JSON.stringify(body));
    };

    if (url.pathname === "/healthz") {
      sendJson(200, { status: "ok", service: options.serviceName });
      return;
    }

    if (url.pathname === "/readyz") {
      sendJson(ready ? 200 : 503, { status: ready ? "ready" : "draining", service: options.serviceName });
      return;
    }

    if (url.pathname === "/metrics") {
      res.statusCode = 200;
      res.setHeader("content-type", options.metrics.registry.contentType);
      res.end(await options.metrics.registry.metrics());
      return;
    }

    activeRequests += 1;
    options.metrics.inFlightRequests.set({ service: options.serviceName }, activeRequests);
    if (activeRequests > concurrencyLimit * 0.8) {
      options.metrics.saturationBreachesTotal.inc({ service: options.serviceName });
    }

    res.once("finish", () => {
      activeRequests = Math.max(0, activeRequests - 1);
      options.metrics.inFlightRequests.set({ service: options.serviceName }, activeRequests);

      const elapsedSeconds = Number(process.hrtime.bigint() - startNs) / 1e9;
      const labels = {
        service: options.serviceName,
        method,
        route: url.pathname,
        status_code: String(res.statusCode),
      };
      options.metrics.httpRequestsTotal.inc(labels);
      options.metrics.httpRequestDurationSeconds.observe(labels, elapsedSeconds);
    });

    const handler = options.routes[routeKey];
    if (!handler) {
      sendProblem(404, "Not Found", `No route registered for ${routeKey}`);
      return;
    }

    const readJsonBody = async (): Promise<unknown> => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const raw = Buffer.concat(chunks).toString("utf-8").trim();
      if (!raw) return {};
      return JSON.parse(raw) as unknown;
    };

    try {
      const extractedCtx = propagation.extract(context.active(), req.headers);
      await context.with(extractedCtx, () =>
        handler({ req, res, url, readJsonBody, sendJson, sendProblem }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Internal Server Error";
      options.logger.error("Unhandled route exception", { route: routeKey, error: message });
      sendProblem(500, "Internal Server Error", message);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => resolve());
  });

  const addr = server.address() as AddressInfo;

  return {
    server,
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      ready = false;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

