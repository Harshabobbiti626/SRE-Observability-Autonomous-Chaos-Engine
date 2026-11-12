# ADR-002: Two-Tier OpenTelemetry Collector Pipeline (Tempo, Prometheus, Loki)

- **Status**: Accepted
- **Date**: 2026-11-12

## Context
Direct application export to storage backends tightly couples workloads to vendor endpoints and risks collector OOMKills or unbounded trace storage costs during traffic spikes.

## Decision
Adopt a **two-tier OpenTelemetry Collector** topology:
1. **DaemonSet Agent** (`observability/otel-collector/values-daemonset.yaml`): Collects pod logs (`filelog`), `kubeletstats`, and `hostmetrics`, enriching metadata via `k8sattributes`.
2. **HPA-Scaled Gateway** (`observability/otel-collector/values-gateway.yaml`): Enforces `memory_limiter` (75% limit, 20% spike), applies **Tail-Based Sampling** (100% of `ERROR` and `>250ms` traces; 10% baseline), and exports via OTLP to **Grafana Tempo** (with `metrics_generator` `span-metrics` + `service-graphs` + Exemplars), **Grafana Loki 3** (`/otlp`), and **Prometheus**.

## Consequences
- **Pros**: Vendor-neutral OTLP ingestion; trace-to-log-to-metric correlation via `trace_id` and Prometheus Exemplars; predictable memory ceiling.
- **Cons**: Tail-sampling requires Gateway memory buffering (`decision_wait: 5s`) and load-balanced trace-ID routing at very large scale.

