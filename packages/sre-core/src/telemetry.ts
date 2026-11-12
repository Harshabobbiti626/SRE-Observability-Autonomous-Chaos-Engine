import { context, propagation, trace, type Span, SpanStatusCode } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-grpc";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { NodeSDK } from "@opentelemetry/sdk-node";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from "@opentelemetry/sdk-trace";

export interface TelemetryHandle {
  shutdown: () => Promise<void>;
}

/**
 * Initializes OpenTelemetry NodeSDK exporting traces via OTLP gRPC to the
 * OTel Collector Gateway. No-ops gracefully in unit/local offline mode if disabled.
 */
export function initTelemetry(serviceName: string): TelemetryHandle {
  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const disabled = process.env.OTEL_SDK_DISABLED === "true" || !otlpEndpoint;

  if (disabled) {
    return { shutdown: async () => undefined };
  }

  const traceExporter = new OTLPTraceExporter({
    url: otlpEndpoint,
  });

  const sdk = new NodeSDK({
    serviceName,
    traceExporter,
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) => {
          const url = req.url ?? "";
          return url === "/healthz" || url === "/readyz" || url === "/metrics";
        },
      }),
    ],
  });

  sdk.start();

  return {
    shutdown: async () => {
      await sdk.shutdown();
    },
  };
}

/**
 * Registers an in-memory OpenTelemetry TracerProvider with AsyncLocalStorage
 * context propagation and W3C traceparent support for deterministic tests.
 */
export function initInMemoryTelemetry(): {
  getFinishedSpans: () => ReadableSpan[];
  reset: () => void;
  shutdown: () => Promise<void>;
} {
  const exporter = new InMemorySpanExporter();
  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());

  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter })],
  });
  trace.setGlobalTracerProvider(provider);

  return {
    getFinishedSpans: () => exporter.getFinishedSpans(),
    reset: () => exporter.reset(),
    shutdown: async () => {
      await provider.shutdown();
      context.disable();
      trace.disable();
      propagation.disable();
    },
  };
}

/**
 * Injects W3C traceparent/tracestate headers into outbound fetch requests
 * so distributed traces correlate end-to-end across api-gateway -> order -> payment.
 */
export function injectTraceHeaders(headers: Record<string, string> = {}): Record<string, string> {
  const carrier: Record<string, string> = { ...headers };
  propagation.inject(context.active(), carrier);
  return carrier;
}

/**
 * Executes an async operation inside a named OpenTelemetry span.
 */
export async function withSpan<T>(
  tracerName: string,
  spanName: string,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const tracer = trace.getTracer(tracerName);
  return tracer.startActiveSpan(spanName, async (span) => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      throw err;
    } finally {
      span.end();
    }
  });
}
