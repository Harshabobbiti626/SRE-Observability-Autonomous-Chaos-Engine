import { z } from "zod";

export interface MetricsQueryClient {
  queryScalar(promql: string): Promise<number | null>;
  countFiringCriticalAlerts(service: string): Promise<number>;
}

const PromVectorResponseSchema = z.object({
  status: z.literal("success"),
  data: z.object({
    resultType: z.string(),
    result: z.array(
      z.object({
        metric: z.record(z.string(), z.string()),
        value: z.tuple([z.number(), z.string()]).optional(),
      }),
    ),
  }),
});

/**
 * Queries Prometheus HTTP API v1 for Sloth error budgets, active critical alerts,
 * gateway 5xx error ratios, and circuit breaker state transitions.
 */
export class HttpPrometheusClient implements MetricsQueryClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async queryScalar(promql: string): Promise<number | null> {
    const url = `${this.baseUrl}/api/v1/query?query=${encodeURIComponent(promql)}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      throw new Error(`Prometheus query failed (${response.status}): ${promql}`);
    }
    const json = await response.json();
    const parsed = PromVectorResponseSchema.parse(json);
    const first = parsed.data.result[0];
    if (!first?.value) {
      return null;
    }
    const numeric = Number(first.value[1]);
    return Number.isFinite(numeric) ? numeric : null;
  }

  async countFiringCriticalAlerts(service: string): Promise<number> {
    const promql = `count(ALERTS{alertstate="firing",severity="critical",sloth_service="${service}"})`;
    const count = await this.queryScalar(promql);
    return count ?? 0;
  }
}

