import { trace } from "@opentelemetry/api";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  service: string;
  message: string;
  trace_id?: string;
  span_id?: string;
  [key: string]: unknown;
}

/**
 * Structured JSON logger that automatically injects active OpenTelemetry
 * trace_id and span_id for Grafana Loki -> Tempo trace correlation.
 */
export class StructuredLogger {
  private readonly service: string;
  private readonly sink: (line: string) => void;

  constructor(service: string, sink: (line: string) => void = (line) => process.stdout.write(`${line}\n`)) {
    this.service = service;
    this.sink = sink;
  }

  info(message: string, fields: Record<string, unknown> = {}): void {
    this.emit("info", message, fields);
  }

  warn(message: string, fields: Record<string, unknown> = {}): void {
    this.emit("warn", message, fields);
  }

  error(message: string, fields: Record<string, unknown> = {}): void {
    this.emit("error", message, fields);
  }

  debug(message: string, fields: Record<string, unknown> = {}): void {
    this.emit("debug", message, fields);
  }

  private emit(level: LogLevel, message: string, fields: Record<string, unknown>): void {
    const activeSpan = trace.getActiveSpan();
    const spanContext = activeSpan?.spanContext();

    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      service: this.service,
      message,
      ...(spanContext ? { trace_id: spanContext.traceId, span_id: spanContext.spanId } : {}),
      ...fields,
    };

    this.sink(JSON.stringify(entry));
  }
}

