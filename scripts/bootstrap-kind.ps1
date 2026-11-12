# Windows PowerShell Bootstrap & Prerequisite Check for SRE Observability & Autonomous Chaos Engine
$ErrorActionPreference = "Stop"

$required = @("docker", "kind", "kubectl", "helm")
$missing = @()
foreach ($cmd in $required) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        $missing += $cmd
    }
}

if ($missing.Count -gt 0) {
    Write-Host "Missing required Kubernetes cluster tools: $($missing -join ', ')" -ForegroundColor Yellow
    Write-Host "Install them on Windows via winget:" -ForegroundColor Cyan
    Write-Host "  winget install Docker.DockerDesktop Kubernetes.kind Kubernetes.kubectl Helm.Helm"
    Write-Host ""
    Write-Host "Meanwhile, you can run local builds, manifest checks, unit/integration tests, and the local chaos simulator right now:" -ForegroundColor Green
    Write-Host "  npm install"
    Write-Host "  npm test"
    Write-Host "  npm run validate:manifests"
    Write-Host "  npm run sim:chaos"
    exit 1
}

$ClusterName = if ($env:CLUSTER_NAME) { $env:CLUSTER_NAME } else { "sre-chaos-engine" }
$CiliumVersion = if ($env:CILIUM_VERSION) { $env:CILIUM_VERSION } else { "1.18.0" }

Write-Host "==> Creating Kind cluster '$ClusterName'..." -ForegroundColor Cyan
kind create cluster --name $ClusterName --config infra/kind/kind-cluster.yaml

helm repo add cilium https://helm.cilium.io/ 2>$null
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts 2>$null
helm repo add grafana https://grafana.github.io/helm-charts 2>$null
helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts 2>$null
helm repo add sloth https://slok.github.io/sloth 2>$null
helm repo add chaos-mesh https://charts.chaos-mesh.org 2>$null
helm repo update

helm upgrade --install cilium oci://quay.io/cilium/charts/cilium --version $CiliumVersion --namespace kube-system -f infra/cilium/values-local.yaml --wait
kubectl apply -f infra/kustomize/base/namespaces.yaml
helm upgrade --install prometheus prometheus-community/kube-prometheus-stack --namespace observability -f observability/prometheus/kube-prometheus-stack-values.yaml --wait
helm upgrade --install tempo grafana/tempo --namespace observability -f observability/tempo/values-local.yaml --wait
helm upgrade --install loki grafana/loki --namespace observability -f observability/loki/values-local.yaml --wait
helm upgrade --install otel-collector-gateway open-telemetry/opentelemetry-collector --namespace observability -f observability/otel-collector/values-gateway.yaml --wait
helm upgrade --install otel-collector-agent open-telemetry/opentelemetry-collector --namespace observability -f observability/otel-collector/values-daemonset.yaml --wait
kubectl apply -f https://raw.githubusercontent.com/slok/sloth/main/pkg/kubernetes/gen/crd/sloth.slok.dev_prometheusservicelevels.yaml
helm upgrade --install sloth sloth/sloth --namespace observability --wait
helm upgrade --install chaos-mesh chaos-mesh/chaos-mesh --namespace chaos-testing -f chaos/chaos-mesh/values.yaml --wait

foreach ($svc in @("api-gateway", "order-service", "payment-service")) {
    docker build -t "ghcr.io/sre-chaos-engine/${svc}:latest" -f "services/${svc}/Dockerfile" .
    kind load docker-image "ghcr.io/sre-chaos-engine/${svc}:latest" --name $ClusterName
}
docker build -t "ghcr.io/sre-chaos-engine/chaos-verifier:latest" -f "chaos/verifier/Dockerfile" .
kind load docker-image "ghcr.io/sre-chaos-engine/chaos-verifier:latest" --name $ClusterName

kubectl apply -k infra/kustomize/overlays/local-kind
Write-Host "Deployment complete! Grafana: http://localhost:3000 | API Gateway: http://localhost:8080" -ForegroundColor Green

