import assert from "node:assert/strict";
import test from "node:test";
import { StructuredLogger } from "../../packages/sre-core/dist/index.js";
import {
  AutonomousGuardrailEngine,
  loadVerifierConfig,
  type ChaosExperimentController,
  type MetricsQueryClient,
  type NetworkDelaySpec,
} from "../../chaos/verifier/dist/index.js";

class MockChaosController implements ChaosExperimentController {
  applied: NetworkDelaySpec[] = [];
  deleted: string[] = [];

  async applyNetworkDelay(spec: NetworkDelaySpec): Promise<void> {
    this.applied.push(spec);
  }

  async deleteNetworkDelay(_namespace: string, name: string): Promise<void> {
    this.deleted.push(name);
  }
}

test("GuardrailEngine skips chaos when critical Sloth burn-rate alert is firing", async () => {
  const chaos = new MockChaosController();
  const prometheus: MetricsQueryClient = {
    queryScalar: async () => 0.95,
    countFiringCriticalAlerts: async () => 1,
  };

  const engine = new AutonomousGuardrailEngine({
    config: loadVerifierConfig({ PROMETHEUS_URL: "http://prom.local:9090" }),
    prometheus,
    chaos,
    logger: new StructuredLogger("chaos-verifier-test", () => {}),
    sleep: async () => {},
  });

  const report = await engine.runExperiment("test-exp-alert");
  assert.equal(report.verdict, "SKIPPED_ACTIVE_ALERT");
  assert.equal(chaos.applied.length, 0);
});

test("GuardrailEngine skips chaos when remaining error budget is below threshold", async () => {
  const chaos = new MockChaosController();
  const prometheus: MetricsQueryClient = {
    queryScalar: async () => 0.12,
    countFiringCriticalAlerts: async () => 0,
  };

  const engine = new AutonomousGuardrailEngine({
    config: loadVerifierConfig({ MIN_ERROR_BUDGET_RATIO: "0.20" }),
    prometheus,
    chaos,
    logger: new StructuredLogger("chaos-verifier-test", () => {}),
    sleep: async () => {},
  });

  const report = await engine.runExperiment("test-exp-budget");
  assert.equal(report.verdict, "SKIPPED_LOW_ERROR_BUDGET");
  assert.equal(chaos.applied.length, 0);
});

test("GuardrailEngine auto-aborts and deletes NetworkChaos if api-gateway 5xx breaches ceiling", async () => {
  const chaos = new MockChaosController();
  const prometheus: MetricsQueryClient = {
    queryScalar: async (promql) => {
      if (promql.includes("slo:period_error_budget_remaining:ratio")) return 0.85;
      if (promql.includes('status_code=~"5.."')) return 0.08;
      return 0;
    },
    countFiringCriticalAlerts: async () => 0,
  };

  const engine = new AutonomousGuardrailEngine({
    config: loadVerifierConfig({ MAX_GATEWAY_5XX_RATIO: "0.02", EXPERIMENT_DURATION_SEC: "30" }),
    prometheus,
    chaos,
    logger: new StructuredLogger("chaos-verifier-test", () => {}),
    sleep: async () => {},
  });

  const report = await engine.runExperiment("test-exp-abort");
  assert.equal(report.verdict, "ABORTED_SLO_BREACH");
  assert.equal(chaos.applied.length, 1);
  assert.ok(chaos.deleted.includes("test-exp-abort"));
});

test("GuardrailEngine passes when circuit breaker trips OPEN during chaos and recovers CLOSED", async () => {
  const chaos = new MockChaosController();
  let cbChecks = 0;

  const prometheus: MetricsQueryClient = {
    queryScalar: async (promql) => {
      if (promql.includes("slo:period_error_budget_remaining:ratio")) return 0.92;
      if (promql.includes('status_code=~"5.."')) return 0.001;
      if (promql.includes("circuit_breaker_state")) {
        cbChecks += 1;
        return cbChecks === 1 ? 1 : 0;
      }
      return 0;
    },
    countFiringCriticalAlerts: async () => 0,
  };

  const engine = new AutonomousGuardrailEngine({
    config: loadVerifierConfig({ EXPERIMENT_DURATION_SEC: "30", POLL_INTERVAL_MS: "100" }),
    prometheus,
    chaos,
    logger: new StructuredLogger("chaos-verifier-test", () => {}),
    sleep: async () => {},
  });

  const report = await engine.runExperiment("test-exp-pass");
  assert.equal(report.verdict, "PASSED");
  assert.equal(report.observations.circuitBreakerTrippedOpen, true);
  assert.equal(report.observations.recoveredToClosed, true);
  assert.equal(chaos.applied.length, 1);
  assert.equal(chaos.deleted.length, 1);
});

