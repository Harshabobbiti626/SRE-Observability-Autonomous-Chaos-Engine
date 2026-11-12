# SRE Observability & Autonomous Chaos Engine

A production-grade Kubernetes SRE platform demonstrating strict adherence to **Google SRE principles**, **zero-trust eBPF networking**, **OpenTelemetry full-stack correlation**, **Sloth SLO multi-window burn-rate alerting**, and **autonomous chaos engineering** with SLO safety guardrails.

---

## Before vs. After

| Dimension | Traditional Reactive Setup | This SRE Platform |
| :--- | :--- | :--- |
| **Networking & Security** | Flat `iptables` kube-proxy; IP-based rules; blind to L7 drops | **Cilium eBPF** (`kubeProxyReplacement=true`), WireGuard/SPIRE mTLS, L3/L4/L7 identity policies, **Hubble** flow telemetry |
| **Telemetry Pipeline** | Fragmented vendor agents; disconnected logs & traces | Two-tier **OpenTelemetry Collector** (DaemonSet + HPA Gateway with tail-sampling) -> **Tempo** + **Prometheus** + **Loki 3** correlated via `trace_id` & Exemplars |
| **Alerting Philosophy** | Noisy static CPU/5xx thresholds | **Sloth** declarative Golden Signals (`Availability`, `Latency`, `Saturation`) generating Google SRE multi-window burn-rate alerts |
| **Resilience Testing** | Manual, risky ad-hoc fault tests | **Chaos Mesh** (`NetworkChaos`, `Schedule`, `Workflow`) gated by an **Autonomous Chaos Guardrail & Verifier** with error-budget pre-flight checks & SLO auto-abort |

---

## Architecture

```mermaid
flowchart LR
    Client["k6 / Client"] -->|HTTP + traceparent| GW["api-gateway (CB)"]
    GW -->|HTTP| ORD["order-service (CB)"]
    ORD -->|800ms Chaos Mesh netem delay| PAY["payment-service"]

    subgraph eBPF["Cilium eBPF + Hubble"]
        CNP["Default-Deny + L7 CiliumNetworkPolicy"]
        HUB["Hubble Metrics & Flow Audit"]
    end

    subgraph Obs["Observability & Sloth SLOs"]
        OTEL["OTel Collector DaemonSet -> Gateway"]
        TEMPO["Grafana Tempo (SpanMetrics + Exemplars)"]
        LOKI["Grafana Loki 3 (OTLP Logs)"]
        PROM["Prometheus + Sloth Burn-Rate Rules"]
        GRAF["Grafana Unified Dashboards"]
    end

    subgraph Chaos["Autonomous Chaos Engine"]
        CM["Chaos Mesh Schedule / Workflow"]
        VER["Autonomous Verifier (Pre-flight Gate + Auto-Abort)"]
    end

    GW & ORD & PAY -->|OTLP :4317| OTEL
    OTEL --> TEMPO & LOKI & PROM
    TEMPO -->|Remote Write| PROM
    PROM --> GRAF
    TEMPO --> GRAF
    LOKI --> GRAF
    VER -->|Query SLO & CB State| PROM
    VER -->|Apply / Abort NetworkChaos| CM
```

---

## Quick Start in 3 Commands (Local Verification & Chaos Simulation)

Run the full TypeScript build, unit & integration tests, Kubernetes/Cilium/Sloth/Chaos manifest validator, and live 3-tier circuit-breaker chaos simulation locally using Node.js:

```bash
npm install
npm test
npm run validate:manifests && npm run sim:chaos
```

### Full Kubernetes Cluster Deployment (Kind + Cilium + Full Stack)

Prerequisites: `docker`, `kind`, `kubectl`, `helm`.

- **Linux / macOS**: `./scripts/bootstrap-kind.sh`
- **Windows PowerShell**: `.\scripts\bootstrap-kind.ps1`

Endpoints once deployed:
- **API Gateway**: `http://localhost:8080/api/v1/orders`
- **Grafana UI**: `http://localhost:3000` (user: `admin`, default local password: `sre-admin-change-me`)
- **Chaos Mesh Dashboard**: `http://localhost:2333`

---

## Environment Variables Inventory

| Variable | Service(s) | Description | Example |
| :--- | :--- | :--- | :--- |
| `PORT` | All services | HTTP listen port | `8080` |
| `SERVICE_NAME` | All services | OTel & Prometheus `service` label | `order-service` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | All services | OTel Collector Gateway gRPC endpoint | `http://otel-collector-gateway...:4317` |
| `CB_FAILURE_THRESHOLD` | `api-gateway`, `order-service` | Consecutive failures to trip `OPEN` | `5` |
| `CB_TIMEOUT_MS` | `api-gateway`, `order-service` | Downstream call timeout budget | `250` |
| `CB_RESET_TIMEOUT_MS` | `api-gateway`, `order-service` | Cooldown before `HALF_OPEN` probe | `15000` |
| `PROMETHEUS_URL` | `chaos-verifier` | Prometheus query base URL | `http://prometheus-...:9090` |
| `MIN_ERROR_BUDGET_RATIO` | `chaos-verifier` | Minimum remaining error budget to allow chaos | `0.20` |
| `MAX_GATEWAY_5XX_RATIO` | `chaos-verifier` | 5xx ceiling triggering immediate auto-abort | `0.02` |

---

## Repository Structure

- `infra/` — Kind config (`disableDefaultCNI`), Cilium Helm values (`values-local.yaml`, `values-prod.yaml`), zero-trust `CiliumNetworkPolicy` rules, Cilium Tetragon eBPF runtime security (`infra/tetragon/`), Argo Rollouts chaos-gated canaries (`infra/argo-rollouts/`), Kustomize base & overlays (`local-kind`, `prod-cloud`), and Terraform IaC (`infra/terraform/` for AWS EKS + Bottlerocket + KMS S3).
- `observability/` — `kube-prometheus-stack` (Exemplars + Alertmanager), Tempo (`metricsGenerator`), Loki 3 (OTLP), OTel Collector (DaemonSet + Gateway), Sloth `PrometheusServiceLevel` CRDs, Grafana dashboards.
- `packages/sre-core/` — Production Circuit Breaker state machine, OpenTelemetry NodeSDK + `traceparent` propagator, Prometheus Golden Signals registry, structured JSON logger, RFC 7807 HTTP server.
- `services/` — `api-gateway`, `order-service`, `payment-service` with multi-stage non-root Dockerfiles.
- `chaos/` — Chaos Mesh `NetworkChaos`, `Schedule`, `Workflow` CRDs + TypeScript `chaos-verifier` Autonomous Guardrail Engine.
- `tests/` — Unit tests, live multi-service HTTP integration tests, manifest validator tests, and `k6` load test (`tests/load/steady-state.js`).
- `docs/` — ADRs (`docs/adr/`) and Troubleshooting Playbook (`docs/runbooks/troubleshooting-playbook.md`).

