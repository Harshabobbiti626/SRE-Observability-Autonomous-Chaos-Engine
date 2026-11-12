locals {
  eks_api_host = trimprefix(module.eks.cluster_endpoint, "https://")
}

resource "helm_release" "cilium" {
  name       = "cilium"
  repository = "oci://quay.io/cilium/charts"
  chart      = "cilium"
  version    = var.cilium_version
  namespace  = "kube-system"

  values = [
    replace(
      file("${path.module}/../cilium/values-prod.yaml"),
      "$${KUBERNETES_API_SERVER_HOST}",
      local.eks_api_host,
    )
  ]

  depends_on = [module.eks]
}

resource "kubernetes_namespace" "observability" {
  metadata {
    name = "observability"
    labels = {
      "pod-security.kubernetes.io/enforce" = "baseline"
    }
  }
  depends_on = [helm_release.cilium]
}

resource "kubernetes_namespace" "chaos_testing" {
  metadata {
    name = "chaos-testing"
    labels = {
      "pod-security.kubernetes.io/enforce" = "privileged"
    }
  }
  depends_on = [helm_release.cilium]
}

resource "helm_release" "kube_prometheus_stack" {
  name       = "prometheus"
  repository = "https://prometheus-community.github.io/helm-charts"
  chart      = "kube-prometheus-stack"
  namespace  = kubernetes_namespace.observability.metadata[0].name

  values = [file("${path.module}/../../observability/prometheus/kube-prometheus-stack-values.yaml")]
}

resource "helm_release" "tempo" {
  name       = "tempo"
  repository = "https://grafana.github.io/helm-charts"
  chart      = "tempo-distributed"
  namespace  = kubernetes_namespace.observability.metadata[0].name

  values = [
    replace(
      replace(
        replace(
          file("${path.module}/../../observability/tempo/values-prod.yaml"),
          "$${TEMPO_S3_BUCKET}",
          aws_s3_bucket.tempo_traces.id,
        ),
        "$${TEMPO_S3_ENDPOINT}",
        "s3.${var.aws_region}.amazonaws.com",
      ),
      "$${AWS_REGION}",
      var.aws_region,
    )
  ]

  set {
    name  = "serviceAccount.annotations.eks\\.amazonaws\\.com/role-arn"
    value = module.tempo_irsa.iam_role_arn
  }

  depends_on = [helm_release.kube_prometheus_stack]
}

resource "helm_release" "loki" {
  name       = "loki"
  repository = "https://grafana.github.io/helm-charts"
  chart      = "loki"
  namespace  = kubernetes_namespace.observability.metadata[0].name

  values = [
    replace(
      replace(
        replace(
          file("${path.module}/../../observability/loki/values-prod.yaml"),
          "$${LOKI_CHUNKS_BUCKET}",
          aws_s3_bucket.loki_chunks.id,
        ),
        "$${LOKI_RULER_BUCKET}",
        aws_s3_bucket.loki_ruler.id,
      ),
      "$${AWS_REGION}",
      var.aws_region,
    )
  ]

  set {
    name  = "serviceAccount.annotations.eks\\.amazonaws\\.com/role-arn"
    value = module.loki_irsa.iam_role_arn
  }

  depends_on = [helm_release.kube_prometheus_stack]
}

resource "helm_release" "otel_gateway" {
  name       = "otel-collector-gateway"
  repository = "https://open-telemetry.github.io/opentelemetry-helm-charts"
  chart      = "opentelemetry-collector"
  namespace  = kubernetes_namespace.observability.metadata[0].name

  values     = [file("${path.module}/../../observability/otel-collector/values-gateway.yaml")]
  depends_on = [helm_release.tempo, helm_release.loki]
}

resource "helm_release" "otel_agent" {
  name       = "otel-collector-agent"
  repository = "https://open-telemetry.github.io/opentelemetry-helm-charts"
  chart      = "opentelemetry-collector"
  namespace  = kubernetes_namespace.observability.metadata[0].name

  values     = [file("${path.module}/../../observability/otel-collector/values-daemonset.yaml")]
  depends_on = [helm_release.otel_gateway]
}

resource "helm_release" "sloth" {
  name       = "sloth"
  repository = "https://slok.github.io/sloth"
  chart      = "sloth"
  namespace  = kubernetes_namespace.observability.metadata[0].name
  depends_on = [helm_release.kube_prometheus_stack]
}

resource "helm_release" "chaos_mesh" {
  name       = "chaos-mesh"
  repository = "https://charts.chaos-mesh.org"
  chart      = "chaos-mesh"
  namespace  = kubernetes_namespace.chaos_testing.metadata[0].name

  values     = [file("${path.module}/../../chaos/chaos-mesh/values.yaml")]
  depends_on = [helm_release.cilium]
}

