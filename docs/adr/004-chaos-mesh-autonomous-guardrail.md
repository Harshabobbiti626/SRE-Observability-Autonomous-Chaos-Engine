# ADR-004: Chaos Mesh + Autonomous SLO Guardrail & Verifier Engine

- **Status**: Accepted
- **Date**: 2026-11-12

## Context
Running unguarded chaos schedules in production-like environments risks compounding an active outage, while running chaos without automated circuit-breaker assertions leaves resilience unverified.

## Decision
Combine **Chaos Mesh** (`NetworkChaos`, `Schedule`, `Workflow` in `chaos/chaos-mesh/`) with a dedicated TypeScript **Autonomous Chaos Guardrail & Verifier** (`chaos/verifier/`). Before injecting `800ms ± 100ms` latency against `payment-service`, the verifier checks Prometheus for >= 20% remaining Sloth error budget and zero firing critical alerts. During chaos, it asserts `circuit_breaker_state == 1` (`OPEN`) and auto-aborts if `api-gateway` 5xx exceeds 2%. After cleanup, it verifies recovery back to `CLOSED` (`0`).

## Consequences
- **Pros**: Safe continuous verification; automated pass/fail JSON evidence; zero sidecar pod injection overhead (`tc netem` via `chaos-daemon`).
- **Cons**: Requires privileged `chaos-daemon` DaemonSet in the isolated `chaos-testing` namespace (mitigated via strict RBAC and `concurrencyPolicy: Forbid`).

