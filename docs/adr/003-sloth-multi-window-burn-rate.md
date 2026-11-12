# ADR-003: Sloth SLOs & Multi-Window Multi-Burn-Rate Alerting

- **Status**: Accepted
- **Date**: 2026-11-12

## Context
Static threshold alerts (e.g., "CPU > 80%" or "5xx > 1%") create severe on-call fatigue during brief transients while failing to catch slow error-budget leaks.

## Decision
Use **Sloth** (`sloth.slok.dev/v1` `PrometheusServiceLevel` CRDs) in `observability/sloth/` to model the Four Golden Signals (Availability, Latency, Saturation, weighted by Traffic) and auto-generate `PrometheusRule` resources implementing Google SRE Workbook Chapter 5 multi-window, multi-burn-rate alerts (`5m/1h` and `30m/6h` critical pages; `2h/24h` warning tickets).

## Consequences
- **Pros**: Consistent, mathematically sound burn-rate alerts; automatic error-budget remaining metrics (`slo:period_error_budget_remaining:ratio`) consumed by the Autonomous Chaos Guardrail.
- **Cons**: Requires strict PromQL `[{{.window}}]` templating and disciplined `service`/`status_code` label hygiene.

