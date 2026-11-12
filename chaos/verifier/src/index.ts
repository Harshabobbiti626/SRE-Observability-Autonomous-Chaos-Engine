import { StructuredLogger } from "@sre/core";
import { loadVerifierConfig } from "./config.js";
import { AutonomousGuardrailEngine } from "./guardrail-engine.js";
import { KubeChaosMeshController } from "./k8s-chaos-client.js";
import { HttpPrometheusClient } from "./prometheus-client.js";

export * from "./config.js";
export * from "./guardrail-engine.js";
export * from "./k8s-chaos-client.js";
export * from "./prometheus-client.js";

async function main(): Promise<void> {
  const config = loadVerifierConfig();
  const logger = new StructuredLogger("chaos-verifier");
  const prometheus = new HttpPrometheusClient(config.prometheusUrl);
  const chaos = new KubeChaosMeshController();

  const engine = new AutonomousGuardrailEngine({
    config,
    prometheus,
    chaos,
    logger,
  });

  const report = await engine.runExperiment();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);

  if (
    report.verdict === "ABORTED_SLO_BREACH" ||
    report.verdict === "FAILED_BREAKER_DID_NOT_TRIP" ||
    report.verdict === "FAILED_RECOVERY_TIMEOUT"
  ) {
    process.exitCode = 1;
  }
}

const isEntrypoint = process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("index.ts");
if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(`Fatal chaos-verifier error: ${err instanceof Error ? err.stack : String(err)}\n`);
    process.exit(1);
  });
}

