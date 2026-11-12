import assert from "node:assert/strict";
import test from "node:test";
import { validateAllManifests } from "../../scripts/validate-manifests.mjs";

test("All Kubernetes, Cilium, OTel, Tempo, Loki, Sloth, and Chaos Mesh manifests are valid", () => {
  const { checked, errors } = validateAllManifests(process.cwd());
  assert.equal(errors.length, 0, `Manifest validation errors:\n${errors.join("\n")}`);
  assert.ok(checked.length >= 20, `Expected >= 20 manifests checked, got ${checked.length}`);
});

