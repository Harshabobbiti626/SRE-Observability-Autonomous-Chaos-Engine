import { z } from "zod";

const VerifierConfigSchema = z.object({
  prometheusUrl: z.string().url().default("http://prometheus-kube-prometheus-prometheus.observability.svc.cluster.local:9090"),
  targetNamespace: z.string().min(1).default("chaos-testing"),
  demoNamespace: z.string().min(1).default("chaos-demo"),
  minErrorBudgetRatio: z.coerce.number().min(0).max(1).default(0.2),
  maxGateway5xxRatio: z.coerce.number().min(0).max(1).default(0.02),
  experimentDurationSec: z.coerce.number().int().min(10).max(1800).default(120),
  pollIntervalMs: z.coerce.number().int().min(100).max(30000).default(5000),
  recoveryTimeoutMs: z.coerce.number().int().min(500).max(300000).default(45000),
  dryRun: z.coerce.boolean().default(false),
});

export type VerifierConfig = z.infer<typeof VerifierConfigSchema>;

export function loadVerifierConfig(env: NodeJS.ProcessEnv = process.env): VerifierConfig {
  return VerifierConfigSchema.parse({
    prometheusUrl: env.PROMETHEUS_URL,
    targetNamespace: env.TARGET_NAMESPACE,
    demoNamespace: env.DEMO_NAMESPACE,
    minErrorBudgetRatio: env.MIN_ERROR_BUDGET_RATIO,
    maxGateway5xxRatio: env.MAX_GATEWAY_5XX_RATIO,
    experimentDurationSec: env.EXPERIMENT_DURATION_SEC,
    pollIntervalMs: env.POLL_INTERVAL_MS,
    recoveryTimeoutMs: env.RECOVERY_TIMEOUT_MS,
    dryRun: env.DRY_RUN === "true",
  });
}

