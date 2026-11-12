import { setTimeout as delay } from "node:timers/promises";
import type { StructuredLogger } from "@sre/core";
import type { VerifierConfig } from "./config.js";
import type { ChaosExperimentController } from "./k8s-chaos-client.js";
import type { MetricsQueryClient } from "./prometheus-client.js";

export type ExperimentVerdict =
  | "PASSED"
  | "SKIPPED_LOW_ERROR_BUDGET"
  | "SKIPPED_ACTIVE_ALERT"
  | "ABORTED_SLO_BREACH"
  | "FAILED_BREAKER_DID_NOT_TRIP"
  | "FAILED_RECOVERY_TIMEOUT";

export interface ExperimentReport {
  experimentName: string;
  verdict: ExperimentVerdict;
  startedAt: string;
  finishedAt: string;
  preFlight: {
    errorBudgetRemainingRatio: number | null;
    firingCriticalAlerts: number;
  };
  observations: {
    circuitBreakerTrippedOpen: boolean;
    maxObservedGateway5xxRatio: number;
    recoveredToClosed: boolean;
  };
  reason: string;
}

export interface GuardrailDependencies {
  config: VerifierConfig;
  prometheus: MetricsQueryClient;
  chaos: ChaosExperimentController;
  logger: StructuredLogger;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Autonomous SRE Chaos Guardrail & Verification Engine:
 * 1. Pre-flight check: verifies Sloth error budget & absence of critical burn-rate alerts.
 * 2. Injects scoped NetworkChaos latency into payment-service.
 * 3. Continuously monitors api-gateway 5xx ratio; auto-aborts on SLO safety breach.
 * 4. Asserts order-service circuit breaker tripped to OPEN (1).
 * 5. Cleans up chaos and asserts recovery back to CLOSED (0).
 */
export class AutonomousGuardrailEngine {
  private readonly deps: GuardrailDependencies;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(deps: GuardrailDependencies) {
    this.deps = deps;
    this.sleep = deps.sleep ?? ((ms) => delay(ms));
    this.now = deps.now ?? (() => Date.now());
  }

  async runExperiment(experimentName = `auto-payment-latency-${Date.now()}`): Promise<ExperimentReport> {
    const startedAt = new Date(this.now()).toISOString();
    const { config, prometheus, chaos, logger } = this.deps;

    // 1. Pre-flight SLO & Alert Gate
    const budgetRemaining = await prometheus.queryScalar(
      `min(slo:period_error_budget_remaining:ratio{sloth_service="api-gateway"})`,
    );
    const firingAlerts = await prometheus.countFiringCriticalAlerts("api-gateway");

    if (firingAlerts > 0) {
      return this.finish(experimentName, "SKIPPED_ACTIVE_ALERT", startedAt, {
        errorBudgetRemainingRatio: budgetRemaining,
        firingCriticalAlerts: firingAlerts,
      }, {
        circuitBreakerTrippedOpen: false,
        maxObservedGateway5xxRatio: 0,
        recoveredToClosed: true,
      }, `Refused chaos injection: ${firingAlerts} critical Sloth burn-rate alert(s) firing.`);
    }

    if (budgetRemaining !== null && budgetRemaining < config.minErrorBudgetRatio) {
      return this.finish(experimentName, "SKIPPED_LOW_ERROR_BUDGET", startedAt, {
        errorBudgetRemainingRatio: budgetRemaining,
        firingCriticalAlerts: firingAlerts,
      }, {
        circuitBreakerTrippedOpen: false,
        maxObservedGateway5xxRatio: 0,
        recoveredToClosed: true,
      }, `Refused chaos injection: remaining error budget (${(budgetRemaining * 100).toFixed(1)}%) < threshold (${(config.minErrorBudgetRatio * 100).toFixed(1)}%).`);
    }

    logger.info("Pre-flight SLO steady-state gate passed; injecting NetworkChaos", {
      experiment: experimentName,
      budget_remaining: budgetRemaining,
    });

    if (!config.dryRun) {
      await chaos.applyNetworkDelay({
        name: experimentName,
        namespace: config.targetNamespace,
        targetNamespace: config.demoNamespace,
        targetAppLabel: "payment-service",
        latency: "800ms",
        jitter: "100ms",
        durationSec: config.experimentDurationSec,
      });
    }

    let circuitBreakerTrippedOpen = false;
    let maxObservedGateway5xxRatio = 0;

    try {
      const deadlineMs = this.now() + config.experimentDurationSec * 1000;
      while (this.now() < deadlineMs) {
        await this.sleep(config.pollIntervalMs);

        const gateway5xxRatio =
          (await prometheus.queryScalar(
            `sum(rate(http_requests_total{service="api-gateway",status_code=~"5.."}[1m])) / clamp_min(sum(rate(http_requests_total{service="api-gateway"}[1m])), 1e-6)`,
          )) ?? 0;

        maxObservedGateway5xxRatio = Math.max(maxObservedGateway5xxRatio, gateway5xxRatio);

        if (gateway5xxRatio > config.maxGateway5xxRatio) {
          logger.error("SLO guardrail breached during chaos; auto-aborting experiment", {
            experiment: experimentName,
            gateway_5xx_ratio: gateway5xxRatio,
            max_allowed: config.maxGateway5xxRatio,
          });
          if (!config.dryRun) {
            await chaos.deleteNetworkDelay(config.targetNamespace, experimentName);
          }
          return this.finish(experimentName, "ABORTED_SLO_BREACH", startedAt, {
            errorBudgetRemainingRatio: budgetRemaining,
            firingCriticalAlerts: firingAlerts,
          }, {
            circuitBreakerTrippedOpen,
            maxObservedGateway5xxRatio,
            recoveredToClosed: false,
          }, `Auto-aborted: api-gateway 5xx ratio (${gateway5xxRatio.toFixed(4)}) exceeded safety ceiling (${config.maxGateway5xxRatio}).`);
        }

        const cbState = await prometheus.queryScalar(
          `max(circuit_breaker_state{service="order-service",breaker="payment-service"})`,
        );
        if (cbState === 1) {
          circuitBreakerTrippedOpen = true;
          logger.info("Verified circuit breaker tripped OPEN during chaos", {
            experiment: experimentName,
          });
          break;
        }
      }
    } finally {
      if (!config.dryRun) {
        await chaos.deleteNetworkDelay(config.targetNamespace, experimentName);
      }
    }

    if (!circuitBreakerTrippedOpen) {
      return this.finish(experimentName, "FAILED_BREAKER_DID_NOT_TRIP", startedAt, {
        errorBudgetRemainingRatio: budgetRemaining,
        firingCriticalAlerts: firingAlerts,
      }, {
        circuitBreakerTrippedOpen: false,
        maxObservedGateway5xxRatio,
        recoveredToClosed: false,
      }, "Circuit breaker never transitioned to OPEN (1) during the chaos window.");
    }

    // 4. Verify recovery back to CLOSED (0) after chaos ends
    let recoveredToClosed = false;
    const recoveryDeadline = this.now() + config.recoveryTimeoutMs;
    while (this.now() < recoveryDeadline) {
      await this.sleep(config.pollIntervalMs);
      const cbState = await prometheus.queryScalar(
        `max(circuit_breaker_state{service="order-service",breaker="payment-service"})`,
      );
      if (cbState === 0) {
        recoveredToClosed = true;
        break;
      }
    }

    if (!recoveredToClosed) {
      return this.finish(experimentName, "FAILED_RECOVERY_TIMEOUT", startedAt, {
        errorBudgetRemainingRatio: budgetRemaining,
        firingCriticalAlerts: firingAlerts,
      }, {
        circuitBreakerTrippedOpen: true,
        maxObservedGateway5xxRatio,
        recoveredToClosed: false,
      }, "Circuit breaker tripped OPEN as expected, but did not recover to CLOSED within recoveryTimeoutMs.");
    }

    return this.finish(experimentName, "PASSED", startedAt, {
      errorBudgetRemainingRatio: budgetRemaining,
      firingCriticalAlerts: firingAlerts,
    }, {
      circuitBreakerTrippedOpen: true,
      maxObservedGateway5xxRatio,
      recoveredToClosed: true,
    }, "Chaos experiment passed: circuit breaker tripped OPEN under latency, protected gateway SLOs, and recovered to CLOSED.");
  }

  private finish(
    experimentName: string,
    verdict: ExperimentVerdict,
    startedAt: string,
    preFlight: ExperimentReport["preFlight"],
    observations: ExperimentReport["observations"],
    reason: string,
  ): ExperimentReport {
    const report: ExperimentReport = {
      experimentName,
      verdict,
      startedAt,
      finishedAt: new Date(this.now()).toISOString(),
      preFlight,
      observations,
      reason,
    };
    this.deps.logger.info("Chaos experiment finalized", { ...report });
    return report;
  }
}

