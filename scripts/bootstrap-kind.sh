#!/usr/bin/env bash
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-sre-chaos-engine}"
CILIUM_VERSION="${CILIUM_VERSION:-1.18.0}"

for bin in docker kind kubectl helm; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "ERROR: Required tool '$bin' is not installed on PATH." >&2
    exit 1
  fi
done

echo "==> 1. Creating 3-node Kind cluster (disableDefaultCNI=true, kubeProxyMode=none)"
kind create cluster --name "$CLUSTER_NAME" --config infra/kind/kind-cluster.yaml

echo "==> 2. Installing Cilium eBPF CNI + Hubble"
helm repo add cilium https://helm.cilium.io/ >/dev/null 2>&1 || true
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts >/dev/null 2>&1 || true
helm repo add grafana https://grafana.github.io/helm-charts >/dev/null 2>&1 || true
helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts >/dev/null 2>&1 || true
helm repo add sloth https://slok.github.io/sloth >/dev/null 2>&1 || true
helm repo add chaos-mesh https://charts.chaos-mesh.org >/dev/null 2>&1 || true
helm repo update

helm upgrade --install cilium oci://quay.io/cilium/charts/cilium \
  --version "$CILIUM_VERSION" \
  --namespace kube-system \
  -f infra/cilium/values-local.yaml \
  --wait

echo "==> 3. Creating base namespaces"
kubectl apply -f infra/kustomize/base/namespaces.yaml

echo "==> 4. Installing Observability Stack (Prometheus, Tempo, Loki, OTel Collector, Sloth)"
helm upgrade --install prometheus prometheus-community/kube-prometheus-stack \
  --namespace observability \
  -f observability/prometheus/kube-prometheus-stack-values.yaml \
  --wait

helm upgrade --install tempo grafana/tempo \
  --namespace observability \
  -f observability/tempo/values-local.yaml \
  --wait

helm upgrade --install loki grafana/loki \
  --namespace observability \
  -f observability/loki/values-local.yaml \
  --wait

helm upgrade --install otel-collector-gateway open-telemetry/opentelemetry-collector \
  --namespace observability \
  -f observability/otel-collector/values-gateway.yaml \
  --wait

helm upgrade --install otel-collector-agent open-telemetry/opentelemetry-collector \
  --namespace observability \
  -f observability/otel-collector/values-daemonset.yaml \
  --wait

kubectl apply -f https://raw.githubusercontent.com/slok/sloth/main/pkg/kubernetes/gen/crd/sloth.slok.dev_prometheusservicelevels.yaml
helm upgrade --install sloth sloth/sloth --namespace observability --wait

echo "==> 5. Installing Chaos Mesh"
helm upgrade --install chaos-mesh chaos-mesh/chaos-mesh \
  --namespace chaos-testing \
  -f chaos/chaos-mesh/values.yaml \
  --wait

echo "==> 6. Building & loading microservice and chaos-verifier images into Kind"
for svc in api-gateway order-service payment-service; do
  docker build -t "ghcr.io/sre-chaos-engine/${svc}:latest" -f "services/${svc}/Dockerfile" .
  kind load docker-image "ghcr.io/sre-chaos-engine/${svc}:latest" --name "$CLUSTER_NAME"
done
docker build -t "ghcr.io/sre-chaos-engine/chaos-verifier:latest" -f "chaos/verifier/Dockerfile" .
kind load docker-image "ghcr.io/sre-chaos-engine/chaos-verifier:latest" --name "$CLUSTER_NAME"

echo "==> 7. Applying Kustomize local-kind overlay (Apps, CiliumNetworkPolicy, Sloth SLOs, Chaos Schedule)"
kubectl apply -k infra/kustomize/overlays/local-kind

echo "Cluster ready!"
echo "  API Gateway: http://localhost:8080"
echo "  Grafana UI:  http://localhost:3000  (admin / sre-admin-change-me)"
echo "  Chaos Mesh:  http://localhost:2333"

