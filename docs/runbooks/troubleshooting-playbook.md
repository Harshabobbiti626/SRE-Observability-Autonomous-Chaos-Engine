# SRE Troubleshooting Playbook (Top 5 Operational Failure Modes)

## 1. Cilium Pods Stuck in `Init` / `CrashLoopBackOff` on Kind or EKS
- **Symptom**: `cilium-agent` fails with `cannot reach kubernetes.default.svc` or BPF map errors.
- **Cause**: `kubeProxyReplacement: true` requires explicit `k8sServiceHost` and `k8sServicePort` before eBPF service maps are populated.
- **Fix**: Verify `k8sServiceHost` in `infra/cilium/values-local.yaml` (`sre-chaos-engine-control-plane`) or `values-prod.yaml` (`${KUBERNETES_API_SERVER_HOST}`), then run `cilium status --wait`.

## 2. Sloth `PrometheusServiceLevel` Reports `GEN OK = false`
- **Symptom**: `kubectl get prometheusservicelevels -n observability` shows generation failure.
- **Cause**: Missing `[{{.window}}]` placeholder in `error_query` / `total_query` or invalid YAML indentation.
- **Fix**: Run `npm run validate:manifests` locally and inspect `kubectl logs -n observability -l app.kubernetes.io/name=sloth`.

## 3. Tempo Traces Missing Exemplars or SpanMetrics in Prometheus
- **Symptom**: Grafana displays traces in Tempo, but `traces_spanmetrics_latency_bucket` or Exemplar diamonds are missing in Prometheus.
- **Cause**: `enableFeatures: ["exemplar-storage"]` or `enableRemoteWriteReceiver: true` is disabled in Prometheus, or Tempo `metricsGenerator` remote-write URL is unreachable.
- **Fix**: Confirm both flags in `observability/prometheus/kube-prometheus-stack-values.yaml` and check Tempo logs for `remote_write` 200 OK responses.

## 4. `CiliumNetworkPolicy` Drops Expected Service-to-Service Traffic
- **Symptom**: `api-gateway` receives connection timeouts or HTTP 403/503 from `order-service` when zero-trust policies are active.
- **Cause**: L7 HTTP path/method rules or DNS egress rule in `infra/cilium/network-policies/allow-demo-mesh.yaml` do not match the route.
- **Fix**: Run `hubble observe --namespace chaos-demo --verdict DROPPED --follow` and inspect `hubble_drop_total` in Grafana to pinpoint the exact dropped identity and L7 path.

## 5. Chaos Experiment Aborts with `ABORTED_SLO_BREACH` or `SKIPPED_LOW_ERROR_BUDGET`
- **Symptom**: `autonomous-chaos-verifier` exits non-zero or skips scheduled chaos.
- **Cause**: Either the service already consumed >80% of its 30-day error budget, or `order-service`'s `CB_TIMEOUT_MS` / `CB_FAILURE_THRESHOLD` allowed too many 5xx responses before tripping `OPEN`.
- **Fix**: Inspect `ExperimentReport` JSON output, verify `CB_TIMEOUT_MS < api-gateway CB_TIMEOUT_MS`, and check `circuit_breaker_state` timeline in Grafana before re-enabling chaos.

