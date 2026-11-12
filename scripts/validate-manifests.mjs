import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

const ROOT = process.cwd();
const TARGET_DIRS = ["infra", "observability", "chaos"];

function collectFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      results.push(...collectFiles(fullPath));
    } else if (/\.(ya?ml|json)$/i.test(entry.name) && entry.name !== "package.json" && entry.name !== "tsconfig.json" && entry.name !== "package-lock.json") {
      results.push(fullPath);
    }
  }
  return results;
}

export function validateAllManifests(rootDir = ROOT) {
  const errors = [];
  const checked = [];

  for (const relDir of TARGET_DIRS) {
    const files = collectFiles(path.join(rootDir, relDir));
    for (const file of files) {
      const rel = path.relative(rootDir, file);
      const raw = fs.readFileSync(file, "utf-8");

      if (file.endsWith(".json")) {
        try {
          JSON.parse(raw);
          checked.push(rel);
        } catch (err) {
          errors.push(`${rel}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
        }
        continue;
      }

      try {
        const docs = yaml.loadAll(raw).filter((d) => d !== null && d !== undefined);
        if (docs.length === 0) {
          errors.push(`${rel}: YAML file is empty`);
          continue;
        }

        const isHelmValues = path.basename(file).includes("values");
        const isKindConfig = rel.includes("kind-cluster.yaml");

        for (const [idx, doc] of docs.entries()) {
          if (typeof doc !== "object" || doc === null) {
            errors.push(`${rel}#${idx}: expected YAML mapping`);
            continue;
          }
          const obj = doc;

          if (!isHelmValues && !isKindConfig) {
            if (!obj.apiVersion || !obj.kind) {
              errors.push(`${rel}#${idx}: missing required Kubernetes apiVersion or kind`);
            }
            if (obj.kind === "PrometheusServiceLevel") {
              const slos = obj.spec?.slos ?? [];
              for (const slo of slos) {
                const errQ = slo.sli?.events?.error_query ?? "";
                const totQ = slo.sli?.events?.total_query ?? "";
                if (!errQ.includes("{{.window}}") || !totQ.includes("{{.window}}")) {
                  errors.push(`${rel}#${idx}: Sloth SLO "${slo.name}" must use [{{.window}}] template placeholder`);
                }
              }
            }
            if (obj.kind === "NetworkChaos" && (!obj.spec?.selector || !obj.spec?.action)) {
              errors.push(`${rel}#${idx}: NetworkChaos missing spec.selector or spec.action`);
            }
            if ((obj.kind === "TracingPolicy" || obj.kind === "TracingPolicyNamespaced") && !Array.isArray(obj.spec?.kprobes)) {
              errors.push(`${rel}#${idx}: Tetragon ${obj.kind} missing spec.kprobes`);
            }
            if (obj.kind === "AnalysisTemplate" && !Array.isArray(obj.spec?.metrics)) {
              errors.push(`${rel}#${idx}: Argo AnalysisTemplate missing spec.metrics`);
            }
            if (obj.kind === "Rollout" && !obj.spec?.strategy?.canary) {
              errors.push(`${rel}#${idx}: Argo Rollout missing spec.strategy.canary`);
            }
          }
        }
        checked.push(rel);
      } catch (err) {
        errors.push(`${rel}: invalid YAML (${err instanceof Error ? err.message : String(err)})`);
      }
    }
  }

  return { checked, errors };
}

const isMain = process.argv[1]?.endsWith("validate-manifests.mjs");
if (isMain) {
  const { checked, errors } = validateAllManifests();
  console.log(`Validated ${checked.length} manifest/config files.`);
  if (errors.length > 0) {
    console.error("Validation errors:");
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log("All manifests passed structural validation.");
}

