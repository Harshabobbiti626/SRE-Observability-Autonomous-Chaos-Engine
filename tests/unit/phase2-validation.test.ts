import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import yaml from "js-yaml";

test("Tetragon TracingPolicyNamespaced defines kprobes for runtime security and tcp_connect", () => {
  const filePath = path.join(process.cwd(), "infra/tetragon/policies/runtime-security.yaml");
  const docs = yaml.loadAll(fs.readFileSync(filePath, "utf-8")) as Array<{
    kind: string;
    spec: { kprobes: Array<{ call: string }> };
  }>;

  assert.equal(docs.length, 2);
  const calls = docs.flatMap((d) => d.spec.kprobes.map((k) => k.call));
  assert.ok(calls.includes("security_bprm_check"));
  assert.ok(calls.includes("security_file_open"));
  assert.ok(calls.includes("tcp_connect"));
});

test("Argo Rollouts canary strategy references both SLO background gate and autonomous chaos gate", () => {
  const rolloutPath = path.join(process.cwd(), "infra/argo-rollouts/order-service-rollout.yaml");
  const rollout = yaml.load(fs.readFileSync(rolloutPath, "utf-8")) as {
    kind: string;
    spec: {
      strategy: {
        canary: {
          analysis: { templates: Array<{ templateName: string }> };
          steps: Array<{ setWeight?: number; analysis?: { templates: Array<{ templateName: string }> } }>;
        };
      };
    };
  };

  assert.equal(rollout.kind, "Rollout");
  const bgTemplates = rollout.spec.strategy.canary.analysis.templates.map((t) => t.templateName);
  assert.ok(bgTemplates.includes("sre-slo-error-budget-gate"));

  const inlineTemplates = rollout.spec.strategy.canary.steps
    .flatMap((s) => s.analysis?.templates ?? [])
    .map((t) => t.templateName);
  assert.ok(inlineTemplates.includes("autonomous-chaos-canary-gate"));
});

