# ADR-005: Cilium Tetragon Runtime Security & Argo Rollouts Chaos-Gated Canaries

- **Status**: Accepted
- **Date**: 2026-11-12

## Context
Phase 1 established zero-trust L3/L4/L7 network policies via Cilium and scheduled chaos drills via Chaos Mesh. However, network policies alone cannot detect unexpected process executions inside pods, and traditional Kubernetes `Deployment` rollouts do not verify circuit-breaker resilience under fault injection before promoting canary releases to 100% traffic.

## Decision
1. **Cilium Tetragon (`infra/tetragon/`)**: Deploy Tetragon with Prometheus `ServiceMonitor` metrics and `TracingPolicyNamespaced` CRDs (`chaos-demo-runtime-guard`, `chaos-demo-tcp-connect-audit`) to monitor kernel-level `security_bprm_check`, `security_file_open`, and `tcp_connect` events across `chaos-demo` pods.
2. **Argo Rollouts Chaos-Gated Canaries (`infra/argo-rollouts/`)**: Replace unmanaged promotion with an Argo `Rollout` for `order-service` backed by two `AnalysisTemplate` gates:
   - `sre-slo-error-budget-gate`: Continuous background Prometheus check enforcing Sloth error budget >= 20% and 5xx ratio < 1%.
   - `autonomous-chaos-canary-gate`: Inline Kubernetes `Job` executing `chaos-verifier` at 25% canary traffic before promoting to 50% and 100%.

## Consequences
- **Pros**: Zero-sidecar kernel runtime auditing; automated rollback if a canary regresses error budget or fails circuit-breaker chaos verification.
- **Cons**: Requires Argo Rollouts controller in the cluster if deploying the `Rollout` CRD (base Kustomize overlay preserves standard `Deployment`s so clusters without Argo Rollouts still deploy cleanly).

